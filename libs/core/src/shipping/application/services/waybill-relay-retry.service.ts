/**
 * Waybill Relay Retry Service (#4464)
 *
 * "Wyślij numer ponownie" on the order page: the operator fixed whatever made a
 * channel refuse the tracking number (a missing API permission, typically) and
 * wants it sent now instead of waiting for the next poll tick, or after the
 * automatic retries already gave up.
 *
 * It adds no new way of sending. Each shipment goes back through the path that
 * failed, under that path's own guard:
 *
 * - number held back by the poll after a failure -> a fresh carrier read
 *   (`syncOneByProviderShipmentId`), which relays under the waybill claim;
 * - number stored with a failed relay -> `relayWaybillUnderClaim`. A claim the
 *   relay KEPT after giving up (#3506) is reopened first, and only a given-up
 *   one: a claim held by a successful relay carries no failures and is never
 *   reopened, so a number that landed is never sent twice.
 *
 * A shipment still `generated` is skipped on purpose: that state also means
 * "not dispatched yet", and a retry must never dispatch a parcel. Its own
 * dispatch action (and the `notifyDispatched` job's retry ladder) covers a
 * dispatch notice the source refused.
 *
 * Every path records its answer in the order's shipping notice, which is what
 * the operator reads; this service reports only which shipments it touched.
 *
 * @module libs/core/src/shipping/application/services
 * @implements {IWaybillRelayRetryService}
 */
import { Inject, Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';
import {
  type IIntegrationsService,
  INTEGRATIONS_SERVICE_TOKEN,
} from '@openlinker/core/integrations';
import {
  type IOrderLifecycleRelayService,
  ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
} from '@openlinker/core/orders';

import type { IShipmentStatusSyncService } from '../interfaces/shipment-status-sync.service.interface';
import type { IWaybillRelayRetryService } from '../interfaces/waybill-relay-retry.service.interface';
import type {
  WaybillRelayRetryPath,
  WaybillRelayRetryResult,
} from '../types/waybill-relay-retry.types';
import type { Shipment } from '../../domain/entities/shipment.entity';
import { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import { SHIPMENT_STATUS } from '../../domain/types/shipment-status.types';
import {
  SHIPMENT_REPOSITORY_TOKEN,
  SHIPMENT_STATUS_SYNC_SERVICE_TOKEN,
} from '../../shipping.tokens';
import { resolveCarrierHint } from './resolve-carrier-hint';
import { relayWaybillUnderClaim } from './waybill-relay';

@Injectable()
export class WaybillRelayRetryService implements IWaybillRelayRetryService {
  private readonly logger = new Logger(WaybillRelayRetryService.name);

  constructor(
    @Inject(SHIPMENT_REPOSITORY_TOKEN)
    private readonly shipments: ShipmentRepositoryPort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrations: IIntegrationsService,
    @Inject(ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN)
    private readonly orderLifecycleRelay: IOrderLifecycleRelayService,
    @Inject(SHIPMENT_STATUS_SYNC_SERVICE_TOKEN)
    private readonly statusSync: IShipmentStatusSyncService
  ) {}

  async retryForOrder(orderId: string): Promise<WaybillRelayRetryResult> {
    const shipments = await this.shipments.findByOrderId(orderId, 'outbound');
    const retried: Array<{ shipmentId: string; path: WaybillRelayRetryPath }> = [];
    // Sequential: each path fans out to every participant of the same order.
    for (const shipment of shipments) {
      const path = await this.retryOne(shipment);
      if (path !== null) {
        retried.push({ shipmentId: shipment.id, path });
      }
    }
    return { retried };
  }

  private async retryOne(shipment: Shipment): Promise<WaybillRelayRetryPath | null> {
    // A shipment with no provider id never produced a label; nothing was sent.
    if (shipment.providerShipmentId === null) {
      return null;
    }

    if (
      shipment.status === SHIPMENT_STATUS.Generated ||
      shipment.status === SHIPMENT_STATUS.Cancelled ||
      shipment.status === SHIPMENT_STATUS.Failed ||
      shipment.status === SHIPMENT_STATUS.Draft
    ) {
      return null;
    }

    // Healthy: the relay never failed, or a later attempt cleared the count.
    if (shipment.waybillRelayFailure === null) {
      return null;
    }

    if (shipment.trackingNumber === null) {
      // The poll holds the number back while its relay fails, so it exists only
      // at the carrier; read it again and let the poll's own relay run.
      await this.statusSync.syncOneByProviderShipmentId(
        shipment.connectionId,
        shipment.providerShipmentId
      );
      return 'tracking-poll';
    }

    if (shipment.waybillRelayedAt !== null) {
      const reopened = await this.shipments.reopenGivenUpWaybillRelay(shipment.id);
      if (!reopened) {
        // Another caller settled the claim between the read and now.
        return null;
      }
    }

    const outcome = await relayWaybillUnderClaim(
      {
        shipments: this.shipments,
        orderLifecycleRelay: this.orderLifecycleRelay,
        logger: this.logger,
      },
      shipment,
      shipment.trackingNumber,
      () =>
        resolveCarrierHint(this.integrations, shipment.connectionId, this.logger, shipment.carrier)
    );
    this.logger.log(
      `Operator retry of the waybill relay for shipment ${shipment.id} (order ${shipment.orderId}): ${outcome}`
    );
    return 'waybill';
  }
}
