/**
 * Order Lifecycle Relay Service
 *
 * Implements the Posture-A lifecycle relay (#1157 / ADR-027). For an order, it
 * resolves the participants OL synced it to (via identifier mappings), excludes
 * the event's origin, and writes the lifecycle event to each via the single
 * `OrderStatusWriteback` capability — **dispatched by the `isOrderStatusWriteback`
 * guard, never by platform type**. Per-target outcomes are collected and
 * surfaced; one participant's failure never blocks the others, and a failure is
 * never silently dropped.
 *
 * Targets are resolved **role-agnostically** (#1159): each participant's order
 * capability (`OrderProcessorManager` for shops, `OrderSource` for marketplaces)
 * is tried in turn and narrowed via the guard — so the relay reaches both
 * destinations and source marketplaces (e.g. Allegro) with no platform-type
 * branching.
 *
 * **A router-filtered destination receives no relay, and that is deliberate**
 * (#2401, DESIGN §5.5). Under a fulfilment router the `OrderSyncService` fan-out
 * is filtered by `destinationConnectionIds`, and a filtered-out destination gets
 * no `syncStatus[]` entry — so it is never an order participant and this service
 * resolves no `externalOrderId` for it. Nothing load-bearing depends on that
 * entry for routed orders: their `fulfillmentState` is fed by work-progress-derived
 * shipments instead. Recorded here because the next reader will otherwise file it
 * as a missing relay.
 *
 * @module libs/core/src/orders/application/services
 * @implements {IOrderLifecycleRelayService}
 */
import { Injectable, Inject } from '@nestjs/common';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
  CapabilityNotSupportedException,
} from '@openlinker/core/integrations';
import {
  IIdentifierMappingService,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  CORE_ENTITY_TYPE,
} from '@openlinker/core/identifier-mapping';
import { Logger } from '@openlinker/shared/logging';
import { assertNever } from '@openlinker/shared/types';
import {
  isOrderStatusWriteback,
  type OrderStatusWriteback,
} from '../../domain/ports/capabilities/order-status-writeback.capability';
import { ORDER_SHIPPING_NOTICE_SERVICE_TOKEN } from '../../orders.tokens';
import { IOrderShippingNoticeService } from '../interfaces/order-shipping-notice.service.interface';
import type { OrderLifecycleEvent } from '../../domain/types/order-lifecycle-event.types';
import type {
  IOrderLifecycleRelayService,
  OrderLifecycleRelayInput,
  OrderLifecycleRelayResult,
  OrderLifecycleRelayTargetResult,
} from '../interfaces/order-lifecycle-relay.service.interface';

// Order-participant capabilities the relay can write back to, in resolution
// preference order: a destination shop first, then a source marketplace.
const ORDER_PARTICIPANT_CAPABILITIES = ['OrderProcessorManager', 'OrderSource'] as const;

@Injectable()
export class OrderLifecycleRelayService implements IOrderLifecycleRelayService {
  private readonly logger = new Logger(OrderLifecycleRelayService.name);

  constructor(
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(ORDER_SHIPPING_NOTICE_SERVICE_TOKEN)
    private readonly shippingNotice: IOrderShippingNoticeService
  ) {}

  async relay(input: OrderLifecycleRelayInput): Promise<OrderLifecycleRelayResult> {
    const externalIds = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Order,
      input.internalOrderId
    );
    // A Set, not a two-term predicate, so `author === origin` collapses to ONE
    // exclusion instead of being filtered twice (#2401). An absent
    // `authoredByConnectionId` leaves this exactly the single-term filter it has
    // always been.
    const excluded = new Set<string>([input.originConnectionId]);
    if (input.authoredByConnectionId) {
      excluded.add(input.authoredByConnectionId);
    }
    const only = input.onlyConnectionIds ? new Set(input.onlyConnectionIds) : null;
    const targets = externalIds.filter(
      (e) => !excluded.has(e.connectionId) && (only === null || only.has(e.connectionId))
    );

    if (targets.length === 0) {
      this.logger.debug(
        `Lifecycle relay: order ${input.internalOrderId} has no target participants ` +
          `(origin ${input.originConnectionId}); nothing to propagate`
      );
      return { targets: [] };
    }

