/**
 * Shipment Dispatch Notification Service
 *
 * The branch-agnostic operator-dispatch orchestration (#837, spec step 5).
 * Given a dispatched OL-managed `Shipment`, it propagates "shipped + tracking"
 * to **every** other participant of the order — the source marketplace *and* the
 * destination shop(s) — through the single, role-agnostic `OrderStatusWriteback`
 * lifecycle relay (#1168 / ADR-027: "one writer per participant").
 *
 * **A waybill is frequently absent at this point (#1947).** An earlier version of
 * this comment claimed an InPost (own-contract) shipment "carries a synchronous
 * `trackingNumber` so the source gets a waybill". It does not: ShipX mints the
 * waybill at *confirmation*, seconds-to-minutes after label creation, so an
 * operator dispatching promptly relays `trackingNumber: undefined` and the source
 * is merely marked sent. The number reaches the source later, from the
 * tracking-backfill relay in `ShipmentStatusSyncService`, claimed at-most-once
 * via `Shipment.waybillRelayedAt`. An Allegro-Delivery (source-brokered)
 * shipment legitimately has none either — the source already holds the waybill
 * it issued itself.
 *
 * **Origin of an operator dispatch (#1168).** The relay excludes its
 * `originConnectionId` from the targets; an OL-managed shipment has no
 * source-feed origin (the operator is the origin). We pass the **carrier**
 * connection (`shipment.connectionId`) as origin: in practice a carrier is a
 * `ShippingProviderManager`, never an order participant, so it excludes nothing
 * and the relay reaches the source + all destinations. (If a future connection
 * ever multiplexed a carrier role *and* an order-participant role, origin
 * exclusion would skip it — revisit with an explicit operator-origin sentinel.)
 *
 * Idempotency / partial-failure:
 * - **Status-gate**: only notifies a `generated` shipment, so the relay's
 *   source waybill-attach (`POST …/shipments`, dedup `needs-sandbox-probe`) runs
 *   at most once per shipment.
 * - **`dispatched` set on source-`applied` OR source-`absent`** (no source / no
 *   writeback capability), so a non-marketplace-sourced shipment still advances;
 *   a source `rejected` leaves `generated` (retriable), unless the parcel has
 *   physically left (an operator, a courier handover or the carrier says so):
 *   then it is `dispatched` and the notice is owed, recorded as a waybill-relay
 *   failure that the status sync and "send the number again" work off (#4661).
 *   Destinations stay
 *   best-effort — a destination failure does not block the advance.
 * - Relay writes are idempotent at the adapter level (Allegro mark-sent treats a
 *   409 as success; PrestaShop skips an already-applied state), so leaving
 *   `generated` and re-driving on retry is safe.
 * - The gate is not atomic — the live call-site (#769/#771) must serialise per
 *   order (same caveat as `ShipmentDispatchService`).
 *
 * **The moment (#4465).** Each sales channel picks when it is told:
 * `on-label` or `on-handover`. A label-time call (`moment: 'on-label'`) tells
 * only the `on-label` participants and leaves the shipment `generated` while any
 * participant still waits for the handover, so the gate stays open for the
 * carrier-reported pickup or the operator's click. A handover call skips an
 * `on-label` participant the order's shipping notice already shows as told
 * (`ok`), so each channel is told once: not every writer takes a repeat (Amazon
 * refuses a second `confirmShipment`), and a refused repeat would keep the row
 * `generated` and re-send to everyone on every poll. Two exceptions are told
 * again: an `on-label` channel whose notice carried no tracking number while the
 * shipment now has one (the label-time shortcut in `ShipmentDispatchService`),
 * and any channel whose label-time notice was not `ok`.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IShipmentDispatchNotificationService}
 * @see {@link IOrderLifecycleRelayService} for the cross-system writeback path
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import {
  IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import {
  type DispatchCarrierHint,
  type IOrderLifecycleRelayService,
  type IOrderParcelContextService,
  type IOrderRecordService,
  type OrderLifecycleRelayResult,
  type OrderRecord,
  ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
  ORDER_PARCEL_CONTEXT_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  resolveDoNotSend,
} from '@openlinker/core/orders';

import { IOrderFulfillmentProjectionService } from '../interfaces/order-fulfillment-projection.service.interface';
import type { IShipmentDispatchNotificationService } from '../interfaces/shipment-dispatch-notification.service.interface';
import type {
  DispatchNotificationDestinationOutcome,
  DispatchNotificationSourceOutcome,
  ShipmentDispatchNotificationInput,
  ShipmentDispatchNotificationResult,
} from '../types/shipment-dispatch-notification.types';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import { toParcelFacts } from '../../domain/parcel-facts';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import { relaysToParticipants } from '../../domain/types/shipment-label-reason.types';
import { ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN, SHIPMENT_REPOSITORY_TOKEN } from '../../shipping.tokens';
import { resolveCarrierHint } from './resolve-carrier-hint';
import { resolveParticipantNoticeMoments } from './tracking-notice-moments';

@Injectable()
export class ShipmentDispatchNotificationService
  implements IShipmentDispatchNotificationService
{
  private readonly logger = new Logger(ShipmentDispatchNotificationService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    // #1168: cross-system "shipped" propagation goes through the single
    // role-agnostic relay (subsumes the former source `notifyDispatched` +
    // destination `updateFulfillment`). Identifier mapping is the relay's job now.
    @Inject(ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN)
    private readonly orderLifecycleRelay: IOrderLifecycleRelayService,
    // #4465: a label-time call reads each participant's own moment.
    @Inject(IDENTIFIER_MAPPING_SERVICE_TOKEN)
    private readonly identifierMapping: IIdentifierMappingService,
    @Inject(ORDER_PARCEL_CONTEXT_SERVICE_TOKEN)
    private readonly parcelContext: IOrderParcelContextService,
    @Inject(ORDER_FULFILLMENT_PROJECTION_SERVICE_TOKEN)
    private readonly fulfillmentProjection: IOrderFulfillmentProjectionService,
  ) {}

  async notifyDispatched(
    input: ShipmentDispatchNotificationInput,
  ): Promise<ShipmentDispatchNotificationResult> {
    const shipment = await this.shipments.findById(input.shipmentId);
    if (!shipment) {
      return { shipmentId: input.shipmentId, outcome: 'shipment-not-found', source: 'absent', destinations: [] };
    }
    // Direction-gate, and it runs BEFORE the status gate because it is about
    // what the shipment IS, not about how far along it is. `findById` is
    // deliberately direction-blind (it is the by-id read every route shares),
    // so the cohort check has to live here — and this service now has TWO ways
    // in, the operator route and the automatic `shipping.shipment.notifyDispatched`
    // job, neither of which carries a direction. On a return row the relay would
    // tell the marketplace that the SELLER dispatched the order, off a label that
    // is moving goods the other way. Nothing writes `'return'` today (#2373), so
    // this is a guard placed ahead of the first writer rather than a live fix.
    if (shipment.direction !== 'outbound') {
      return { shipmentId: shipment.id, outcome: 'skipped-inbound', source: 'absent', destinations: [] };
    }
    // Status-gate: at-most-once notify (and at-most-once source waybill-attach).
    if (shipment.status !== SHIPMENT_STATUS.Generated) {
      return { shipmentId: shipment.id, outcome: 'skipped-not-generated', source: 'absent', destinations: [] };
    }

    if (input.byOperator) {
      const context = (await this.parcelContext.getForOrders([shipment.orderId])).get(
        shipment.orderId,
      );
      const doNotSend = resolveDoNotSend(toParcelFacts(shipment), context?.stop ?? null);
      if (doNotSend !== null) {
        return { shipmentId: shipment.id, outcome: 'do-not-send', doNotSend, source: 'absent', destinations: [] };
      }
    }

    // #4467: a second parcel moves to `dispatched` without telling anyone. The
    // channel keeps the first parcel's number; a second "dispatched" would
    // overwrite it or repeat a status the channel already has.
    if (!relaysToParticipants(shipment)) {
      await this.markDispatched(shipment);
      return { shipmentId: shipment.id, outcome: 'notified', source: 'absent', destinations: [] };
    }

    const record = await this.orderRecords.getOrderRecord(shipment.orderId);
    const moments = await resolveParticipantNoticeMoments(
      this.identifierMapping,
      this.integrations,
      shipment.orderId,
      shipment.connectionId,
      this.logger,
    );

    // Label time tells only the channels that chose it; the rest wait for the
    // handover, so the shipment must not leave `generated` on their behalf.
    let onlyConnectionIds: string[] | undefined;
    let othersAwaitHandover = false;
    if (input.moment === 'on-label') {
      if (moments.onLabel.length === 0) {
        return {
          shipmentId: shipment.id,
          outcome: 'skipped-awaiting-handover',
          source: 'absent',
          destinations: [],
        };
      }
      onlyConnectionIds = moments.onLabel;
      othersAwaitHandover = moments.onHandover.length > 0;
    } else {
      const told = new Set(
        moments.onLabel.filter((connectionId) => {
          const entry = record?.shippingNotice[connectionId];
          // The notice is kept per ORDER: an entry from before this shipment
          // existed is about an earlier one, so this channel is told again.
          return (
            entry?.state === 'ok' &&
            Date.parse(entry.at) >= shipment.createdAt.getTime() &&
            !(entry.withoutTracking && shipment.trackingNumber !== null)
          );
        }),
      );
      if (told.size > 0) {
        onlyConnectionIds = [...moments.onLabel, ...moments.onHandover].filter(
          (connectionId) => !told.has(connectionId),
        );
      }
    }
    const carrier = await this.resolveCarrierHint(shipment.connectionId, shipment.carrier);

    if (shipment.trackingNumber === null) {
      // The single most common cause of "marketplace shows shipped but has no
      // waybill" (#1947). Not an error — a carrier that mints the waybill at
      // confirmation (ShipX) legitimately has none yet — but previously it was
      // entirely invisible, which is how the defect survived. The number is
      // relayed later by `ShipmentStatusSyncService`'s backfill.
      this.logger.warn(
        `Dispatch relay for shipment ${shipment.id} (order ${shipment.orderId}) carries NO ` +
          `waybill — the source will be marked sent without a tracking number. Expect the ` +
          `tracking backfill to deliver it once the carrier mints it.`,
      );
    }

    // Relay "shipped + tracking" to every participant in one call.
    //
    // Origin = the carrier connection. NOTE: the long-standing claim that "a
    // carrier is never an order participant" is false — the Allegro manifest
    // advertises `OrderSource` AND `ShippingProviderManager` on one connection,
    // so for an Allegro-Delivery shipment this origin IS the source and the relay
    // excludes it. That exclusion is nonetheless correct for that branch: Allegro
    // issued the waybill itself and already holds it. For the own-contract branch
    // (#1947's flow) the carrier is a separate connection, so the source is
    // reached. A first-class operator-origin sentinel is a follow-up.
    const relayOutcome = await this.relayDispatched(
      shipment.orderId,
      shipment.connectionId,
      { trackingNumber: shipment.trackingNumber ?? undefined, carrier },
      onlyConnectionIds,
    );

    // Re-label the relay's role-agnostic per-target outcomes back into the
    // service's {source, destinations} contract, by connection id. A catastrophic
    // relay failure (e.g. identifier resolution) is a source `failed` — NOT
    // `absent` — so the shipment stays `generated` and is retriable rather than
    // silently advancing past the at-most-once gate without notifying anyone.
    const source = relayOutcome.threw
      ? 'failed'
      : this.resolveSourceOutcome(relayOutcome.result, record);
    const destinations = this.resolveDestinationOutcomes(relayOutcome.result, record);

    // Advance to dispatched when the source was applied or there was nothing to
    // notify (no marketplace source). A source `failed`/`rejected` leaves
    // `generated` → retriable. Destinations stay best-effort and never block it.
    // A participant still waiting for the handover keeps it `generated` too.
    if ((source === 'ok' || source === 'absent') && !othersAwaitHandover) {
      await this.markDispatched(shipment);
    }

    if (source === 'failed' && (input.byOperator || input.moment === 'on-handover')) {
      // shortcut: a carrier that never gives a number is not repeated automatically
      // (the sync relays a number, not a bare "sent"); the order page shows the refusal.
      // Owed first: a crash in between leaves `generated`, which is retried anyway.
      await this.shipments.releaseWaybillRelay(shipment.id, {
        reason: relayOutcome.threw
          ? 'threw'
          : relayOutcome.result.targets.some(
                (t) => t.connectionId === record?.sourceConnectionId && t.outcome === 'unsupported',
              )
            ? 'adapter-unresolved'
            : 'rejected',
        connectionId: relayOutcome.threw ? null : (record?.sourceConnectionId ?? null),
        failedAt: new Date(),
      });
      await this.markDispatched(shipment);
      return { shipmentId: shipment.id, outcome: 'notified', source, noticeOwed: true, destinations };
    }

    return { shipmentId: shipment.id, outcome: 'notified', source, destinations };
  }

  /** The order's rollup follows, and with it the buyer's "shipped" e-mail. */
  private async markDispatched(shipment: Shipment): Promise<void> {
    await this.shipments.update(shipment.id, {
      status: SHIPMENT_STATUS.Dispatched,
      dispatchedAt: new Date(),
    });
    await this.fulfillmentProjection.recompute(shipment.orderId);
  }

  /**
   * Carrier hint = the shipping processor connection's platformType (#837 Q5),
   * plus the shipment's carrier-of-record when known (#4496).
   * Shared with the tracking-backfill relay (#1947) — see the helper for why an
   * absent hint is not merely cosmetic on every source.
   */
  private async resolveCarrierHint(
    connectionId: string,
    carrier: string | null,
  ): Promise<DispatchCarrierHint | undefined> {
    return resolveCarrierHint(this.integrations, connectionId, this.logger, carrier);
  }

  /**
   * Drive the lifecycle relay for the `dispatched` event. The relay never throws
   * on a single participant's failure (it reports per-target outcomes), but a
   * catastrophic failure (e.g. identifier resolution) can throw — caught here and
   * flagged via `threw` so the caller treats it as a source failure (no advance)
   * rather than a legitimate "no source participant" (advance).
   */
  private async relayDispatched(
    internalOrderId: string,
    originConnectionId: string,
    payload: { trackingNumber?: string; carrier?: DispatchCarrierHint },
    onlyConnectionIds?: readonly string[],
  ): Promise<{ result: OrderLifecycleRelayResult; threw: boolean }> {
    try {
      const result = await this.orderLifecycleRelay.relay({
        internalOrderId,
        originConnectionId,
        event: { type: 'dispatched', trackingNumber: payload.trackingNumber, carrier: payload.carrier },
        recordShippingNotice: true,
        ...(onlyConnectionIds ? { onlyConnectionIds } : {}),
      });
      return { result, threw: false };
    } catch (error) {
      this.logger.warn(
        `Dispatch relay failed for order ${internalOrderId} (origin ${originConnectionId}): ${this.message(error)}`,
      );
      return { result: { targets: [] }, threw: true };
    }
  }

  /**
   * The source target is the one whose connection matches the order's
   * `sourceConnectionId`. `applied`→`ok`, `rejected`→`failed`; a missing target
   * or `unsupported` (no writeback capability) → `absent`. A null record (no
   * order record) yields `absent` (mirrors the legacy `!sourceConnectionId` path).
   */
  private resolveSourceOutcome(
    relayResult: OrderLifecycleRelayResult,
    record: OrderRecord | null,
  ): DispatchNotificationSourceOutcome {
    const sourceConnectionId = record?.sourceConnectionId;
    if (!sourceConnectionId) {
      return 'absent';
    }
    const target = relayResult.targets.find((t) => t.connectionId === sourceConnectionId);
    if (!target) {
      return 'absent';
    }
    switch (target.outcome) {
      case 'applied':
        return 'ok';
      case 'rejected':
        return 'failed';
      case 'unsupported':
        // A source we could not even construct an adapter for is a TRANSIENT
        // failure, not "nothing to notify" (#1947). Reporting `absent` here
        // would advance the shipment to `dispatched`, permanently closing the
        // at-most-once gate on a source that was merely mid-re-auth — the same
        // silent-loss shape this issue fixes on the backfill path.
        return target.unsupportedReason === 'adapter-unresolved' ? 'failed' : 'absent';
      default:
        return 'absent';
    }
  }

  /**
   * Every relayed target that is not the source is a destination (best-effort).
   * Targets come from the relay's identifier-mapping resolution (#1168) — the
   * canonical participant store written at order provisioning — NOT from
   * `record.syncStatus`. In practice the two align; a destination present only in
   * `syncStatus` without an Order identifier mapping is not reached (and would be
   * the anomaly to fix at the mapping layer, not here).
   */
  private resolveDestinationOutcomes(
    relayResult: OrderLifecycleRelayResult,
    record: OrderRecord | null,
  ): DispatchNotificationDestinationOutcome[] {
    const sourceConnectionId = record?.sourceConnectionId;
    return relayResult.targets
      .filter((t) => t.connectionId !== sourceConnectionId)
      .map((t) => ({
        connectionId: t.connectionId,
        status:
          t.outcome === 'applied' ? 'ok' : t.outcome === 'rejected' ? 'failed' : 'unsupported',
      }));
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
