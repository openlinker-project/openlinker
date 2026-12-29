/**
 * Fulfillment Work Dispatch Router Service (#3506, G02-4; extracted from #3525)
 *
 * Routes one fulfilment work's `dispatch` intent to the order's channel —
 * "shipment-first". Moved verbatim out of `FulfillmentParcelClosureNotifierService`
 * so the `fulfillment.work.relaySweep` reconcile pass makes the SAME choice the
 * first attempt made.
 *
 * ## Two relay paths for ONE intent, and why both exist
 *
 * The work-grain `IFulfillmentDispatchRelayService.relayDispatch` drives
 * `FulfillmentShippedEvent`, which carries NO tracking number and NO carrier
 * (the port's own contract). For OL-executed work with a LINKED outbound
 * `Shipment` still `generated` (the ordinary `ol_managed_carrier` case: an
 * operator bought a label, #2402 stamped `fulfillmentWorkId`), that path marks
 * the channel "shipped" with no waybill and leaves the shipment at `generated`
 * forever — so #2347's reservation-consume never fires and nothing ever relays
 * the waybill (`ShipmentStatusSyncService` only BACKFILLS the number while a
 * shipment is `generated`; the `generated → dispatched` transition belongs to
 * `notifyDispatched`).
 *
 * So a work with exactly one linked `generated` shipment goes through the
 * SHIPMENT-grain path — `IShipmentDispatchNotificationService.notifyDispatched`,
 * which carries the tracking number and carrier, advances the shipment to
 * `dispatched`, and owns its own at-most-once status gate. The work-grain
 * slot (`dispatchRelayedAt`) is then claimed WITHOUT relaying via
 * `IFulfillmentRelayGateService.markRelayedExternally`, so the reconcile sweep
 * never re-fires the tracking-less relay behind a channel already told.
 *
 * With NO linked generated shipment (0, or more than one — a split order, and
 * a `Shipment` carries no line composition to disambiguate by) the work-grain
 * relay is used: there is nothing more specific to defer to.
 *
 * ## No fallback after a shipment-grain failure
 *
 * A failed shipment-grain notify leaves the shipment `generated` (that
 * service's own retriable behaviour) and the work-grain slot UNCLAIMED, and
 * does NOT fall back to the work-grain relay in the same call. Falling back
 * is precisely G02-4: the channel learns "sent", the slot is burnt, the work
 * leaves the frontier, and the waybill is never sent. Leaving the slot open
 * keeps the work on the reconcile frontier, so the next sweep tick retries the
 * SHIPMENT-grain path — and a work that can never be notified that way is
 * escalated by the sweep's stuck bound rather than silently degraded.
 *
 * ## A label that is still to be bought (#4659)
 *
 * A holder with `autoDispatch.trigger = 'on-parcel-closed'` buys the label
 * BECAUSE the box closed, so at that moment no shipment is linked. The
 * work-grain relay would tell the channel "sent" with no tracking number and
 * burn the slot, and would say it even when the label is then refused. Such a
 * work answers `awaiting-label` instead and its slot stays open. The
 * `fulfillment.work.autoDispatch` handler routes the work again right after the
 * purchase, and the reconcile sweep covers a crash in between and a label an
 * operator adds by hand.
 *
 * An order the marketplace ships itself (`omp_fulfilled`) never gets an
 * OpenLinker label, so it is not withheld.
 *
 * ## No new shipment-creation path
 *
 * Neither path creates a `Shipment` row; the shipment-grain path only ADVANCES
 * a row `ShipmentDispatchService` already created (#2402).
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IFulfillmentWorkDispatchRouterService}
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  FULFILLMENT_RELAY_GATE_SERVICE_TOKEN,
  FULFILLMENT_WORK_QUERY_SERVICE_TOKEN,
  type IFulfillmentRelayGateService,
  type IFulfillmentWorkQueryService,
} from '@openlinker/core/fulfillment';
import {
  CONNECTION_PORT_TOKEN,
  readAutoDispatchConfig,
  type ConnectionPort,
} from '@openlinker/core/identifier-mapping';
import {
  FULFILLMENT_PROCESSOR_KIND,
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import {
  FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  type IFulfillmentDispatchRelayService,
  type IOrderRecordService,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import type { IFulfillmentWorkDispatchRouterService } from '../interfaces/fulfillment-work-dispatch-router.service.interface';
import { IShipmentDispatchNotificationService } from '../interfaces/shipment-dispatch-notification.service.interface';
import { IShipmentQueryService } from '../interfaces/shipment-query.service.interface';
import type { WorkDispatchRouteOutcome } from '../types/fulfillment-work-dispatch-router.types';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { SHIPMENT_STATUS, type ShipmentStatus } from '../../domain/types/shipment-status.types';
import {
  SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN,
  SHIPMENT_QUERY_SERVICE_TOKEN,
} from '../../shipping.tokens';

/** Statuses in which a shipment row stands for no label at all. */
const LABELLESS_STATUSES: readonly ShipmentStatus[] = [
  SHIPMENT_STATUS.Draft,
  SHIPMENT_STATUS.Failed,
  SHIPMENT_STATUS.Cancelled,
];

@Injectable()
export class FulfillmentWorkDispatchRouterService implements IFulfillmentWorkDispatchRouterService {
  private readonly logger = new Logger(FulfillmentWorkDispatchRouterService.name);