    // Only a `dispatched` relay leaves a shipping notice (#4384).
    const recordNotice = input.recordShippingNotice === true && input.event.type === 'dispatched';
    if (recordNotice) {
      await this.shippingNotice.markPending(
        input.internalOrderId,
        targets.map((t) => t.connectionId)
      );
    }
    const results: OrderLifecycleRelayTargetResult[] = [];
    for (const target of targets) {
      results.push(await this.writeToTarget(input, target.connectionId, target.externalId));
    }
    if (recordNotice) {
      await this.shippingNotice.recordResults(input.internalOrderId, results, {
        withoutTracking: input.event.type === 'dispatched' && !input.event.trackingNumber,
      });
    }
    return { targets: results };
  }

  private async writeToTarget(
    input: OrderLifecycleRelayInput,
    connectionId: string,
    externalOrderId: string
  ): Promise<OrderLifecycleRelayTargetResult> {
    let resolved: { adapter: OrderStatusWriteback; capability: string } | null;
    try {
      resolved = await this.resolveWriteback(connectionId);
    } catch (error) {
      // Connection-level failure (disabled / not-found / construction) — distinct
      // from a plain capability mismatch; surface it rather than masking it.
      this.logger.warn(
        `Lifecycle relay: could not resolve an order adapter for connection ` +
          `${connectionId} (order ${input.internalOrderId}): ${this.message(error)}`
      );
      // TRANSIENT — a caller keying durable state on this must not record it as
      // "done" (#1947); see `OrderWritebackUnsupportedReason`.
      return {
        connectionId,
        outcome: 'unsupported',
        detail: 'adapter unresolved',
        unsupportedReason: 'adapter-unresolved',
      };
    }

    if (!resolved) {
      this.logger.warn(
        `Lifecycle relay: connection ${connectionId} exposes no order-writeback capability — ` +
          `skipping '${input.event.type}' for order ${input.internalOrderId}`
      );
      // STRUCTURAL — nothing to retry.
      return {
        connectionId,
        outcome: 'unsupported',
        detail: 'no order-writeback capability',
        unsupportedReason: 'no-capability',
      };
    }
    const { adapter, capability } = resolved;

    // Switch (not a ternary) over a narrowed local, so that adding an
    // `OrderLifecycleEvent` member is a compile error here rather than a silent
    // relay of the new event as a cancellation (#2286). The default throws: a
    // member core itself cannot map is an in-tree defect, and stamping some
    // other `type` onto it would push a wrong fact to every participant.
    const relayEvent = input.event;
    const event: OrderLifecycleEvent = ((): OrderLifecycleEvent => {
      switch (relayEvent.type) {
        case 'dispatched':
          return {
            type: 'dispatched',
            externalOrderId,
            trackingNumber: relayEvent.trackingNumber,
            carrier: relayEvent.carrier,
          };
        case 'cancelled':
          return { type: 'cancelled', externalOrderId, reason: relayEvent.reason };
        case 'delivered':
          return { type: 'delivered', externalOrderId, deliveredAt: relayEvent.deliveredAt };
        case 'in-progress':
          return { type: 'in-progress', externalOrderId };
        case 'paid':
          return {
            type: 'paid',
            externalOrderId,
            amount: relayEvent.amount,
            currency: relayEvent.currency,
            paidAt: relayEvent.paidAt,
            paidOn: relayEvent.paidOn,
          };
        default:
          return assertNever(relayEvent, 'OrderLifecycleRelayInput.event');
      }
    })();

    try {
      const result = await adapter.write(event);
      if (result.outcome === 'applied') {
        this.logger.log(
          `Lifecycle relay: '${input.event.type}' applied to ${connectionId} (${capability}) for order ${input.internalOrderId}`
        );
      } else {
        this.logger.warn(
          `Lifecycle relay: '${input.event.type}' ${result.outcome} on ${connectionId} (${capability}) for order ` +
            `${input.internalOrderId}${result.detail ? ` — ${result.detail}` : ''}`
        );
      }
      return {
        connectionId,
        outcome: result.outcome,
        detail: result.detail,
        ...(result.outcome === 'applied' && result.warning ? { warning: result.warning } : {}),
        ...(result.outcome === 'rejected' && result.transient ? { adapterThrew: true } : {}),
        ...(result.scope ? { scope: result.scope } : {}),
        // #3526: an adapter's own `default:` decline for an event kind it does
        // not support (e.g. a bare `unsupported` from an in-tree adapter's own
        // switch) is STRUCTURALLY the same fact as having no capability at
        // all — nothing to retry, waiting will not help. `OrderWritebackResult`
        // carries no reason field of its own (that vocabulary is the relay's,
        // not the adapter's), so this is the one place that can supply it.
        // Reported as `no-capability` so a caller reads "this platform cannot
        // show this state" identically whether the connection lacks the
        // capability entirely or merely declines this one event kind — the
        // product decision this epic states plainly: "a platform that cannot
        // show a state declines it as no-capability; that is never an error."
        ...(result.outcome === 'unsupported' ? { unsupportedReason: 'no-capability' as const } : {}),
      };
    } catch (error) {
      const detail = this.message(error);
      this.logger.warn(
        `Lifecycle relay: '${input.event.type}' failed on ${connectionId} (${capability}) for order ` +
          `${input.internalOrderId}: ${detail}`,
        error instanceof Error ? error.stack : undefined
      );
      return { connectionId, outcome: 'rejected', detail, adapterThrew: true };
    }
  }

  /**
   * Resolve the participant's order-writeback adapter, role-agnostically (#1159).
   * Tries each order-participant capability (destination first, then source); a
   * capability mismatch on this connection falls through to the next candidate,
   * while a connection-level failure (disabled / not-found) propagates so the
   * caller surfaces it. Returns null when no order capability on the connection
   * implements `OrderStatusWriteback`.
   */
  private async resolveWriteback(
    connectionId: string
  ): Promise<{ adapter: OrderStatusWriteback; capability: string } | null> {
    for (const capability of ORDER_PARTICIPANT_CAPABILITIES) {
      try {
        const adapter = await this.integrations.getCapabilityAdapter<object>(
          connectionId,
          capability
        );
        if (isOrderStatusWriteback(adapter)) {
          return { adapter, capability };
        }
      } catch (error) {
        // CapabilityNotEnabledException extends CapabilityNotSupportedException,
        // so this catches both: the connection just isn't this role — try next.
        if (error instanceof CapabilityNotSupportedException) {
          continue;
        }
        throw error;
      }
    }
    return null;
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
