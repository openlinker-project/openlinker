/**
 * Waybill Relay Retry Service - unit tests (#4464)
 *
 * @module libs/core/src/shipping/application/services
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IOrderLifecycleRelayService } from '@openlinker/core/orders';

import { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { WaybillRelayFailure } from '../../domain/types/waybill-relay-failure.types';
import type { IShipmentStatusSyncService } from '../interfaces/shipment-status-sync.service.interface';
import { WAYBILL_RELAY_MAX_FAILURES } from '../types/shipment-status-sync.types';
import { WaybillRelayRetryService } from './waybill-relay-retry.service';

const CARRIER = 'conn-inpost';
const SOURCE = 'conn-shoper';

function failure(count: number): WaybillRelayFailure {
  return {
    count,
    firstFailedAt: new Date('2026-12-08T09:22:18Z'),
    lastFailedAt: new Date('2026-12-08T09:22:18Z'),
    reason: 'rejected',
    connectionId: SOURCE,
  };
}

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    CARRIER,
    'paczkomat',
    overrides.status ?? 'dispatched',
    overrides.providerShipmentId === undefined ? 'prov-1' : overrides.providerShipmentId,
    null,
    overrides.trackingNumber === undefined ? '602222856631154013262217' : overrides.trackingNumber,
    null,
    new Date('2026-12-08T09:22:18Z'),
    null,
    null,
    null,
    null,
    new Date('2026-12-08T09:22:17Z'),
    new Date('2026-12-08T09:22:18Z'),
    null,
    null,
    null,
    null,
    overrides.waybillRelayedAt ?? null,
    'outbound',
    null,
    null,
    overrides.waybillRelayFailure === undefined ? failure(1) : overrides.waybillRelayFailure,
    { relayedAt: null, failureCount: 0, lastFailureAt: null }
  );
}

describe('WaybillRelayRetryService', () => {
  let shipments: {
    findByOrderId: jest.Mock;
    claimWaybillRelay: jest.Mock;
    releaseWaybillRelay: jest.Mock;
    giveUpWaybillRelay: jest.Mock;
    clearWaybillRelayFailures: jest.Mock;
    reopenGivenUpWaybillRelay: jest.Mock;
  };
  let relay: { relay: jest.Mock };
  let statusSync: { syncOneByProviderShipmentId: jest.Mock };
  let integrations: { getAdapter: jest.Mock };
  let service: WaybillRelayRetryService;

  beforeEach(() => {
    shipments = {
      findByOrderId: jest.fn(),
      claimWaybillRelay: jest.fn().mockResolvedValue(true),
      releaseWaybillRelay: jest.fn().mockResolvedValue(undefined),
      giveUpWaybillRelay: jest.fn().mockResolvedValue(undefined),
      clearWaybillRelayFailures: jest.fn().mockResolvedValue(undefined),
      reopenGivenUpWaybillRelay: jest.fn().mockResolvedValue(true),
    };
    relay = {
      relay: jest
        .fn()
        .mockResolvedValue({ targets: [{ connectionId: SOURCE, outcome: 'applied' }] }),
    };
    statusSync = { syncOneByProviderShipmentId: jest.fn().mockResolvedValue(undefined) };
    integrations = {
      getAdapter: jest.fn().mockResolvedValue({ metadata: { platformType: 'inpost' } }),
    };
    service = new WaybillRelayRetryService(
      shipments as unknown as ShipmentRepositoryPort,
      integrations as unknown as IIntegrationsService,
      relay as unknown as IOrderLifecycleRelayService,
      statusSync as unknown as IShipmentStatusSyncService
    );
  });

  it('should read only the outbound shipments of the order', async () => {
    shipments.findByOrderId.mockResolvedValue([]);

    const result = await service.retryForOrder('ol_order_1');

    expect(shipments.findByOrderId).toHaveBeenCalledWith('ol_order_1', 'outbound');
    expect(result.retried).toEqual([]);
  });

  it('should re-send a stored number whose relay failed, under the claim, recording the notice', async () => {
    shipments.findByOrderId.mockResolvedValue([makeShipment()]);

    const result = await service.retryForOrder('ol_order_1');

    expect(shipments.reopenGivenUpWaybillRelay).not.toHaveBeenCalled();
    expect(shipments.claimWaybillRelay).toHaveBeenCalledWith('ol_shipment_1', expect.any(Date));
    expect(relay.relay).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'ol_order_1',
        event: expect.objectContaining({
          type: 'dispatched',
          trackingNumber: '602222856631154013262217',
        }),
        recordShippingNotice: true,
      })
    );
    expect(shipments.clearWaybillRelayFailures).toHaveBeenCalledWith('ol_shipment_1');
    expect(result.retried).toEqual([{ shipmentId: 'ol_shipment_1', path: 'waybill' }]);
  });

  it('should reopen a given-up claim before re-sending, as one more attempt', async () => {
    shipments.findByOrderId.mockResolvedValue([
      makeShipment({
        waybillRelayedAt: new Date('2026-12-09T09:00:00Z'),
        waybillRelayFailure: failure(WAYBILL_RELAY_MAX_FAILURES),
      }),
    ]);
    relay.relay.mockResolvedValue({
      targets: [
        { connectionId: SOURCE, outcome: 'rejected', detail: 'Shoper API returned HTTP 403' },
      ],
    });

    await service.retryForOrder('ol_order_1');

    expect(shipments.reopenGivenUpWaybillRelay).toHaveBeenCalledWith('ol_shipment_1');
    // Still at the bound, so a further refusal gives up again (claim kept).
    expect(shipments.giveUpWaybillRelay).toHaveBeenCalled();
    expect(shipments.releaseWaybillRelay).not.toHaveBeenCalled();
  });

  it('should not relay when the given-up claim was settled by someone else', async () => {
    shipments.findByOrderId.mockResolvedValue([
      makeShipment({
        waybillRelayedAt: new Date(),
        waybillRelayFailure: failure(WAYBILL_RELAY_MAX_FAILURES),
      }),
    ]);
    shipments.reopenGivenUpWaybillRelay.mockResolvedValue(false);

    const result = await service.retryForOrder('ol_order_1');

    expect(relay.relay).not.toHaveBeenCalled();
    expect(result.retried).toEqual([]);
  });

  it('should not report a shipment as retried when a poll tick holds the claim', async () => {
    shipments.findByOrderId.mockResolvedValue([makeShipment()]);
    shipments.claimWaybillRelay.mockResolvedValue(false);

    const result = await service.retryForOrder('ol_order_1');

    expect(relay.relay).not.toHaveBeenCalled();
    expect(result.retried).toEqual([]);
  });

  it('should keep retrying the other shipments when one of them throws', async () => {
    shipments.findByOrderId.mockResolvedValue([
      makeShipment({ id: 'carrier-down', trackingNumber: null }),
      makeShipment({ id: 'ol_shipment_2' }),
    ]);
    statusSync.syncOneByProviderShipmentId.mockRejectedValue(new Error('carrier HTTP 503'));

    const result = await service.retryForOrder('ol_order_1');

    expect(statusSync.syncOneByProviderShipmentId).toHaveBeenCalledTimes(1);
    expect(relay.relay).toHaveBeenCalledTimes(1);
    expect(result.retried).toEqual([{ shipmentId: 'ol_shipment_2', path: 'waybill' }]);
  });

  it('should read the carrier again when the poll held the number back', async () => {
    shipments.findByOrderId.mockResolvedValue([makeShipment({ trackingNumber: null })]);

    const result = await service.retryForOrder('ol_order_1');

    expect(statusSync.syncOneByProviderShipmentId).toHaveBeenCalledWith(CARRIER, 'prov-1');
    expect(relay.relay).not.toHaveBeenCalled();
    expect(result.retried).toEqual([{ shipmentId: 'ol_shipment_1', path: 'tracking-poll' }]);
  });

  it('should leave a healthy, a generated, a cancelled and a label-less shipment alone', async () => {
    shipments.findByOrderId.mockResolvedValue([
      makeShipment({ id: 'healthy', waybillRelayFailure: null }),
      makeShipment({ id: 'generated', status: 'generated' }),
      makeShipment({ id: 'cancelled', status: 'cancelled' }),
      makeShipment({ id: 'no-label', providerShipmentId: null }),
    ]);

    const result = await service.retryForOrder('ol_order_1');

    expect(relay.relay).not.toHaveBeenCalled();
    expect(statusSync.syncOneByProviderShipmentId).not.toHaveBeenCalled();
    expect(result.retried).toEqual([]);
  });
});
