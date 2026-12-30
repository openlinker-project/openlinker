/**
 * Shipment Query Service unit tests (#846).
 *
 * Mocks `ShipmentRepositoryPort` and asserts the read seam delegates list /
 * by-id / active-by-order straight through. The service is intentionally a
 * pass-through (it exists to keep the controller off the repo port), so the
 * tests pin that contract rather than business logic.
 */

import { ShipmentQueryService } from './shipment-query.service';
import { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type {
  PaginatedShipments,
  ShipmentFilters,
  ShipmentPagination,
} from '../../domain/types/shipment-query.types';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    overrides.connectionId ?? 'conn-inpost',
    overrides.shippingMethod ?? 'paczkomat',
    overrides.status ?? 'generated',
    overrides.providerShipmentId ?? 'shipx-1',
    overrides.paczkomatId ?? 'POZ08A',
    overrides.trackingNumber ?? '6800000001',
    overrides.labelPdfRef ?? 'shipx:label:1',
    null,
    null,
    null,
    null,
    overrides.errorMessage ?? null,
    new Date(),
    new Date(),
    overrides.sourceDeliveryMethodId ?? null,
    overrides.carrier ?? null,
    overrides.deliveryIntent ?? null,
    overrides.providerCode ?? null,
    overrides.waybillRelayedAt ?? null,
    overrides.direction ?? 'outbound',
    overrides.reservationConsumedAt ?? null,
    overrides.fulfillmentWorkId ?? null,
    // #2073 waybill-relay failure history — none by default.
    overrides.waybillRelayFailure ?? null,
    // #3506 delivered-relay bookkeeping — nothing owed by default.
    overrides.deliveredRelay ?? { relayedAt: null, failureCount: 0, lastFailureAt: null },
  );
}