  constructor(
    @Inject(FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN)
    private readonly relay: IFulfillmentDispatchRelayService,
    @Inject(FULFILLMENT_RELAY_GATE_SERVICE_TOKEN)
    private readonly relayGate: IFulfillmentRelayGateService,
    @Inject(SHIPMENT_QUERY_SERVICE_TOKEN)
    private readonly shipments: IShipmentQueryService,
    @Inject(SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN)
    private readonly shipmentDispatchNotification: IShipmentDispatchNotificationService,
    @Inject(FULFILLMENT_WORK_QUERY_SERVICE_TOKEN)
    private readonly works: IFulfillmentWorkQueryService,
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(FULFILLMENT_ROUTING_SERVICE_TOKEN)
    private readonly routing: IFulfillmentRoutingService
  ) {}

  async routeDispatch(workId: string): Promise<WorkDispatchRouteOutcome> {
    let outbound: readonly Shipment[] = [];
    try {
      const byWork = await this.shipments.findByFulfillmentWorkIds([workId], 'outbound');
      outbound = byWork.get(workId) ?? [];
    } catch (error) {
      // Best-effort: a failed lookup falls back to the work-grain relay rather
      // than notifying nobody. The relay's own claim makes a later
      // shipment-grain success (once the lookup recovers) a harmless race.
      this.logger.warn(
        `Could not resolve a linked shipment for work ${workId}; falling back to the ` +
          `work-grain relay: ${this.message(error)}`
      );
    }

    const linked = this.findSingleGeneratedShipment(workId, outbound);
    if (linked !== null) {
      return this.relayViaShipment(workId, linked.id);
    }

    if (outbound.every((shipment) => LABELLESS_STATUSES.includes(shipment.status))) {
      try {
        if (await this.buysLabelAfterClose(workId)) {
          return { status: 'awaiting-label' };
        }
      } catch (error) {
        // Telling the channel cannot be undone and waiting can, so an unreadable
        // answer leaves the slot open for the sweep.
        return {
          status: 'released',
          reason: `could not decide whether a label is still to be bought: ${this.message(error)}`,
        };
      }
    }

    return this.relay.relayDispatch({ kind: 'dispatch', workId });
  }

  /**
   * The work's one linked OUTBOUND shipment still `generated`, or `null` when
   * there is none or more than one.
   */
  private findSingleGeneratedShipment(
    workId: string,
    outbound: readonly Shipment[]
  ): Shipment | null {
    const generated = outbound.filter((shipment) => shipment.status === SHIPMENT_STATUS.Generated);
    if (generated.length === 0) return null;
    if (generated.length > 1) {
      this.logger.warn(
        `Work ${workId} carries ${String(generated.length)} generated shipments; ` +
          'falling back to the work-grain relay rather than guessing which one shipped'
      );
      return null;
    }
    return generated[0];
  }

  /**
   * Whether this work's holder buys the label once the box closed, and the order
   * is one OpenLinker buys a label for (#4659).
   */
  private async buysLabelAfterClose(workId: string): Promise<boolean> {
    const work = await this.works.findWorkById(workId);
    if (work === null || work.assignedConnectionId === null) return false;

    const holder = await this.connections.get(work.assignedConnectionId);
    const autoDispatch = readAutoDispatchConfig(holder.config);
    if (!autoDispatch.enabled || autoDispatch.trigger !== 'on-parcel-closed') return false;

    const record = await this.orderRecords.getOrderRecord(work.orderId);
    if (record === null) return false;
    const resolution = await this.routing.resolve({
      sourceConnectionId: record.sourceConnectionId,
      sourceDeliveryMethodId: record.sourceDeliveryMethodId,
      deliveryKind: record.deliveryKind,
    });
    return resolution.processorKind !== FULFILLMENT_PROCESSOR_KIND.OmpFulfilled;
  }

  /**
   * Drive the shipment-grain notify, and claim the work-grain slot on success
   * so the tracking-less relay is never sent behind it.
   */
  private async relayViaShipment(
    workId: string,
    shipmentId: string
  ): Promise<WorkDispatchRouteOutcome> {
    let told: boolean;
    let reason = '';
    try {
      const result = await this.shipmentDispatchNotification.notifyDispatched({ shipmentId });
      told = result.outcome === 'notified' && result.source !== 'failed';
      reason = `outcome=${result.outcome}, source=${result.source}`;
    } catch (error) {
      told = false;
      reason = `threw: ${this.message(error)}`;
    }

    if (!told) {
      this.logger.warn(
        `Shipment-grain dispatch notification for work ${workId} (shipment ${shipmentId}) ` +
          `did not land (${reason}); the shipment stays generated and the work stays on the ` +
          'relay frontier'
      );
      return { status: 'shipment-failed', shipmentId, reason };
    }

    // The channel HAS been told by this point, so a failure to record that on
    // the work is reported as what it is — `via-shipment` — rather than as a
    // shipment failure. The cost of the unclaimed slot is one later
    // tracking-less work-grain relay of a fact the channel already holds,
    // which every shipped writeback adapter treats as a no-op.
    try {
      const claimed = await this.relayGate.markRelayedExternally(workId);
      if (!claimed) {
        // A peer (the work-grain relay, or a concurrent close) already holds
        // the slot. Harmless — the channel was told either way.
        this.logger.debug(
          `Work ${workId}'s dispatch-relay slot was already claimed when the shipment-grain ` +
            'notify succeeded; nothing more to do'
        );
      }
    } catch (error) {
      this.logger.warn(
        `Shipment-grain notify for work ${workId} (shipment ${shipmentId}) landed, but the ` +
          `work-grain slot could not be claimed: ${this.message(error)}`
      );
    }
    return { status: 'via-shipment', shipmentId };
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
