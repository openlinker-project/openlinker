/**
 * Courier Pickup Service unit tests (#831).
 *
 * An in-memory repository keeps the status-guarded transition contract, so
 * the refused/failed split and the poll ladder are exercised end to end.
 */
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { SyncJobQueuePort } from '@openlinker/core/sync';

import { CourierPickupService } from './courier-pickup.service';
import { CourierPickup } from '../../domain/entities/courier-pickup.entity';
import { Shipment } from '../../domain/entities/shipment.entity';
import {
  InvalidPickupBatchException,
  PickupCancellationNotSupportedException,
  PickupRetryNotSafeException,
  PickupSchedulingNotSupportedException,
} from '../../domain/exceptions/courier-pickup.exceptions';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import type {
  CourierPickupPatch,
  CourierPickupRepositoryPort,
  CreateCourierPickupInput,
} from '../../domain/ports/courier-pickup-repository.port';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import type { ShippingMethod } from '../../domain/types/shipping-method.types';
import type { CourierPickupStatus, PickupBookingSnapshot } from '../../domain/types/courier-pickup.types';

const CONN = 'conn-allegro';
const WINDOW = { date: '2026-12-15', from: '10:00', to: '14:00' };

function makeShipment(id: string, carrier: string | null = 'dpd', method: ShippingMethod = 'kurier'): Shipment {
  return new Shipment(
    id, `order-${id}`, CONN, method, 'generated', `wb-${id}`, null, null, null, null, null, null, null, null,
    new Date(), new Date(), null, carrier, null, null, null, 'outbound', null, null, null,
    { relayedAt: null, failureCount: 0, lastFailureAt: null },
  );
}

class InMemoryPickups implements CourierPickupRepositoryPort {
  readonly rows = new Map<string, CourierPickup>();
  create(input: CreateCourierPickupInput): Promise<CourierPickup> {
    const pickup = new CourierPickup(
      input.id, input.connectionId, input.carrier, 'draft', input.shipmentIds, input.window,
      null, null, null, null, null, input.createdByUserId, input.createdAt, input.createdAt, input.readyDate,
    );
    this.rows.set(input.id, pickup);
    return Promise.resolve(pickup);
  }
  findById(id: string): Promise<CourierPickup | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  releaseLeftBehind(): Promise<number> {
    return Promise.resolve(0);
  }
  listByConnection(): Promise<CourierPickup[]> {
    return Promise.resolve([...this.rows.values()]);
  }
  transition(id: string, from: readonly CourierPickupStatus[], patch: CourierPickupPatch): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || !from.includes(row.status)) return Promise.resolve(false);
    this.rows.set(
      id,
      new CourierPickup(
        row.id, row.connectionId, row.carrier, patch.status, row.shipmentIds,
        patch.window !== undefined ? patch.window : row.window,
        patch.providerCommandId !== undefined ? patch.providerCommandId : row.providerCommandId,
        patch.providerPickupId !== undefined ? patch.providerPickupId : row.providerPickupId,
        patch.carrierPickupReference !== undefined ? patch.carrierPickupReference : row.carrierPickupReference,
        patch.providerCode !== undefined ? patch.providerCode : row.providerCode,
        patch.errorMessage !== undefined ? patch.errorMessage : row.errorMessage,
        row.createdByUserId, row.createdAt, new Date(), row.readyDate,
        patch.rejectedShipmentIds !== undefined ? patch.rejectedShipmentIds : row.rejectedShipmentIds,
      ),
    );
    return Promise.resolve(true);
  }
}

const confirmed: PickupBookingSnapshot = {
  status: 'confirmed',
  ref: { commandId: 'cmd-1', pickupId: 'pk-1' },
  carrierPickupReference: 'DPD-777',
  window: WINDOW,
  refusalReason: null,
};

