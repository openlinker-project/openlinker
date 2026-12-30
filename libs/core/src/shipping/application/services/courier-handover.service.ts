/**
 * Courier Handover Service (#831)
 *
 * Order of acts, and why:
 * 1. **Claim.** Each eligible parcel is claimed in `courier_handover_shipments`
 *    (primary key on the shipment). A parcel already claimed stays with its
 *    first handover, so two clicks never put one parcel on two protocols.
 * 2. **Protocol.** Rendered by the carrier over the claimed parcels and
 *    stored. A carrier that issues none (Allegro answers 204 for InPost or
 *    Orlen) keeps the handover without paper. A refusal or a "not yet" never
 *    undoes the handover (the courier has the parcels): it is recorded as the
 *    handover's `protocolIssue` and the protocol can be fetched again later.
 * 3. **Notice.** Only now are the channels that chose `on-handover` (#4465)
 *    told, through the existing `shipping.shipment.notifyDispatched` job with
 *    `moment: 'on-handover'`. Its own dedupe key: `shipment:notifyDispatched:{id}`
 *    is TTL-less and already spent by the label-time job.
 *
 * Status is not the handed-over flag: a parcel whose channels were all told at
 * label time is `dispatched` seconds after the label, yet still on the desk.
 * Eligible = outbound, has a waybill, `generated` or `dispatched`, not replaced.
 * A label that has not left and whose order is cancelled, refunded, held or not
 * paid is refused on its own (`do-not-send`, #4664); the rest still go.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {ICourierHandoverService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import { formatInternalId } from '@openlinker/core/identifier-mapping';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  IOrderParcelContextService,
  ORDER_PARCEL_CONTEXT_SERVICE_TOKEN,
  resolveDoNotSend,
} from '@openlinker/core/orders';
import { SYNC_JOB_QUEUE_TOKEN, type SyncJobQueuePort } from '@openlinker/core/sync';

import type {
  CourierHandoverInput,
  CourierHandoverResult,
  ICourierHandoverService,
  ListedCourierHandover,
} from '../interfaces/courier-handover.service.interface';
import type { CourierHandover } from '../../domain/entities/courier-handover.entity';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { CourierHandoverProtocolNotFoundException } from '../../domain/exceptions/courier-handover-protocol-not-found.exception';
import { DispatchProtocolNotReadyException } from '../../domain/exceptions/dispatch-protocol-not-ready.exception';
import { DispatchProtocolNotSupportedException } from '../../domain/exceptions/dispatch-protocol-not-supported.exception';
import { InvalidProtocolBatchException } from '../../domain/exceptions/invalid-protocol-batch.exception';
import {
  generateDispatchProtocols,
  isDispatchProtocolReader,
} from '../../domain/ports/capabilities/dispatch-protocol-reader.capability';
import { dropOffShippingMethodsOf } from '../../domain/ports/capabilities/drop-off-methods.capability';
import { CourierHandoverRepositoryPort } from '../../domain/ports/courier-handover-repository.port';
import { CourierPickupRepositoryPort } from '../../domain/ports/courier-pickup-repository.port';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import type { HandoverShipmentResult } from '../../domain/types/courier-handover.types';
import { toParcelFacts } from '../../domain/parcel-facts';
import type { ProtocolDocument } from '../../domain/types/label-document.types';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import {
  COURIER_HANDOVER_REPOSITORY_TOKEN,
  COURIER_PICKUP_REPOSITORY_TOKEN,
  SHIPMENT_REPOSITORY_TOKEN,
} from '../../shipping.tokens';

const SHIPPING_PROVIDER_MANAGER_CAPABILITY = 'ShippingProviderManager';
const ELIGIBLE_STATUSES: ReadonlySet<string> = new Set([
  SHIPMENT_STATUS.Generated,
  SHIPMENT_STATUS.Dispatched,
]);

@Injectable()
export class CourierHandoverService implements ICourierHandoverService {
  private readonly logger = new Logger(CourierHandoverService.name);

  constructor(
    @Inject(COURIER_HANDOVER_REPOSITORY_TOKEN)
    private readonly handovers: CourierHandoverRepositoryPort,
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(SYNC_JOB_QUEUE_TOKEN)
    private readonly jobQueue: SyncJobQueuePort,
    @Inject(COURIER_PICKUP_REPOSITORY_TOKEN)
    private readonly pickups: CourierPickupRepositoryPort,
    @Inject(ORDER_PARCEL_CONTEXT_SERVICE_TOKEN)
    private readonly parcelContext: IOrderParcelContextService,
  ) {}

  async handOver(input: CourierHandoverInput): Promise<CourierHandoverResult> {
    const ids = [...new Set(input.shipmentIds)];
    if (ids.length === 0) {
      throw new InvalidProtocolBatchException('no shipments provided');
    }

    const results = new Map<string, HandoverShipmentResult>();
    const eligible: Shipment[] = [];
    const asked = new Map((await this.shipments.findByIds(ids)).map((s) => [s.id, s]));
    const contexts = await this.parcelContext.getForOrders([...asked.values()].map((s) => s.orderId));
    for (const id of ids) {
      const shipment = asked.get(id);
      const doNotSend =
        shipment &&
        resolveDoNotSend(toParcelFacts(shipment), contexts.get(shipment.orderId)?.stop ?? null);
      if (!shipment) {
        results.set(id, { shipmentId: id, outcome: 'not-found', relayQueued: false });
      } else if (shipment.connectionId !== input.connectionId) {
        results.set(id, { shipmentId: id, outcome: 'other-connection', relayQueued: false });
      } else if (doNotSend) {
        results.set(id, { shipmentId: id, outcome: 'do-not-send', doNotSend, relayQueued: false });
      } else if (
        shipment.direction !== 'outbound' ||
        shipment.providerShipmentId === null ||
        shipment.supersededAt !== null ||
        !ELIGIBLE_STATUSES.has(shipment.status)
      ) {
        results.set(id, { shipmentId: id, outcome: 'not-eligible', relayQueued: false });
      } else {
        eligible.push(shipment);
      }
    }

    // Resolved before any write, so an unresolvable connection changes nothing.
    const adapter =
      eligible.length > 0
        ? await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
            input.connectionId,
            SHIPPING_PROVIDER_MANAGER_CAPABILITY,
          )
        : null;

    const handoverId = formatInternalId('CourierHandover');
    const claimedIds = adapter
      ? await this.handovers.createWithClaims({
          id: handoverId,
          connectionId: input.connectionId,
          shipmentIds: eligible.map((s) => s.id),
          createdByUserId: input.actorUserId,
          createdAt: new Date(),
        })
      : [];
    const claimed = eligible.filter((s) => claimedIds.includes(s.id));
    for (const shipment of eligible) {
      if (!claimedIds.includes(shipment.id)) {
        results.set(shipment.id, { shipmentId: shipment.id, outcome: 'already-handed-over', relayQueued: false });
      }
    }

    if (adapter && claimed.length > 0) {
      await this.releaseLeftBehind(claimed.map((s) => s.id));
      await this.storeProtocol(handoverId, input.connectionId, adapter, claimed);
      for (const shipment of claimed) {
        const relayQueued =
          shipment.status === SHIPMENT_STATUS.Generated && (await this.enqueueNotice(shipment));
        results.set(shipment.id, { shipmentId: shipment.id, outcome: 'handed-over', relayQueued });
      }
    }

    return {
      handover: claimed.length > 0 ? await this.handovers.findById(handoverId) : null,
      shipments: ids.map((id) => results.get(id) as HandoverShipmentResult),
    };
  }

  async recordCarrierPickup(shipment: Shipment, at: Date): Promise<boolean> {
    if (
      shipment.direction !== 'outbound' ||
      shipment.providerShipmentId === null ||
      shipment.supersededAt !== null ||
      !ELIGIBLE_STATUSES.has(shipment.status)
    ) {
      return false;
    }
    const claimed = await this.handovers.createWithClaims({
      id: formatInternalId('CourierHandover'),
      connectionId: shipment.connectionId,
      shipmentIds: [shipment.id],
      createdByUserId: null,
      createdAt: at,
      source: 'carrier',
    });
    return claimed.length > 0;
  }

  async listHandovers(connectionId: string, since: Date, until?: Date): Promise<ListedCourierHandover[]> {
    const handovers = await this.handovers.findByConnection(connectionId, since, until);
    const ids = [...new Set(handovers.flatMap((handover) => handover.shipmentIds))];
    // One read for every parcel on the page, so expanding a row costs no request.
    const byId = new Map((await this.shipments.findByIds(ids)).map((shipment) => [shipment.id, shipment]));
    return handovers.map((handover) => ({
      handover,
      parcels: handover.shipmentIds.flatMap((shipmentId) => {
        const shipment = byId.get(shipmentId);
        return shipment ? [{ shipmentId, trackingNumber: shipment.trackingNumber, orderId: shipment.orderId }] : [];
      }),
    }));
  }

  async getProtocol(handoverId: string, part = 0): Promise<ProtocolDocument> {
    const document = await this.handovers.findProtocol(handoverId, part);
    if (!document) {
      throw new CourierHandoverProtocolNotFoundException(handoverId);
    }
    return document;
  }

  async retryProtocol(handoverId: string): Promise<CourierHandover> {
    const handover = await this.handovers.findById(handoverId);
    if (!handover) throw new CourierHandoverProtocolNotFoundException(handoverId);
    if (handover.hasProtocol) return handover;
    const shipments: Shipment[] = [];
    for (const id of handover.shipmentIds) {
      const shipment = await this.shipments.findById(id);
      if (shipment?.providerShipmentId) shipments.push(shipment);
    }
    const adapter = await this.integrations.getCapabilityAdapter<ShippingProviderManagerPort>(
      handover.connectionId,
      SHIPPING_PROVIDER_MANAGER_CAPABILITY,
    );
    await this.storeProtocol(handover.id, handover.connectionId, adapter, shipments);
    return (await this.handovers.findById(handoverId)) as CourierHandover;
  }

  async findHandedOver(shipmentIds: string[]): Promise<string[]> {
    return [...(await this.handovers.findHandedOver(shipmentIds))];
  }

  /**
   * Fetch and keep the protocol. Never undoes the handover: the courier has
   * the parcels whatever the carrier says about paper, so a refusal or a "not
   * yet" is recorded on the handover and can be fetched again later.
   */
  private async storeProtocol(
    handoverId: string,
    connectionId: string,
    adapter: ShippingProviderManagerPort,
    claimed: Shipment[],
  ): Promise<void> {
    if (!isDispatchProtocolReader(adapter)) {
      return;
    }
    // A parcel the seller drops off at a locker is on no courier's protocol.
    const dropOff = new Set<string>(dropOffShippingMethodsOf(adapter));
    const collected = claimed.filter((s) => !dropOff.has(s.shippingMethod));
    if (collected.length === 0) {
      return;
    }
    try {
      const documents = await generateDispatchProtocols(adapter, {
        // Non-null: eligibility kept only rows with a provider id.
        providerShipmentIds: collected.map((s) => s.providerShipmentId as string),
      });
      await this.handovers.saveProtocol(handoverId, documents);
    } catch (error) {
      if (error instanceof DispatchProtocolNotSupportedException) {
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      const issue = error instanceof DispatchProtocolNotReadyException ? 'later' : 'failed';
      await this.handovers.recordProtocolIssue(handoverId, issue, message);
      this.logger.warn(
        `courier_handover_protocol_${issue} connectionId=${connectionId} handoverId=${handoverId}: ${message}. ` +
          'The parcels stay handed over.',
      );
    }
  }

  /**
   * Parcels the courier did not take stay on his booking otherwise, so they
   * could be booked again only by claiming he never came (#831). The handover
   * is already saved: a failure here is logged, never undoes it.
   */
  private async releaseLeftBehind(handedShipmentIds: readonly string[]): Promise<void> {
    try {
      const released = await this.pickups.releaseLeftBehind(handedShipmentIds);
      if (released > 0) {
        this.logger.log(`Released ${released} parcel(s) the courier left behind`);
      }
    } catch (error: unknown) {
      this.logger.error(
        `Could not release the parcels left behind: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async enqueueNotice(shipment: Shipment): Promise<boolean> {
    try {
      await this.jobQueue.enqueue({
        type: 'shipping.shipment.notifyDispatched',
        connectionId: shipment.connectionId,
        payload: { schemaVersion: 1, shipmentId: shipment.id, moment: 'on-handover' },
        options: { dedupeKey: `shipment:handoverRelay:${shipment.id}` },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `courier_handover_notice_enqueue_failed shipmentId=${shipment.id}: ` +
          `${error instanceof Error ? error.message : String(error)}. The parcel is handed over; ` +
          `"Mark dispatched" on the order is the remaining route to tell the channels.`,
      );
      return false;
    }
  }
}