describe('ShipmentQueryService', () => {
  let repository: jest.Mocked<ShipmentRepositoryPort>;
  let service: ShipmentQueryService;

  beforeEach(() => {
    repository = {
      create: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      countByView: jest.fn(),
      listConnectionIds: jest.fn(),
      findByIds: jest.fn(),
      findById: jest.fn(),
      findByOrderId: jest.fn(),
      findActiveByOrderId: jest.fn(),
      findByProviderShipmentId: jest.fn(),
      findBranchOneByOrderAndConnection: jest.fn(),
      update: jest.fn(),
      claimWaybillRelay: jest.fn(),
      releaseWaybillRelay: jest.fn(),
      giveUpWaybillRelay: jest.fn(),
      reopenGivenUpWaybillRelay: jest.fn().mockResolvedValue(false),
      clearWaybillRelayFailures: jest.fn(),
      listDispatchedAwaitingReservationConsume: jest.fn(),
      claimReservationConsume: jest.fn(),
      claimFulfillmentWorkLink: jest.fn(),
      findByOrderIds: jest.fn(),
      findByFulfillmentWorkIds: jest.fn(),
      findDeliveredRelayPending: jest.fn(),
      markDeliveredRelayed: jest.fn(),
      recordDeliveredRelayFailure: jest.fn(),
    };
    service = new ShipmentQueryService(repository);
  });

  describe('getOutboundByOrderId (#3540)', () => {
    it('should read every outbound shipment of the order, terminal ones included', async () => {
      const shipments = [makeShipment({ id: 's1' }), makeShipment({ id: 's2', status: 'cancelled' })];
      repository.findByOrderId.mockResolvedValue(shipments);

      const result = await service.getOutboundByOrderId('ol_order_1');

      expect(result).toBe(shipments);
      expect(repository.findByOrderId).toHaveBeenCalledWith('ol_order_1', 'outbound');
    });
  });

  describe('findByFulfillmentWorkIds', () => {
    it('should ask the repository once for the whole page, never per work', async () => {
      // The `getEarliestOrderDateByConnection` (#2083) N+1 precedent: batched
      // BEFORE any loop, so a page of 100 works is one query and not 100.
      repository.findByFulfillmentWorkIds.mockResolvedValue([]);

      await service.findByFulfillmentWorkIds(['w1', 'w2', 'w3'], 'outbound');

      expect(repository.findByFulfillmentWorkIds).toHaveBeenCalledTimes(1);
      expect(repository.findByFulfillmentWorkIds).toHaveBeenCalledWith(
        ['w1', 'w2', 'w3'],
        'outbound',
      );
    });

    it('should omit a work with no shipment rather than key it to an empty array', async () => {
      // The `listActiveHoldsForWorks` convention — absence means "no outbound
      // parcel", so a caller defaults with `?? []`.
      repository.findByFulfillmentWorkIds.mockResolvedValue([
        makeShipment({ id: 'ol_shipment_1', fulfillmentWorkId: 'w1' }),
      ]);

      const byWork = await service.findByFulfillmentWorkIds(['w1', 'w2'], 'outbound');

      expect(byWork.has('w2')).toBe(false);
      expect([...byWork.keys()]).toEqual(['w1']);
    });

    it('should bucket several shipments for one work under that work id', async () => {
      // A cancel + re-issue leaves two rows on one work; neither may be lost.
      repository.findByFulfillmentWorkIds.mockResolvedValue([
        makeShipment({ id: 'ol_shipment_1', fulfillmentWorkId: 'w1' }),
        makeShipment({ id: 'ol_shipment_2', fulfillmentWorkId: 'w1' }),
        makeShipment({ id: 'ol_shipment_3', fulfillmentWorkId: 'w2' }),
      ]);

      const byWork = await service.findByFulfillmentWorkIds(['w1', 'w2'], 'outbound');

      expect(byWork.get('w1')?.map((shipment) => shipment.id)).toEqual([
        'ol_shipment_1',
        'ol_shipment_2',
      ]);
      expect(byWork.get('w2')?.map((shipment) => shipment.id)).toEqual(['ol_shipment_3']);
    });
  });

  describe('list', () => {
    it('should delegate filters + pagination to the repository and return the page', async () => {
      const filters: ShipmentFilters = { status: 'generated', hasTracking: true };
      const pagination: ShipmentPagination = { limit: 20, offset: 0 };
      const page: PaginatedShipments = { items: [makeShipment()], total: 1 };
      repository.findMany.mockResolvedValue(page);

      const result = await service.list(filters, pagination);

      expect(repository.findMany).toHaveBeenCalledWith(filters, pagination);
      expect(result).toBe(page);
    });
  });

  describe('getById', () => {
    it('should return the shipment when found', async () => {
      const shipment = makeShipment();
      repository.findById.mockResolvedValue(shipment);

      await expect(service.getById('ol_shipment_1')).resolves.toBe(shipment);
      expect(repository.findById).toHaveBeenCalledWith('ol_shipment_1');
    });

    it('should return null when not found', async () => {
      repository.findById.mockResolvedValue(null);

      await expect(service.getById('missing')).resolves.toBeNull();
    });
  });

  describe('getActiveByOrderId', () => {
    it('should delegate to the repository active-by-order lookup', async () => {
      const shipment = makeShipment();
      repository.findActiveByOrderId.mockResolvedValue(shipment);

      await expect(service.getActiveByOrderId('ol_order_1')).resolves.toBe(shipment);
      // The cohort is stated explicitly (#2373) — the panel shows the order's
      // outbound shipment, never a return label.
      expect(repository.findActiveByOrderId).toHaveBeenCalledWith('ol_order_1', 'outbound');
    });
  });

  describe('getLatestOutboundTrackingNumber (#3553)', () => {
    it('should be null when the order has no shipment', async () => {
      repository.findByOrderId.mockResolvedValue([]);

      await expect(service.getLatestOutboundTrackingNumber('ol_order_1')).resolves.toBeNull();
    });

    it('should be null when no shipment has a tracking number yet', async () => {
      repository.findByOrderId.mockResolvedValue([{ trackingNumber: null } as Shipment]);

      await expect(service.getLatestOutboundTrackingNumber('ol_order_1')).resolves.toBeNull();
    });

    it('should return the newest tracking number and ask for outbound only', async () => {
      repository.findByOrderId.mockResolvedValue([
        { trackingNumber: 'OLD', createdAt: new Date('2026-05-01T00:00:00Z') } as Shipment,
        { trackingNumber: 'NEW', createdAt: new Date('2026-05-02T00:00:00Z') } as Shipment,
        { trackingNumber: null, createdAt: new Date('2026-05-03T00:00:00Z') } as Shipment,
      ]);

      await expect(service.getLatestOutboundTrackingNumber('ol_order_1')).resolves.toBe('NEW');
      expect(repository.findByOrderId).toHaveBeenCalledWith('ol_order_1', 'outbound');
    });

    it('should skip a newer cancelled or failed label and keep a delivered one', async () => {
      repository.findByOrderId.mockResolvedValue([
        makeShipment({
          status: 'delivered',
          trackingNumber: 'REAL',
          createdAt: new Date('2026-05-01T00:00:00Z'),
        }),
        makeShipment({
          status: 'failed',
          trackingNumber: 'FAILED',
          createdAt: new Date('2026-05-02T00:00:00Z'),
        }),
        makeShipment({
          status: 'cancelled',
          trackingNumber: 'CANCELLED',
          createdAt: new Date('2026-05-03T00:00:00Z'),
        }),
      ]);

      await expect(service.getLatestOutboundTrackingNumber('ol_order_1')).resolves.toBe('REAL');
    });

    it('should be null when the only numbered label was cancelled', async () => {
      repository.findByOrderId.mockResolvedValue([
        makeShipment({ status: 'cancelled', trackingNumber: 'CANCELLED' }),
      ]);

      await expect(service.getLatestOutboundTrackingNumber('ol_order_1')).resolves.toBeNull();
    });
  });

  describe('summarize (#4043)', () => {
    /** A fake count: answers from the filters it was asked about. */
    function countBy(filters: ShipmentFilters): number {
      if (filters.waybillRelayFailureCountAtLeast !== undefined) return 4;
      if (filters.views) return filters.shippingMethod === 'omp' ? 1 : 6;
      if (filters.status) return { draft: 2, failed: 3 }[filters.status as 'draft' | 'failed'] ?? 0;
      if (filters.hasProviderShipmentId) return 7;
      if (filters.shippingMethod) return filters.shippingMethod === 'omp' ? 5 : 0;
      if (filters.connectionId) return filters.connectionId === 'conn-inpost' ? 9 : 0;
      return 12;
    }

    beforeEach(() => {
      repository.count.mockImplementation((filters) => Promise.resolve(countBy(filters)));
      repository.listConnectionIds.mockResolvedValue(['conn-inpost', 'conn-unused']);
      repository.findMany.mockResolvedValue({
        items: [
          makeShipment({ id: 'a', status: 'failed', errorMessage: 'Receiver phone invalid' }),
          makeShipment({ id: 'b', status: 'failed', errorMessage: 'Receiver phone invalid' }),
        ],
        total: 2,
      });
    });

    it('should count each axis with its own filter removed and keep every other filter', async () => {
      const filters: ShipmentFilters = {
        status: 'failed',
        shippingMethod: 'kurier',
        connectionId: 'conn-inpost',
        direction: 'outbound',
      };

      await service.summarize(filters, { waybillRelayStuckFloor: 3 });

      const asked = repository.count.mock.calls.map(([f]) => f);
      // Status tabs: no status, the other filters kept.
      expect(asked).toContainEqual({ shippingMethod: 'kurier', connectionId: 'conn-inpost', direction: 'outbound', status: 'draft' });
      // Method options: no method, status kept.
      expect(asked).toContainEqual({ status: 'failed', connectionId: 'conn-inpost', direction: 'outbound', shippingMethod: 'omp' });
      // Connection options: no connection.
      expect(asked).toContainEqual({ status: 'failed', shippingMethod: 'kurier', direction: 'outbound', connectionId: 'conn-unused' });
      // Stuck relays: every filter kept, plus the floor.
      expect(asked).toContainEqual({ ...filters, waybillRelayFailureCountAtLeast: 3 });
    });

    it('should report each count, drop connections with none, and subtract marketplace-fulfilled from to send', async () => {
      const summary = await service.summarize({}, { waybillRelayStuckFloor: 3 });

      expect(summary).toMatchObject({
        total: 12,
        byStatus: expect.objectContaining({ draft: 2, failed: 3, delivered: 0 }),
        byProcessor: { omp: 5, carrier: 7 },
        byMethod: expect.objectContaining({ omp: 5, kurier: 0 }),
        byConnection: { 'conn-inpost': 9 },
        waybillRelayStuck: 4,
        toSend: 5,
      });
    });

    it('should count only parcels going out as to send, since a return label is the buyer\'s to send', async () => {
      await service.summarize({}, { waybillRelayStuckFloor: 3 });
      const toSendAsks = repository.count.mock.calls.map(([f]) => f).filter((f) => f.views !== undefined);
      expect(toSendAsks.length).toBeGreaterThan(0);
      expect(toSendAsks.every((f) => f.direction === 'outbound')).toBe(true);

      const returnsOnly = await service.summarize({ direction: 'return' }, { waybillRelayStuckFloor: 3 });
      expect(returnsOnly.toSend).toBe(0);
    });

    it('should group failures from every page, read once with the status swapped for failed', async () => {
      const summary = await service.summarize({ status: 'delivered' }, { waybillRelayStuckFloor: 3 });

      expect(repository.findMany).toHaveBeenCalledWith(
        { status: 'failed', views: ['failed'] },
        { limit: 500, offset: 0 },
      );
      expect(summary.failedCauseGroups).toEqual([
        expect.objectContaining({ connectionId: 'conn-inpost', count: 2, sampleReason: 'Receiver phone invalid' }),
      ]);
    });
  });

  describe('hasConsumedReservations (#2348)', () => {
    it('should be false when the order has no shipments at all', async () => {
      repository.findByOrderId.mockResolvedValue([]);

      await expect(service.hasConsumedReservations('ol_order_1')).resolves.toBe(false);
    });

    it('should be false when no shipment has claimed the marker', async () => {
      repository.findByOrderId.mockResolvedValue([makeShipment({ reservationConsumedAt: null })]);

      await expect(service.hasConsumedReservations('ol_order_1')).resolves.toBe(false);
    });

    it('should be true when a shipment carries the marker', async () => {
      repository.findByOrderId.mockResolvedValue([
        makeShipment({ reservationConsumedAt: new Date('2026-05-21T16:00:00Z') }),
      ]);

      await expect(service.hasConsumedReservations('ol_order_1')).resolves.toBe(true);
    });

    it('should be true when ANY shipment carries the marker', async () => {
      // Partial dispatch is not modelled (`shipments` carries no line
      // composition), so the conservative reading — do not restore — is the one
      // that cannot oversell.
      repository.findByOrderId.mockResolvedValue([
        makeShipment({ id: 'ol_shipment_1', reservationConsumedAt: null }),
        makeShipment({
          id: 'ol_shipment_2',
          reservationConsumedAt: new Date('2026-05-21T16:00:00Z'),
        }),
      ]);

      await expect(service.hasConsumedReservations('ol_order_1')).resolves.toBe(true);
    });
  });
});