describe('CourierPickupService', () => {
  let pickups: InMemoryPickups;
  let shipments: Map<string, Shipment>;
  let adapter: Record<string, jest.Mock>;
  let jobQueue: { enqueue: jest.Mock };
  let service: CourierPickupService;

  function build(methods: Record<string, jest.Mock>): void {
    adapter = methods;
    service = new CourierPickupService(
      pickups,
      { findById: jest.fn((id: string) => Promise.resolve(shipments.get(id) ?? null)) } as unknown as ShipmentRepositoryPort,
      { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter as unknown as ShippingProviderManagerPort) } as unknown as IIntegrationsService,
      jobQueue as unknown as SyncJobQueuePort,
    );
  }

  beforeEach(() => {
    pickups = new InMemoryPickups();
    jobQueue = { enqueue: jest.fn().mockResolvedValue('job') };
    shipments = new Map([['s1', makeShipment('s1')], ['s2', makeShipment('s2')]]);
    build({
      bookPickup: jest.fn().mockResolvedValue(confirmed),
      getPickupStatus: jest.fn().mockResolvedValue(confirmed),
      listPickupWindows: jest.fn().mockResolvedValue([WINDOW]),
    });
  });

  const book = (window: typeof WINDOW | null = WINDOW): Promise<CourierPickup> =>
    service.book({ connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: null, window, actorUserId: null });

  it('should book with the pickup id as the carrier reference and keep what the carrier confirmed', async () => {
    const pickup = await book();

    expect(adapter.bookPickup).toHaveBeenCalledWith(
      expect.objectContaining({ providerShipmentIds: ['wb-s1', 'wb-s2'], window: WINDOW, reference: pickup.id }),
    );
    expect(pickup.status).toBe('confirmed');
    expect(pickup.carrierPickupReference).toBe('DPD-777');
    expect(pickup.carrier).toBe('dpd');
    expect(jobQueue.enqueue).not.toHaveBeenCalled();
  });

  it('should follow a pending answer with the first rung of the status ladder', async () => {
    adapter.bookPickup.mockResolvedValue({ ...confirmed, status: 'requested', carrierPickupReference: null });

    const pickup = await book();

    expect(pickup.status).toBe('requested');
    expect(jobQueue.enqueue).toHaveBeenCalledWith({
      type: 'shipping.courierPickup.statusPoll',
      connectionId: CONN,
      payload: { schemaVersion: 1, courierPickupId: pickup.id, attempt: 1 },
      options: { dedupeKey: `shipping:courierPickup:${pickup.id}:poll:1`, delayMs: 60_000 },
    });
  });

  it('should record a carrier no as refused, with its message', async () => {
    adapter.bookPickup.mockRejectedValue(
      new ShippingProviderRejectionException('allegro', 'PICKUP_DATE_UNAVAILABLE', 'Termin niedostępny'),
    );

    const pickup = await book();

    expect(pickup.status).toBe('refused');
    expect(pickup.errorMessage).toBe('Termin niedostępny');
  });

  it('should remember which parcels the carrier named in its refusal', async () => {
    adapter.bookPickup.mockRejectedValue(
      new ShippingProviderRejectionException('dhl', 'pickup.sender-address-mismatch', 'other address', {
        rejectedProviderShipmentIds: ['wb-s2'],
      }),
    );

    const pickup = await book();

    expect(pickup.status).toBe('refused');
    expect(pickup.rejectedShipmentIds).toEqual(['s2']);
  });

  it('should keep a partly booked courier and release, marked, the parcels the carrier left out', async () => {
    adapter.bookPickup.mockResolvedValue({
      ...confirmed,
      bookedProviderShipmentIds: ['wb-s1'],
      refusalReason: 'the second order was refused',
      rejectionCode: 'dhl.fault.111',
    });

    const pickup = await book();

    expect(pickup.status).toBe('confirmed');
    expect(pickup.rejectedShipmentIds).toEqual(['s2']);
    expect(pickup.providerCode).toBe('dhl.fault.111');
  });

  it('should record an unanswered call as failed, never as a refusal', async () => {
    adapter.bookPickup.mockRejectedValue(new ShippingProviderRejectionException('allegro', 'api.http-503', 'down'));

    expect((await book()).status).toBe('failed');
  });

  it('should mark failed and rethrow when the credentials are the problem', async () => {
    adapter.bookPickup.mockRejectedValue(new ShippingProviderRejectionException('allegro', 'api.http-401', 'auth'));

    await expect(book()).rejects.toBeInstanceOf(ShippingProviderRejectionException);
    expect([...pickups.rows.values()][0]?.status).toBe('failed');
  });

  it('should refuse a booking with neither a window nor a day on a carrier that proposes windows', async () => {
    await expect(book(null)).rejects.toBeInstanceOf(InvalidPickupBatchException);
    expect(pickups.rows.size).toBe(0);
  });

  it('should refuse a day-only booking on a carrier for which no window means no pickup', async () => {
    await expect(
      service.book({ connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: '2026-12-16', window: null, actorUserId: null }),
    ).rejects.toBeInstanceOf(InvalidPickupBatchException);
    expect(adapter.bookPickup).not.toHaveBeenCalled();
  });

  it('should offer the day alone only when the carrier gave no window and takes a day-only booking', async () => {
    adapter.listPickupWindows.mockResolvedValue([]);
    expect(await service.listWindows({ connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: '2026-12-16' })).toEqual({
      windows: [],
      dayOnly: false,
    });

    adapter.acceptsDayOnlyPickup = jest.fn().mockReturnValue(true);
    expect(await service.listWindows({ connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: '2026-12-16' })).toEqual({
      windows: [],
      dayOnly: true,
    });
    expect(adapter.acceptsDayOnlyPickup).toHaveBeenCalledWith('dpd');
  });

  it('should book the day alone on a carrier that proposes windows but gave none for it', async () => {
    adapter.acceptsDayOnlyPickup = jest.fn().mockReturnValue(true);
    const booked = await service.book({
      connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: '2026-12-16', window: null, actorUserId: null,
    });

    expect(booked.status).toBe('confirmed');
    expect(adapter.bookPickup).toHaveBeenCalledWith(expect.objectContaining({ window: null, readyDate: '2026-12-16' }));
  });

  it('should ask for the same day when a day-only booking is sent again', async () => {
    adapter.acceptsDayOnlyPickup = jest.fn().mockReturnValue(true);
    adapter.bookingIsIdempotent = jest.fn().mockReturnValue(true);
    adapter.bookPickup.mockRejectedValueOnce(new ShippingProviderRejectionException('allegro', 'api.http-503', 'down'));
    const failed = await service.book({
      connectionId: CONN, shipmentIds: ['s1', 's2'], readyDate: '2026-12-16', window: null, actorUserId: null,
    });

    await service.retry(failed.id);

    expect(adapter.bookPickup).toHaveBeenLastCalledWith(expect.objectContaining({ window: null, readyDate: '2026-12-16' }));
  });

  it('should book without a window on a carrier that picks the time itself', async () => {
    build({ bookPickup: jest.fn().mockResolvedValue({ ...confirmed, window: null }), getPickupStatus: jest.fn() });

    expect((await book(null)).status).toBe('confirmed');
  });

  it('should refuse parcels of two carriers in one visit', async () => {
    shipments.set('s2', makeShipment('s2', 'inpost'));

    await expect(book()).rejects.toBeInstanceOf(InvalidPickupBatchException);
  });

  it('should refuse a courier for parcels the seller drops off at a locker, and say which methods those are', async () => {
    build({ ...adapter, dropOffShippingMethods: jest.fn().mockReturnValue(['paczkomat']) });
    shipments.set('s2', makeShipment('s2', 'dpd', 'paczkomat'));

    await expect(book()).rejects.toThrow(/drops these parcels off/);
    await expect(
      service.listWindows({ connectionId: CONN, shipmentIds: ['s2'], readyDate: null }),
    ).rejects.toBeInstanceOf(InvalidPickupBatchException);
    expect((await service.describeCapabilities(CONN)).dropOffMethods).toEqual(['paczkomat']);
    expect(adapter.bookPickup).not.toHaveBeenCalled();
  });

  it('should refuse on a carrier integration that cannot book', async () => {
    build({});

    await expect(book()).rejects.toBeInstanceOf(PickupSchedulingNotSupportedException);
  });

  it('should send a failed booking again under the same reference where the carrier dedupes it', async () => {
    adapter.bookingIsIdempotent = jest.fn().mockReturnValue(true);
    adapter.bookPickup.mockRejectedValueOnce(new ShippingProviderRejectionException('allegro', 'api.http-503', 'down'));
    const failed = await book();
    expect((await service.describeCapabilities(CONN)).canRetryBooking).toBe(true);

    const retried = await service.retry(failed.id);

    expect(retried.status).toBe('confirmed');
    expect(adapter.bookPickup).toHaveBeenLastCalledWith(expect.objectContaining({ reference: failed.id }));
  });

  it('should refuse to resend a failed booking where the carrier does not dedupe it, so no second courier comes', async () => {
    adapter.bookPickup.mockRejectedValueOnce(new ShippingProviderRejectionException('dpd', 'api.http-503', 'down'));
    const failed = await book();
    expect((await service.describeCapabilities(CONN)).canRetryBooking).toBe(false);

    await expect(service.retry(failed.id)).rejects.toBeInstanceOf(PickupRetryNotSafeException);

    expect(adapter.bookPickup).toHaveBeenCalledTimes(1);
    expect((await pickups.findById(failed.id))?.status).toBe('failed');
  });

  describe('a draft cut off around the carrier call', () => {
    function seedDraft(updatedAgoMs: number): string {
      const at = new Date(Date.now() - updatedAgoMs);
      pickups.rows.set(
        'pk-draft',
        new CourierPickup(
          'pk-draft', CONN, 'dpd', 'draft', ['s1', 's2'], WINDOW,
          null, null, null, null, null, null, at, at, null,
        ),
      );
      return 'pk-draft';
    }

    it('should resend a stuck draft where the carrier dedupes the reference', async () => {
      adapter.bookingIsIdempotent = jest.fn().mockReturnValue(true);

      const retried = await service.retry(seedDraft(10 * 60 * 1000));

      expect(retried.status).toBe('confirmed');
      expect(adapter.bookPickup).toHaveBeenCalledWith(expect.objectContaining({ reference: 'pk-draft' }));
    });

    it('should refuse to resend a stuck draft where the carrier does not dedupe it', async () => {
      await expect(service.retry(seedDraft(10 * 60 * 1000))).rejects.toBeInstanceOf(PickupRetryNotSafeException);
      expect(adapter.bookPickup).not.toHaveBeenCalled();
    });

    it('should leave a draft still in flight alone', async () => {
      adapter.bookingIsIdempotent = jest.fn().mockReturnValue(true);

      expect((await service.retry(seedDraft(10 * 1000))).status).toBe('draft');
      expect(adapter.bookPickup).not.toHaveBeenCalled();
    });
  });

  it('should pass only the contact fields the carrier takes', async () => {
    build({ ...adapter, pickupContactFields: jest.fn().mockReturnValue({ phone: true, note: false }) });
    expect(await service.describeCapabilities(CONN)).toMatchObject({ acceptsPhone: true, acceptsNote: false });

    await service.book({
      connectionId: CONN, shipmentIds: ['s1'], readyDate: null, window: WINDOW, actorUserId: null,
      contactPhone: ' 600 100 200 ', note: 'ring twice',
    });

    expect(adapter.bookPickup).toHaveBeenCalledWith(
      expect.objectContaining({ contact: { phone: '600 100 200', note: null } }),
    );
  });

  it('should send no contact to a carrier that takes neither field', async () => {
    await service.book({
      connectionId: CONN, shipmentIds: ['s1'], readyDate: null, window: WINDOW, actorUserId: null,
      contactPhone: '600100200', note: 'ring twice',
    });

    expect((adapter.bookPickup.mock.calls as unknown[][])[0][0]).not.toHaveProperty('contact');
  });

  it('should abandon a failed booking locally and refuse cancelling where the carrier cannot', async () => {
    adapter.bookPickup.mockRejectedValueOnce(new ShippingProviderRejectionException('allegro', 'api.http-503', 'down'));
    const failed = await book();
    expect((await service.cancel(failed.id)).status).toBe('cancelled');

    const booked = await service.book({ connectionId: CONN, shipmentIds: ['s1'], readyDate: null, window: WINDOW, actorUserId: null });
    await expect(service.cancel(booked.id)).rejects.toBeInstanceOf(PickupCancellationNotSupportedException);
  });

  it('should call off only a waiting booking where the carrier cannot cancel a confirmed one', async () => {
    const cancelPickup = jest.fn().mockResolvedValue(undefined);
    build({ ...adapter, cancelPickup, cancelsConfirmedPickup: jest.fn().mockReturnValue(false) });
    expect(await service.describeCapabilities(CONN)).toMatchObject({ canCancel: true, canCancelConfirmed: false });

    const confirmedPickup = await book();
    expect(confirmedPickup.status).toBe('confirmed');
    await expect(service.cancel(confirmedPickup.id)).rejects.toBeInstanceOf(PickupCancellationNotSupportedException);
    expect(cancelPickup).not.toHaveBeenCalled();
  });

  it('should say where the courier comes when the adapter knows, and nothing when it does not', async () => {
    expect((await service.describeCapabilities(CONN)).pickupAddress).toBeNull();

    const address = { name: 'Sklep Kowalski', street: 'Polna 5/2', postalCode: '00-001', city: 'Warszawa', countryCode: 'PL' };
    build({ ...adapter, pickupAddress: jest.fn().mockReturnValue(address) });
    expect((await service.describeCapabilities(CONN)).pickupAddress).toEqual(address);
  });

  it('should say whether a protocol comes, asking the adapter for the carrier when it can tell', async () => {
    expect((await service.describeCapabilities(CONN, 'dpd')).issuesProtocol).toBe(false);

    adapter.generateProtocol = jest.fn();
    expect((await service.describeCapabilities(CONN, 'dpd')).issuesProtocol).toBe(true);

    adapter.issuesProtocolFor = jest.fn().mockReturnValue(false);
    expect((await service.describeCapabilities(CONN, 'inpost')).issuesProtocol).toBe(false);
    expect(adapter.issuesProtocolFor).toHaveBeenCalledWith('inpost');
  });

  it('should record a missed courier on a confirmed booking without calling the carrier', async () => {
    const pickup = await book();
    adapter.cancelPickup = jest.fn();

    const missed = await service.markMissed(pickup.id);

    expect(missed.status).toBe('missed');
    expect(adapter.cancelPickup).not.toHaveBeenCalled();
  });

  it('should record a booking the carrier never answered as missed, so it frees its parcels', async () => {
    adapter.bookPickup.mockResolvedValue({ ...confirmed, status: 'requested' });
    const pickup = await book();

    expect((await service.markMissed(pickup.id)).status).toBe('missed');
  });

  it('should leave a failed booking as it is when it is reported missed', async () => {
    adapter.bookPickup.mockRejectedValueOnce(new ShippingProviderRejectionException('dpd', 'api.http-503', 'down'));
    const pickup = await book();

    expect((await service.markMissed(pickup.id)).status).toBe('failed');
  });

  it('should schedule the next rung while still pending and stop past the last one', async () => {
    const pending = { ...confirmed, status: 'requested' as const };
    adapter.bookPickup.mockResolvedValue(pending);
    adapter.getPickupStatus.mockResolvedValue(pending);
    const pickup = await book();
    jobQueue.enqueue.mockClear();

    await service.pollStatus(pickup.id, 1);
    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { schemaVersion: 1, courierPickupId: pickup.id, attempt: 2 } }),
    );

    jobQueue.enqueue.mockClear();
    await service.pollStatus(pickup.id, 5);
    expect(jobQueue.enqueue).not.toHaveBeenCalled();
  });
});
