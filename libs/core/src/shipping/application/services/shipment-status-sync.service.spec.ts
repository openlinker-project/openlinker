/**
 * ShipmentStatusSyncService — unit tests (#838, #1947)
 *
 * Covers the waybill relay and the state that bounds it: the `>= dispatched`
 * gate (a `generated` shipment backfills `Shipment.trackingNumber` but notifies
 * nobody), the at-most-once claim on `Shipment.waybillRelayedAt`, the
 * terminal-status guard (`cancelled`/`failed` suppress the relay but `delivered`
 * must NOT), the transient-vs-structural split on `unsupported`, and the
 * retryable `delivered` relay (#3506, G02-7): its stamp/failure bookkeeping and
 * the bounded re-drive pass. Since #4465 a carrier-reported pickup of a
 * `generated` shipment hands over to `notifyDispatched` as the handover moment.
 *
 * @module libs/core/src/shipping/application/services
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type {
  IOrderLifecycleRelayService,
  OrderLifecycleRelayResult,
} from '@openlinker/core/orders';
import type { ISyncCursorsService } from '@openlinker/core/sync';

import { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { TrackingSnapshot } from '../../domain/types/tracking-snapshot.types';
import type { IShipmentDispatchNotificationService } from '../interfaces/shipment-dispatch-notification.service.interface';
import type { ICourierHandoverService } from '../interfaces/courier-handover.service.interface';
import {
  DELIVERED_RELAY_MAX_AGE_MS,
  DELIVERED_RELAY_MAX_FAILURES,
  WAYBILL_RELAY_MAX_FAILURES,
  DELIVERED_RELAY_REDRIVE_LIMIT,
  DELIVERED_RELAY_RETRY_AFTER_MS,
} from '../types/shipment-status-sync.types';
import {
  CARRIER_HANDOVER_NOTICE_SINCE_CURSOR_KEY,
  ShipmentStatusSyncService,
} from './shipment-status-sync.service';

const CARRIER = 'conn-inpost';
const SOURCE = 'conn-allegro';
const PS1 = 'conn-ps-1';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  // `?? 'prov-abc'` would mask an explicit `null`, but `=== undefined` keeps
  // null pass-through clean without a non-null assertion.
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    overrides.connectionId ?? CARRIER,
    overrides.shippingMethod ?? 'paczkomat',
    overrides.status ?? 'dispatched',
    overrides.providerShipmentId === undefined ? 'prov-abc' : overrides.providerShipmentId,
    overrides.paczkomatId ?? null,
    overrides.trackingNumber ?? null,
    overrides.labelPdfRef ?? null,
    overrides.dispatchedAt ?? new Date('2026-05-27T10:00:00.000Z'),
    overrides.deliveredAt ?? null,
    overrides.cancelledAt ?? null,
    overrides.failedAt ?? null,
    overrides.errorMessage ?? null,
    overrides.createdAt ?? new Date('2026-05-27T09:00:00.000Z'),
    overrides.updatedAt ?? new Date('2026-05-27T10:00:00.000Z'),
    overrides.sourceDeliveryMethodId ?? null,
    overrides.carrier === undefined ? null : overrides.carrier,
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

/** Relay result helper — one target per connection, `applied` unless overridden. */
function relayResult(
  ...targets: OrderLifecycleRelayResult['targets']
): OrderLifecycleRelayResult {
  return { targets: targets.length > 0 ? targets : [{ connectionId: SOURCE, outcome: 'applied' }] };
}

function snapshot(overrides: Partial<TrackingSnapshot> = {}): TrackingSnapshot {
  return {
    status: 'dispatched',
    ...overrides,
  };
}

describe('ShipmentStatusSyncService', () => {
  let shipments: jest.Mocked<ShipmentRepositoryPort>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let relay: jest.Mocked<IOrderLifecycleRelayService>;
  let getTracking: jest.Mock;
  let projection: { recompute: jest.Mock; announceShippedWithoutTracking: jest.Mock };
  let dispatchNotification: jest.Mocked<IShipmentDispatchNotificationService>;
  let cursors: { getCursor: jest.Mock };
  let courierHandovers: { recordCarrierPickup: jest.Mock };
  let service: ShipmentStatusSyncService;

  beforeEach(() => {
    shipments = {
      create: jest.fn(),
      findMany: jest.fn(),
      findById: jest.fn(),
      findByOrderId: jest.fn(),
      findActiveByOrderId: jest.fn(),
      findByProviderShipmentId: jest.fn(),
      findBranchOneByOrderAndConnection: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
      // Claim is won by default; individual tests override to simulate a
      // concurrent trigger or an already-relayed waybill.
      claimWaybillRelay: jest.fn().mockResolvedValue(true),
      releaseWaybillRelay: jest.fn().mockResolvedValue(undefined),
      giveUpWaybillRelay: jest.fn().mockResolvedValue(undefined),
      reopenGivenUpWaybillRelay: jest.fn().mockResolvedValue(false),
      clearWaybillRelayFailures: jest.fn().mockResolvedValue(undefined),
      listDispatchedAwaitingReservationConsume: jest.fn(),
      claimReservationConsume: jest.fn(),
      claimFulfillmentWorkLink: jest.fn(),
      // #3506: nothing owed by default, so the re-drive pass is a no-op unless
      // a test stages candidates.
      findDeliveredRelayPending: jest.fn().mockResolvedValue([]),
      markDeliveredRelayed: jest.fn().mockResolvedValue(true),
      recordDeliveredRelayFailure: jest.fn().mockResolvedValue(1),
    } as unknown as jest.Mocked<ShipmentRepositoryPort>;

    relay = {
      relay: jest.fn().mockResolvedValue(relayResult()),
    } as unknown as jest.Mocked<IOrderLifecycleRelayService>;

    getTracking = jest.fn();

    integrations = {
      getAdapter: jest.fn(),
      getCapabilityAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
      resolveAdapterMetadata: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    (integrations.getCapabilityAdapter as jest.Mock).mockResolvedValue({ getTracking });
    // Carrier-hint resolution (`getAdapter`) feeds the relay's `carrier`.
    (integrations.getAdapter as jest.Mock).mockResolvedValue({
      metadata: { platformType: 'inpost' },
    });

    projection = { recompute: jest.fn(), announceShippedWithoutTracking: jest.fn() };
    // Neutral by default: a no-op answer, so tests that do not stage a carrier
    // pickup see no extra projection or propagation from it.
    dispatchNotification = {
      notifyDispatched: jest.fn().mockResolvedValue({
        shipmentId: 'ol_shipment_1',
        outcome: 'skipped-not-generated',
        source: 'absent',
        destinations: [],
      }),
    };
    // No pickup-notice cutoff by default: every generated shipment qualifies.
    cursors = { getCursor: jest.fn().mockResolvedValue(null) };
    courierHandovers = { recordCarrierPickup: jest.fn().mockResolvedValue(false) };
    service = new ShipmentStatusSyncService(
      shipments,
      integrations,
      relay,
      projection,
      dispatchNotification,
      cursors as unknown as ISyncCursorsService,
      courierHandovers as unknown as ICourierHandoverService,
    );
  });

  describe('shipped announcement waits for the tracking number (#3554)', () => {
    it('should reproject when only the tracking number arrives, so a waiting order announces', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW789' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(projection.recompute).toHaveBeenCalledWith(s.orderId);
    });

    it('should announce without a number once the shipment has waited past the grace period', async () => {
      const s = makeShipment({
        status: 'dispatched',
        trackingNumber: null,
        dispatchedAt: new Date(Date.now() - 31 * 60 * 1000),
      });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(projection.announceShippedWithoutTracking).toHaveBeenCalledWith(s.orderId);
    });

    it('should keep waiting while the shipment is still inside the grace period', async () => {
      const s = makeShipment({
        status: 'dispatched',
        trackingNumber: null,
        dispatchedAt: new Date(Date.now() - 5 * 60 * 1000),
      });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(projection.announceShippedWithoutTracking).not.toHaveBeenCalled();
      expect(projection.recompute).not.toHaveBeenCalled();
    });
  });

  describe('page mechanics', () => {
    it('returns zero counters and wraps to 0 when the page is empty', async () => {
      shipments.findMany.mockResolvedValue({ items: [], total: 0 });
      const result = await service.sync(CARRIER, { limit: 50 });
      expect(result).toEqual({
        scanned: 0,
        updated: 0,
        propagated: 0,
        failed: 0,
        total: 0,
        nextOffset: 0,
        deliveredRelaysRetried: 0,
        deliveredRelaysRecovered: 0,
      });
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('keeps the offset stationary when the page is empty mid-scan (so the cursor can advance externally)', async () => {
      // Empty page is a degenerate read; consumed = offset + 0 = offset. The
      // caller's cursor advancer sees the same offset on the next tick — that's
      // expected for the OfferStatusSync precedent too.
      shipments.findMany.mockResolvedValue({ items: [], total: 100 });
      const result = await service.sync(CARRIER, { offset: 50, limit: 50 });
      expect(result.nextOffset).toBe(50);
    });

    it('wraps nextOffset to 0 when the scan reaches total', async () => {
      const s = makeShipment({ trackingNumber: '6800000001', status: 'dispatched' });
      getTracking.mockResolvedValue(snapshot({ status: 'delivered', trackingNumber: '6800000001', deliveredAt: new Date('2026-05-28') }));
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      const result = await service.sync(CARRIER, { offset: 0, limit: 50 });
      expect(result.nextOffset).toBe(0);
      expect(result.scanned).toBe(1);
    });

    it('skips shipments without a providerShipmentId without calling the carrier', async () => {
      const s = makeShipment({ providerShipmentId: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      const result = await service.sync(CARRIER, { limit: 50 });
      expect(getTracking).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
      expect(result.failed).toBe(0);
    });

    it('counts a failure when getTracking throws but continues the page', async () => {
      const failing = makeShipment({ id: 'ol_shipment_a' });
      const succeeding = makeShipment({ id: 'ol_shipment_b' });
      shipments.findMany.mockResolvedValue({ items: [failing, succeeding], total: 2 });
      getTracking
        .mockRejectedValueOnce(new Error('carrier 500'))
        .mockResolvedValueOnce(snapshot({ status: 'delivered', deliveredAt: new Date('2026-05-28') }));
      const result = await service.sync(CARRIER, { limit: 50 });
      expect(result).toMatchObject({ scanned: 2, failed: 1, updated: 1 });
    });
  });

  describe('status transitions', () => {
    it('advances into a terminal state (delivered) with deliveredAt set', async () => {
      const s = makeShipment({ trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      const deliveredAt = new Date('2026-05-28T12:00:00.000Z');
      getTracking.mockResolvedValue(snapshot({ status: 'delivered', deliveredAt }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ status: 'delivered', deliveredAt }),
      );
    });

    it('advances into terminal cancelled with cancelledAt populated', async () => {
      const s = makeShipment({ trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'cancelled' }));
      await service.sync(CARRIER, { limit: 50 });
      const patch = shipments.update.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch.status).toBe('cancelled');
      expect(patch.cancelledAt).toBeInstanceOf(Date);
    });

    it('does NOT advance generated → dispatched (left to #837 notifyDispatched)', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('should advance dispatched -> in-transit so a moving parcel is not shown as just handed over (#4517)', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(s.id, { status: 'in-transit' });
    });

    it('should not advance a generated shipment to in-transit (the handover stays with #837)', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).not.toHaveBeenCalled();
    });
  });

  describe('tracking exceptions (#4517)', () => {
    it('should record a delivery problem the carrier reports', async () => {
      const s = makeShipment({ status: 'in-transit', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit', exception: 'delivery-problem' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(s.id, { providerCode: 'tracking.delivery-problem' });
    });

    it('should clear the delivery problem once the carrier stops reporting it', async () => {
      const s = makeShipment({
        status: 'in-transit',
        trackingNumber: '6800000001',
        providerCode: 'tracking.delivery-problem',
      });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(s.id, { providerCode: null });
    });

    it('should mark a returned parcel as returned, not as a refused label', async () => {
      const s = makeShipment({ status: 'in-transit', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'failed', exception: 'returned' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ status: 'failed', providerCode: 'tracking.returned' }),
      );
    });

    it('should never overwrite a label refusal code', async () => {
      const s = makeShipment({ status: 'in-transit', trackingNumber: '6800000001', providerCode: 'target_point' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit', exception: 'delivery-problem' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).not.toHaveBeenCalled();
    });
  });

  describe('delivered lifecycle relay (#3526)', () => {
    it('relays `delivered` with the carrier instant on the delivered transition', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: 'ALREADY-KNOWN' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      const deliveredAt = new Date('2026-05-28T12:00:00.000Z');
      // No NEW tracking number in this snapshot — the delivered relay must
      // fire independent of whatever the waybill logic decides, unlike the
      // waybill relay above which needs a null→value transition to run at
      // all.
      getTracking.mockResolvedValue(
        snapshot({ status: 'delivered', trackingNumber: 'ALREADY-KNOWN', deliveredAt }),
      );

      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledWith({
        internalOrderId: s.orderId,
        originConnectionId: CARRIER,
        event: { type: 'delivered', deliveredAt },
      });
    });

    it('does NOT relay delivered for a non-delivered transition', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'cancelled' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ type: 'delivered' }) }),
      );
    });

    it('does NOT re-relay delivered when the shipment already reads delivered (redelivered webhook)', async () => {
      // The guard is the SAME status comparison that already gates
      // `patch.status` — once the row is `delivered`, a redelivered webhook
      // observes `snapshot.status === shipment.status` and fires nothing.
      const s = makeShipment({ status: 'delivered', deliveredAt: new Date('2026-05-28') });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      getTracking.mockResolvedValue(
        snapshot({ status: 'delivered', deliveredAt: new Date('2026-05-28') }),
      );

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(relay.relay).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('fires from the webhook-triggered path too', async () => {
      const s = makeShipment({ status: 'in-transit' });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      const deliveredAt = new Date('2026-05-28T12:00:00.000Z');
      getTracking.mockResolvedValue(snapshot({ status: 'delivered', deliveredAt }));

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({ event: { type: 'delivered', deliveredAt } }),
      );
    });

    it('never throws when the relay itself throws — the rest of the patch still applies', async () => {
      relay.relay.mockRejectedValue(new Error('identifier resolution exploded'));
      const s = makeShipment({ status: 'dispatched', trackingNumber: 'KNOWN' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({ status: 'delivered', trackingNumber: 'KNOWN', deliveredAt: new Date('2026-05-28') }),
      );

      await expect(service.sync(CARRIER, { limit: 50 })).resolves.toBeDefined();
      const patch = shipments.update.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch.status).toBe('delivered');
    });
  });

  describe('delivered relay bookkeeping (#3506, G02-7)', () => {
    const deliveredAt = new Date('2026-05-28T12:00:00.000Z');

    async function syncIntoDelivered(): Promise<Shipment> {
      const s = makeShipment({ status: 'dispatched', trackingNumber: 'KNOWN' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({ status: 'delivered', trackingNumber: 'KNOWN', deliveredAt }),
      );
      await service.sync(CARRIER, { limit: 50 });
      return s;
    }

    it('should stamp the relay as done when every participant applies it', async () => {
      const s = await syncIntoDelivered();

      expect(shipments.markDeliveredRelayed).toHaveBeenCalledWith(s.id, expect.any(Date));
      expect(shipments.recordDeliveredRelayFailure).not.toHaveBeenCalled();
    });

    it('should stamp the relay as done when a participant structurally declines it', async () => {
      // Allegro / WooCommerce / Erli have no delivered state — a decline, not a
      // failure: there is nothing a retry could change.
      relay.relay.mockResolvedValue(
        relayResult({
          connectionId: SOURCE,
          outcome: 'unsupported',
          unsupportedReason: 'no-capability',
          detail: 'no delivered member',
        }),
      );

      const s = await syncIntoDelivered();

      expect(shipments.markDeliveredRelayed).toHaveBeenCalledWith(s.id, expect.any(Date));
      expect(shipments.recordDeliveredRelayFailure).not.toHaveBeenCalled();
    });

    it('should count a failure and leave the relay owed when a participant rejects it', async () => {
      // G02-7 Run 1: the PrestaShop destination could not resolve a delivered
      // state and rejected — previously logged and never retried.
      relay.relay.mockResolvedValue(
        relayResult(
          { connectionId: SOURCE, outcome: 'unsupported', unsupportedReason: 'no-capability' },
          { connectionId: PS1, outcome: 'rejected', detail: 'no delivered state' },
        ),
      );

      const s = await syncIntoDelivered();

      expect(shipments.recordDeliveredRelayFailure).toHaveBeenCalledWith(s.id, expect.any(Date));
      expect(shipments.markDeliveredRelayed).not.toHaveBeenCalled();
      // The terminal status still lands — the retry is the re-drive pass's job.
      const patch = shipments.update.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch.status).toBe('delivered');
    });

    it('should count a failure when a participant adapter cannot be resolved', async () => {
      relay.relay.mockResolvedValue(
        relayResult({ connectionId: PS1, outcome: 'unsupported', unsupportedReason: 'adapter-unresolved' }),
      );

      const s = await syncIntoDelivered();

      expect(shipments.recordDeliveredRelayFailure).toHaveBeenCalledWith(s.id, expect.any(Date));
    });

    it('should count a failure when the relay throws before reaching anyone', async () => {
      relay.relay.mockRejectedValue(new Error('identifier resolution exploded'));

      const s = await syncIntoDelivered();

      expect(shipments.recordDeliveredRelayFailure).toHaveBeenCalledWith(s.id, expect.any(Date));
      expect(shipments.markDeliveredRelayed).not.toHaveBeenCalled();
    });

    it('should still apply the patch when the bookkeeping write itself fails', async () => {
      shipments.markDeliveredRelayed.mockRejectedValue(new Error('db blip'));

      const s = await syncIntoDelivered();

      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ status: 'delivered' }),
      );
    });
  });

  describe('delivered relay re-drive pass (#3506, G02-7)', () => {
    const deliveredAt = new Date('2026-05-28T12:00:00.000Z');
    const owed = (): Shipment =>
      makeShipment({ id: 'ol_shipment_owed', status: 'delivered', deliveredAt });

    beforeEach(() => {
      shipments.findMany.mockResolvedValue({ items: [], total: 0 });
    });

    it('should re-drive an owed delivered relay and stamp it when it lands on a later tick', async () => {
      shipments.findDeliveredRelayPending.mockResolvedValue([owed()]);

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_1',
        originConnectionId: CARRIER,
        event: { type: 'delivered', deliveredAt },
      });
      expect(shipments.markDeliveredRelayed).toHaveBeenCalledWith(
        'ol_shipment_owed',
        expect.any(Date),
      );
      expect(result).toMatchObject({ deliveredRelaysRetried: 1, deliveredRelaysRecovered: 1 });
    });

    it('should count another failure when the re-driven relay is rejected again', async () => {
      shipments.findDeliveredRelayPending.mockResolvedValue([owed()]);
      relay.relay.mockResolvedValue(relayResult({ connectionId: PS1, outcome: 'rejected' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.recordDeliveredRelayFailure).toHaveBeenCalledWith(
        'ol_shipment_owed',
        expect.any(Date),
      );
      expect(shipments.markDeliveredRelayed).not.toHaveBeenCalled();
      expect(result).toMatchObject({ deliveredRelaysRetried: 1, deliveredRelaysRecovered: 0 });
    });

    it('should bound the candidate read by page size, failure count, age and back-off', async () => {
      const before = Date.now();

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.findDeliveredRelayPending).toHaveBeenCalledTimes(1);
      const [connectionId, options] = shipments.findDeliveredRelayPending.mock.calls[0];
      expect(connectionId).toBe(CARRIER);
      expect(options.limit).toBe(DELIVERED_RELAY_REDRIVE_LIMIT);
      expect(options.maxFailures).toBe(DELIVERED_RELAY_MAX_FAILURES);
      const after = Date.now();
      expect(options.deliveredSince.getTime()).toBeGreaterThanOrEqual(before - DELIVERED_RELAY_MAX_AGE_MS);
      expect(options.deliveredSince.getTime()).toBeLessThanOrEqual(after - DELIVERED_RELAY_MAX_AGE_MS);
      expect(options.lastFailureBefore.getTime()).toBeGreaterThanOrEqual(before - DELIVERED_RELAY_RETRY_AFTER_MS);
      expect(options.lastFailureBefore.getTime()).toBeLessThanOrEqual(after - DELIVERED_RELAY_RETRY_AFTER_MS);
    });

    it('should log a give-up once when a failure exhausts the bound', async () => {
      shipments.findDeliveredRelayPending.mockResolvedValue([owed()]);
      relay.relay.mockResolvedValue(relayResult({ connectionId: PS1, outcome: 'rejected' }));
      shipments.recordDeliveredRelayFailure.mockResolvedValue(DELIVERED_RELAY_MAX_FAILURES);
      const error = jest
        .spyOn((service as unknown as { logger: { error: (message: string) => void } }).logger, 'error')
        .mockImplementation(() => undefined);

      await service.sync(CARRIER, { limit: 50 });

      expect(error.mock.calls.some((call) => String(call[0]).includes('delivered_relay_given_up'))).toBe(true);
    });

    it('should not fail the sync when the candidate read throws', async () => {
      shipments.findDeliveredRelayPending.mockRejectedValue(new Error('db down'));

      await expect(service.sync(CARRIER, { limit: 50 })).resolves.toMatchObject({
        deliveredRelaysRetried: 0,
        deliveredRelaysRecovered: 0,
      });
    });
  });

  describe('waybill relay (#1947)', () => {
    it('backfills tracking on a generated shipment WITHOUT relaying to anyone', async () => {
      // #837's notifyDispatched owns the generated → dispatched transition and
      // its own at-most-once notify; #838 must not race it.
      const s = makeShipment({ status: 'generated', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'generated', trackingNumber: 'NEW123' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW123' }),
      );
      expect(relay.relay).not.toHaveBeenCalled();
      expect(shipments.claimWaybillRelay).not.toHaveBeenCalled();
      expect(result.propagated).toBe(0);
      expect(result.updated).toBe(1);
    });

    it('relays the waybill to every participant on a dispatched shipment, with carrier hint and origin', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledTimes(1);
      expect(relay.relay).toHaveBeenCalledWith({
        internalOrderId: s.orderId,
        // Origin is the carrier connection, so the relay reaches the SOURCE
        // marketplace as well as every destination shop.
        originConnectionId: CARRIER,
        event: {
          type: 'dispatched',
          trackingNumber: 'NEW456',
          carrier: { platformType: 'inpost' },
        },
        recordShippingNotice: true,
      });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW456' }),
      );
      expect(result.propagated).toBe(1);
    });

    it('carries the carrier backfilled in the same tick on the relayed hint (#4496)', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({ status: 'dispatched', trackingNumber: 'NEW789', carrier: 'ups' }),
      );

      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({
          event: {
            type: 'dispatched',
            trackingNumber: 'NEW789',
            carrier: { platformType: 'inpost', carrier: 'ups' },
          },
        }),
      );
    });

    it('DELIVERED still relays — a delivered parcel unambiguously shipped', async () => {
      // Regression guard: `delivered` is terminal, so a naive
      // "skip the relay on any terminal status" guard would consume the
      // null→value transition and lose the waybill forever on the FASTEST
      // orders (one poll can carry delivered + the first waybill together).
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({
          status: 'delivered',
          trackingNumber: 'FAST999',
          deliveredAt: new Date('2026-05-28'),
        }),
      );

      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ trackingNumber: 'FAST999' }),
        }),
      );
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ status: 'delivered', trackingNumber: 'FAST999' }),
      );
    });

    it.each(['cancelled', 'failed'] as const)(
      'does NOT relay when the snapshot turns the shipment %s, but still persists the number',
      async (terminal) => {
        // Relaying here would mark the marketplace order sent and attach a
        // waybill for a parcel that will never move — plus notify the buyer.
        const s = makeShipment({ status: 'dispatched', trackingNumber: null });
        shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
        getTracking.mockResolvedValue(
          snapshot({ status: terminal, trackingNumber: 'DEAD777' }),
        );

        const result = await service.sync(CARRIER, { limit: 50 });

        expect(relay.relay).not.toHaveBeenCalled();
        expect(shipments.update).toHaveBeenCalledWith(
          s.id,
          expect.objectContaining({ status: terminal, trackingNumber: 'DEAD777' }),
        );
        expect(result.propagated).toBe(0);
      },
    );

    it('does not relay twice when the claim is already held (concurrent poll + webhook)', async () => {
      shipments.claimWaybillRelay.mockResolvedValue(false);
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).not.toHaveBeenCalled();
      // The number is DATA — it still lands even though this caller relayed nothing.
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW456' }),
      );
      expect(result.propagated).toBe(0);
    });

    it('relays only once across two consecutive syncs (the claim is consumed)', async () => {
      const first = makeShipment({ status: 'dispatched', trackingNumber: null });
      // Second run sees the row as the first run left it: number persisted, so
      // the null→value diff no longer fires.
      const second = makeShipment({
        status: 'dispatched',
        trackingNumber: 'NEW456',
        waybillRelayedAt: new Date('2026-05-27T10:05:00.000Z'),
      });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      shipments.findMany.mockResolvedValueOnce({ items: [first], total: 1 });
      await service.sync(CARRIER, { limit: 50 });
      shipments.findMany.mockResolvedValueOnce({ items: [second], total: 1 });
      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledTimes(1);
    });

    it('releases the claim and withholds the number when a target REJECTS', async () => {
      relay.relay.mockResolvedValue(
        relayResult({ connectionId: SOURCE, outcome: 'rejected', detail: 'Allegro 422' }),
      );
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        s.id,
        // #2073 — the release and the failure record are one call, so the
        // reason and the participant are pinned here rather than separately.
        expect.objectContaining({ reason: 'rejected', connectionId: SOURCE }),
      );
      // Withheld so the next poll re-detects the diff and retries.
      expect(shipments.update).not.toHaveBeenCalled();
      expect(result.propagated).toBe(0);
      // Handled inside buildPatch, not the outer try — the job stays healthy.
      expect(result.failed).toBe(0);
    });

    it('treats unsupported/adapter-unresolved as TRANSIENT — releases the claim so a retry can happen', async () => {
      // A connection mid-re-auth must not be recorded as "delivered", or the
      // waybill is lost forever the moment the number is persisted.
      relay.relay.mockResolvedValue(
        relayResult({
          connectionId: SOURCE,
          outcome: 'unsupported',
          unsupportedReason: 'adapter-unresolved',
        }),
      );
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ reason: 'adapter-unresolved', connectionId: SOURCE }),
      );
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('treats unsupported/no-capability as STRUCTURAL — keeps the claim and persists the number', async () => {
      // Nothing to retry: this participant will never accept a waybill. Mirrors
      // the skip the old destination-only push performed.
      relay.relay.mockResolvedValue(
        relayResult({
          connectionId: PS1,
          outcome: 'unsupported',
          unsupportedReason: 'no-capability',
        }),
      );
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).not.toHaveBeenCalled();
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW456' }),
      );
      expect(result.propagated).toBe(1);
    });

    // #3365 audit: `OrderLifecycleRelayService` answers with NO targets when no
    // participant resolves - an order whose `Order` identifier mapping is
    // missing, most commonly. `transientlyUnreached` was then empty, so the
    // code fell through to the success path and reported `'relayed'` with the
    // claim already taken and never released: the waybill claim burnt on the
    // first tick, the failure counter reading 0, the badge never rendering, and
    // the claim unable to be re-taken. Ever.
    it('releases the claim when the relay reached NOBODY at all', async () => {
      relay.relay.mockResolvedValue({ targets: [] });
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ reason: 'adapter-unresolved', connectionId: null }),
      );
      // And it must NOT be reported as a success, which is what cleared the
      // history and made the burnt claim look healthy.
      expect(shipments.clearWaybillRelayFailures).not.toHaveBeenCalled();
    });

    it('a relay THROW releases the claim and does not discard the rest of the patch', async () => {
      // The relay reports per-target outcomes rather than throwing, but it CAN
      // throw before its loop (identifier resolution). An unhandled throw would
      // abort the patch build and lose the terminal status + carrier backfill.
      relay.relay.mockRejectedValue(new Error('identifier resolution exploded'));
      const s = makeShipment({ status: 'dispatched', trackingNumber: null, carrier: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({
          status: 'delivered',
          trackingNumber: 'NEW456',
          carrier: 'inpost',
          deliveredAt: new Date('2026-05-28'),
        }),
      );

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        s.id,
        // No participant was resolved, so naming one would be a false
        // attribution — `connectionId` is null on this arm by design.
        expect.objectContaining({ reason: 'threw', connectionId: null }),
      );
      const patch = shipments.update.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(patch.status).toBe('delivered');
      expect(patch.carrier).toBe('inpost');
      expect(patch.trackingNumber).toBeUndefined();
      expect(result.failed).toBe(0);
    });

    it('does not overwrite a previously-set tracking number', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: 'EXISTING' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(
        snapshot({ status: 'dispatched', trackingNumber: 'WOULD_OVERWRITE' }),
      );

      await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });
  });

  describe('waybill-relay failure accounting (#2073)', () => {
    // The counter exists because a relay that fails on EVERY tick used to
    // produce one `logger.error` per tick and nothing durable. Each member of
    // the closed reason union is exercised through the REAL relay path rather
    // than by hand-constructing a failure record — a hand-built fixture can
    // describe a state the service never produces (`docs/lessons.md`, "A guard
    // ordered behind a broader one is dead").

    function dispatchedAwaitingWaybill() {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));
      return s;
    }

    function failingFor(count: number) {
      return {
        count,
        firstFailedAt: new Date('2026-10-04T10:00:00.000Z'),
        lastFailedAt: new Date('2026-10-05T09:30:00.000Z'),
        reason: 'rejected' as const,
        connectionId: PS1,
      };
    }

    it('should give the relay up, keep the claim and save the number when a failure reaches the bound (#3506)', async () => {
      // One participant that never accepts used to re-send every other
      // participant the dispatch on each tick, forever (seen live on e2e).
      relay.relay.mockResolvedValue({
        targets: [
          { connectionId: SOURCE, outcome: 'applied' },
          { connectionId: PS1, outcome: 'rejected', detail: 'WooCommerce network error' },
        ],
      });
      const s = makeShipment({
        status: 'dispatched',
        trackingNumber: null,
        waybillRelayFailure: failingFor(WAYBILL_RELAY_MAX_FAILURES - 1),
      });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(shipments.giveUpWaybillRelay).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ reason: 'rejected', connectionId: PS1 }),
      );
      expect(shipments.releaseWaybillRelay).not.toHaveBeenCalled();
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW456' }),
      );
      expect(result.failed).toBe(0);
    });

    it('should repeat an owed notice whose number is stored already (#4661)', async () => {
      relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'applied' }));
      const owed = makeShipment({ status: 'dispatched', trackingNumber: 'KNOWN', waybillRelayFailure: failingFor(1) });
      const healthy = makeShipment({ id: 'ol_shipment_ok', status: 'dispatched', trackingNumber: 'OTHER' });
      shipments.findMany.mockResolvedValue({ items: [owed, healthy], total: 2 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(relay.relay).toHaveBeenCalledTimes(1);
      expect(relay.relay).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ trackingNumber: 'KNOWN' }) }),
      );
      expect(shipments.clearWaybillRelayFailures).toHaveBeenCalledWith(owed.id);
      expect(result.propagated).toBe(1);
    });

    it('should keep releasing the claim while the failures are under the bound', async () => {
      relay.relay.mockResolvedValue(relayResult({ connectionId: PS1, outcome: 'rejected' }));
      const s = makeShipment({
        status: 'dispatched',
        trackingNumber: null,
        waybillRelayFailure: failingFor(WAYBILL_RELAY_MAX_FAILURES - 2),
      });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW456' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledTimes(1);
      expect(shipments.giveUpWaybillRelay).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('records the FIRST failing participant when several are unreachable', async () => {
      // The log keeps every target; the column carries one name so an operator
      // sees which channel to look at. Nothing reads it to decide anything.
      relay.relay.mockResolvedValue({
        targets: [
          { connectionId: SOURCE, outcome: 'rejected', detail: 'Allegro 422' },
          { connectionId: PS1, outcome: 'rejected', detail: 'PS 500' },
        ],
      });
      const s = dispatchedAwaitingWaybill();

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ reason: 'rejected', connectionId: SOURCE }),
      );
    });

    it('never persists the adapter detail, only the closed reason code', async () => {
      // The detail can carry a host, a port or a credential fragment; it is
      // already in the log, and this column reaches a browser.
      relay.relay.mockResolvedValue(
        relayResult({
          connectionId: SOURCE,
          outcome: 'rejected',
          detail: 'connect ECONNREFUSED 10.0.0.7:5432 password=hunter2',
        }),
      );
      dispatchedAwaitingWaybill();

      await service.sync(CARRIER, { limit: 50 });

      const call = shipments.releaseWaybillRelay.mock.calls[0];
      const failure = call[1];
      expect(failure.reason).toBe('rejected');
      // Nothing that crossed into persistence carries the adapter's message.
      expect(JSON.stringify(failure)).not.toContain('hunter2');
      expect(JSON.stringify(failure)).not.toContain('10.0.0.7');
    });

    it('clears the failure history when the relay reaches every participant', async () => {
      // Without this the escalation is an alarm that never goes off.
      relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'applied' }));
      const s = dispatchedAwaitingWaybill();

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.clearWaybillRelayFailures).toHaveBeenCalledWith(s.id);
      expect(shipments.releaseWaybillRelay).not.toHaveBeenCalled();
    });

    it('does NOT clear the history when the relay failed', async () => {
      relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'rejected' }));
      dispatchedAwaitingWaybill();

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.clearWaybillRelayFailures).not.toHaveBeenCalled();
    });

    it('treats a failed CLEAR as non-fatal — the relay already succeeded durably', async () => {
      // Best-effort by design: the relay has landed, so failing the job because
      // its bookkeeping failed would let the recording of a success destroy the
      // success. A stale count escalates one recovered shipment, which the next
      // successful relay clears.
      relay.relay.mockResolvedValue(relayResult({ connectionId: SOURCE, outcome: 'applied' }));
      shipments.clearWaybillRelayFailures.mockRejectedValue(new Error('db blip'));
      const s = dispatchedAwaitingWaybill();

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(result.failed).toBe(0);
      expect(result.propagated).toBe(1);
      // The tracking number still lands — the whole point of not throwing.
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW456' }),
      );
    });

    it('records nothing when the claim was already held by a concurrent trigger', async () => {
      // A skipped relay is not a failed one: this caller never attempted it.
      shipments.claimWaybillRelay.mockResolvedValue(false);
      dispatchedAwaitingWaybill();

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.releaseWaybillRelay).not.toHaveBeenCalled();
      expect(shipments.clearWaybillRelayFailures).not.toHaveBeenCalled();
    });
  });

  describe('carrier-of-record backfill (#769)', () => {
    it('backfills carrier when shipment.carrier is null and snapshot carries one', async () => {
      const s = makeShipment({ status: 'dispatched', carrier: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', carrier: 'inpost' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ carrier: 'inpost' }),
      );
    });

    it('does not overwrite a previously-set carrier (once-written-never-overwritten)', async () => {
      const s = makeShipment({ status: 'dispatched', carrier: 'inpost' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', carrier: 'dpd' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('writes carrier even when the waybill relay fails (carrier is independent of the relay)', async () => {
      relay.relay.mockResolvedValue(
        relayResult({ connectionId: SOURCE, outcome: 'rejected', detail: 'source down' }),
      );
      const s = makeShipment({ status: 'dispatched', trackingNumber: null, carrier: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'WAYBILL', carrier: 'inpost' }));
      await service.sync(CARRIER, { limit: 50 });
      // The number is withheld so the next poll retries the relay, but the
      // carrier backfill is independent and still lands.
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ carrier: 'inpost' }),
      );
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.not.objectContaining({ trackingNumber: expect.any(String) }),
      );
    });

    it('writes both carrier and trackingNumber together on the happy path', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null, carrier: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'WAYBILL', carrier: 'inpost' }));
      await service.sync(CARRIER, { limit: 50 });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'WAYBILL', carrier: 'inpost' }),
      );
    });
  });

  describe('syncOneByProviderShipmentId (#768 webhook-triggered refresh)', () => {
    it('resolves the shipment by provider id and applies the re-read patch', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: null });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      getTracking.mockResolvedValue(
        snapshot({ status: 'delivered', deliveredAt: new Date('2026-05-28') }),
      );

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(getTracking).toHaveBeenCalledWith({ providerShipmentId: 'prov-abc' });
      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ status: 'delivered' }),
      );
    });

    it('is a no-op when no shipment resolves for the provider id', async () => {
      shipments.findByProviderShipmentId.mockResolvedValue(null);

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-missing');

      expect(getTracking).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });

    it('skips (cross-connection guard) when the resolved shipment belongs to another connection', async () => {
      const s = makeShipment({ connectionId: 'conn-other' });
      shipments.findByProviderShipmentId.mockResolvedValue(s);

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(getTracking).not.toHaveBeenCalled();
      expect(shipments.update).not.toHaveBeenCalled();
    });
  });

  describe('carrier-reported pickup takes the parcel off the handover desk (#831)', () => {
    it.each(['dispatched', 'in-transit', 'delivered'] as const)(
      'should record the handover when the carrier reports the parcel %s',
      async (status) => {
        const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
        const at = new Date('2026-12-15T09:12:00Z');
        shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
        getTracking.mockResolvedValue(snapshot({ status, dispatchedAt: at }));

        await service.sync(CARRIER, { limit: 50 });

        expect(courierHandovers.recordCarrierPickup).toHaveBeenCalledWith(s, at);
      },
    );

    it('should not record a handover while the carrier only knows the label', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'generated' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(courierHandovers.recordCarrierPickup).not.toHaveBeenCalled();
    });

    it('should not record a handover from a status the carrier did not scan', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', scanned: false }));

      await service.sync(CARRIER, { limit: 50 });

      expect(courierHandovers.recordCarrierPickup).not.toHaveBeenCalled();
    });

    it('should record it on the webhook path too', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(courierHandovers.recordCarrierPickup).toHaveBeenCalledWith(s, expect.any(Date));
    });

    it('should keep syncing when the handover cannot be recorded', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      courierHandovers.recordCarrierPickup.mockRejectedValue(new Error('db down'));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(result.failed).toBe(0);
      expect(dispatchNotification.notifyDispatched).toHaveBeenCalled();
    });
  });

  describe('carrier-reported pickup (#4465)', () => {
    const notified = {
      shipmentId: 'ol_shipment_1',
      outcome: 'notified' as const,
      source: 'ok' as const,
      destinations: [],
    };

    it.each(['dispatched', 'in-transit'] as const)(
      'should notify the handover when the poll sees a generated shipment reported %s',
      async (status) => {
        const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
        shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
        getTracking.mockResolvedValue(snapshot({ status }));
        dispatchNotification.notifyDispatched.mockResolvedValue(notified);

        const result = await service.sync(CARRIER, { limit: 50 });

        expect(dispatchNotification.notifyDispatched).toHaveBeenCalledWith({
          shipmentId: s.id,
          moment: 'on-handover',
        });
        expect(result.propagated).toBe(1);
        // The transition itself stays with the notification service.
        expect(shipments.update).not.toHaveBeenCalled();
      },
    );

    it('should persist a same-tick tracking backfill before notifying, so the notice carries it', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: null });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched', trackingNumber: 'NEW789' }));
      dispatchNotification.notifyDispatched.mockResolvedValue(notified);

      await service.sync(CARRIER, { limit: 50 });

      expect(shipments.update).toHaveBeenCalledWith(
        s.id,
        expect.objectContaining({ trackingNumber: 'NEW789' }),
      );
      expect(shipments.update.mock.invocationCallOrder[0]).toBeLessThan(
        dispatchNotification.notifyDispatched.mock.invocationCallOrder[0],
      );
    });

    it('should not notify a shipment that is already past generated', async () => {
      const s = makeShipment({ status: 'dispatched', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(dispatchNotification.notifyDispatched).not.toHaveBeenCalled();
    });

    it('should not notify while the carrier has not picked the parcel up', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'generated' }));

      await service.sync(CARRIER, { limit: 50 });

      expect(dispatchNotification.notifyDispatched).not.toHaveBeenCalled();
    });

    it('should not fail the sync when the notice throws', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      dispatchNotification.notifyDispatched.mockRejectedValue(new Error('relay down'));

      const result = await service.sync(CARRIER, { limit: 50 });

      expect(result).toMatchObject({ scanned: 1, failed: 0, propagated: 0 });
      expect(projection.recompute).not.toHaveBeenCalled();
    });

    it('should notify the handover on the webhook path too', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      dispatchNotification.notifyDispatched.mockResolvedValue(notified);

      await service.syncOneByProviderShipmentId(CARRIER, 'prov-abc');

      expect(dispatchNotification.notifyDispatched).toHaveBeenCalledWith({
        shipmentId: s.id,
        moment: 'on-handover',
      });
    });

    it('should not notify a shipment created before the carrier had the pickup notice', async () => {
      // An in-flight parcel from before the deploy: its buyer must not get a
      // fresh "shipped" notice on the first poll.
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'in-transit' }));
      cursors.getCursor.mockResolvedValue(new Date(s.createdAt.getTime() + 60_000).toISOString());

      await service.sync(CARRIER, { limit: 50 });

      expect(cursors.getCursor).toHaveBeenCalledWith(
        s.connectionId,
        CARRIER_HANDOVER_NOTICE_SINCE_CURSOR_KEY,
      );
      expect(dispatchNotification.notifyDispatched).not.toHaveBeenCalled();
    });

    it('should notify a shipment created after the cutoff', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findMany.mockResolvedValue({ items: [s], total: 1 });
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      cursors.getCursor.mockResolvedValue(new Date(s.createdAt.getTime() - 60_000).toISOString());
      dispatchNotification.notifyDispatched.mockResolvedValue(notified);

      await service.sync(CARRIER, { limit: 50 });

      expect(dispatchNotification.notifyDispatched).toHaveBeenCalledWith({
        shipmentId: s.id,
        moment: 'on-handover',
      });
    });

    it('should not throw from the webhook path when the notice fails', async () => {
      const s = makeShipment({ status: 'generated', trackingNumber: '6800000001' });
      shipments.findByProviderShipmentId.mockResolvedValue(s);
      getTracking.mockResolvedValue(snapshot({ status: 'dispatched' }));
      dispatchNotification.notifyDispatched.mockRejectedValue(new Error('relay down'));

      await expect(service.syncOneByProviderShipmentId(CARRIER, 'prov-abc')).resolves.toBeUndefined();
    });
  });
});
