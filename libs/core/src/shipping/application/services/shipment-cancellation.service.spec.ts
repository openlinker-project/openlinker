/**
 * Shipment Cancellation Service unit tests (#846).
 *
 * Mocks `ShipmentRepositoryPort` + `IIntegrationsService` (→ a fake
 * `ShippingProviderManager` adapter that may or may not implement
 * `ShipmentCanceller`). Covers: generated→cancelled happy path, draft with no
 * provider shipment (no provider call), idempotent re-cancel, not-found,
 * non-cancellable state, provider-lacks-canceller, and provider error rethrow.
 */

import type { IIntegrationsService } from '@openlinker/core/integrations';

import { ShipmentCancellationService } from './shipment-cancellation.service';
import { Shipment } from '../../domain/entities/shipment.entity';
import { ShipmentCancellationNotSupportedException } from '../../domain/exceptions/shipment-cancellation-not-supported.exception';
import { ShipmentNotCancellableException } from '../../domain/exceptions/shipment-not-cancellable.exception';
import { ShipmentNotFoundException } from '../../domain/exceptions/shipment-not-found.exception';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import type { ShipmentCanceller } from '../../domain/ports/capabilities/shipment-canceller.capability';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import type { ShipmentStatus } from '../../domain/types/shipment-status.types';

const CONNECTION = 'conn-inpost';

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    overrides.connectionId ?? CONNECTION,
    overrides.shippingMethod ?? 'paczkomat',
    overrides.status ?? 'generated',
    // Honour an explicit `null` (the draft-with-no-provider case) — `??` would
    // wrongly fall through to the default.
    overrides.providerShipmentId !== undefined ? overrides.providerShipmentId : 'shipx-1',
    overrides.paczkomatId ?? 'POZ08A',
    overrides.trackingNumber ?? null,
    overrides.labelPdfRef ?? 'shipx:label:1',
    null,
    null,
    overrides.cancelledAt ?? null,
    null,
    null,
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

describe('ShipmentCancellationService', () => {
  let repository: jest.Mocked<ShipmentRepositoryPort>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let cancellerAdapter: jest.Mocked<ShippingProviderManagerPort & ShipmentCanceller>;
  let service: ShipmentCancellationService;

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
    cancellerAdapter = {
      generateLabel: jest.fn(),
      getTracking: jest.fn(),
      getSupportedMethods: jest.fn(),
      cancelShipment: jest.fn().mockResolvedValue(undefined),
    };
    integrations = {
      getAdapter: jest.fn(),
      getCapabilityAdapter: jest.fn().mockResolvedValue(cancellerAdapter),
      resolveAdapterMetadata: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    };
    service = new ShipmentCancellationService(repository, integrations, {
      recompute: jest.fn(),
      announceShippedWithoutTracking: jest.fn(),
    });
  });

  it('should void the provider shipment and persist cancelled for a generated shipment', async () => {
    const shipment = makeShipment({ status: 'generated', providerShipmentId: 'shipx-1' });
    repository.findById.mockResolvedValue(shipment);
    const cancelled = makeShipment({ status: 'cancelled', cancelledAt: new Date() });
    repository.update.mockResolvedValue(cancelled);

    const result = await service.cancel('ol_shipment_1');

    expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(
      CONNECTION,
      'ShippingProviderManager',
    );
    expect(cancellerAdapter.cancelShipment).toHaveBeenCalledWith({ providerShipmentId: 'shipx-1' });
    expect(repository.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'cancelled', cancelledAt: expect.any(Date) }),
    );
    expect(result.shipment).toBe(cancelled);
    expect(result.cancelledAfterDispatch).toBe(false);
  });

  it('should skip the provider call for a draft with no provider shipment', async () => {
    repository.findById.mockResolvedValue(
      makeShipment({ status: 'draft', providerShipmentId: null }),
    );
    repository.update.mockResolvedValue(makeShipment({ status: 'cancelled' }));

    await service.cancel('ol_shipment_1');

    expect(cancellerAdapter.cancelShipment).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'cancelled' }),
    );
  });

  it('should return the shipment unchanged when already cancelled (idempotent)', async () => {
    const cancelled = makeShipment({ status: 'cancelled' });
    repository.findById.mockResolvedValue(cancelled);

    const result = await service.cancel('ol_shipment_1');

    expect(result.shipment).toBe(cancelled);
    // A replay cancelled nothing, so it has nothing outstanding to report.
    expect(result.cancelledAfterDispatch).toBe(false);
    expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('should throw ShipmentNotFoundException when the shipment does not exist', async () => {
    repository.findById.mockResolvedValue(null);

    await expect(service.cancel('missing')).rejects.toBeInstanceOf(ShipmentNotFoundException);
  });

  // `dispatched` is NOT in this list any more (#3365) - see the test below it.
  // `in-transit` still is, and the distinction is the parcel: at `dispatched`
  // the label is bought and the carrier has not moved anything, while
  // `in-transit` is the carrier reporting that it has.
  it.each<ShipmentStatus>(['in-transit', 'delivered', 'failed'])(
    'should throw ShipmentNotCancellableException when status is %s',
    async (status) => {
      repository.findById.mockResolvedValue(makeShipment({ status }));

      await expect(service.cancel('ol_shipment_1')).rejects.toBeInstanceOf(
        ShipmentNotCancellableException,
      );
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    },
  );

  describe('cancelling after dispatch (#3365)', () => {
    // The window used to close here, within seconds of a label being bought,
    // because the automatic dispatch notification advances the row. An
    // operator who bought the wrong label could not void it at all.
    it('voids a dispatched shipment at the provider and persists cancelled', async () => {
      repository.findById.mockResolvedValue(
        makeShipment({ status: 'dispatched', providerShipmentId: 'shipx-9' }),
      );
      repository.update.mockResolvedValue(makeShipment({ status: 'cancelled' }));

      const result = await service.cancel('ol_shipment_1');

      expect(cancellerAdapter.cancelShipment).toHaveBeenCalledWith({
        providerShipmentId: 'shipx-9',
      });
      expect(repository.update).toHaveBeenCalledWith(
        'ol_shipment_1',
        expect.objectContaining({ status: 'cancelled' }),
      );
      expect(result.cancelledAfterDispatch).toBe(true);
    });

    // The point of the flag. OpenLinker has no event that withdraws
    // "dispatched" - `cancelled` means the buyer's ORDER was cancelled - so
    // sending one would put a false statement about somebody's order on a
    // marketplace. It reports instead.
    it('sends nothing to the marketplace, and reports that it did not', async () => {
      repository.findById.mockResolvedValue(
        makeShipment({ status: 'dispatched', providerShipmentId: 'shipx-9' }),
      );
      repository.update.mockResolvedValue(makeShipment({ status: 'cancelled' }));

      const result = await service.cancel('ol_shipment_1');

      // The service holds no relay seam at all, which is what makes this
      // structural rather than a promise: there is nothing here that could
      // send an order event even by accident.
      expect(result.cancelledAfterDispatch).toBe(true);
      expect(Object.keys(service)).not.toContain('relay');
    });

    // A provider that refuses a post-dispatch void is the documented case
    // (`ShipmentCanceller`: "often a no-op or a 4xx"). The row must stay as it
    // was so the operator can see the refusal and retry, not silently become
    // cancelled while the carrier still holds a live label.
    it('keeps the status and records the doubt when the provider refuses the void', async () => {
      repository.findById.mockResolvedValue(
        makeShipment({ status: 'dispatched', providerShipmentId: 'shipx-9' }),
      );
      cancellerAdapter.cancelShipment.mockRejectedValue(new Error('too late to cancel'));

      await expect(service.cancel('ol_shipment_1')).rejects.toThrow('too late to cancel');
      // Only the doubt is written; the status stays so the void is retryable.
      expect(repository.update).toHaveBeenCalledTimes(1);
      expect(repository.update).toHaveBeenCalledWith('ol_shipment_1', {
        voidInDoubtAt: expect.any(Date),
      });
    });
  });

  it('should throw ShipmentCancellationNotSupportedException when the adapter lacks ShipmentCanceller', async () => {
    repository.findById.mockResolvedValue(makeShipment({ status: 'generated' }));
    const nonCanceller: ShippingProviderManagerPort = {
      generateLabel: jest.fn(),
      getTracking: jest.fn(),
      getSupportedMethods: jest.fn(),
    };
    integrations.getCapabilityAdapter.mockResolvedValue(nonCanceller);

    await expect(service.cancel('ol_shipment_1')).rejects.toBeInstanceOf(
      ShipmentCancellationNotSupportedException,
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('should rethrow when the provider cancelShipment rejects', async () => {
    repository.findById.mockResolvedValue(makeShipment({ status: 'generated' }));
    const boom = new Error('provider cancel rejected');
    cancellerAdapter.cancelShipment.mockRejectedValue(boom);

    await expect(service.cancel('ol_shipment_1')).rejects.toBe(boom);
    expect(repository.update).not.toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'cancelled' }),
    );
  });

  it('should still rethrow the provider error when recording the doubt fails', async () => {
    repository.findById.mockResolvedValue(makeShipment({ status: 'generated' }));
    const boom = new Error('provider cancel rejected');
    cancellerAdapter.cancelShipment.mockRejectedValue(boom);
    repository.update.mockRejectedValue(new Error('db down'));

    await expect(service.cancel('ol_shipment_1')).rejects.toBe(boom);
  });

  it('should clear a recorded doubt when a later cancel succeeds', async () => {
    repository.findById.mockResolvedValue(
      makeShipment({ status: 'generated', providerShipmentId: 'shipx-1' }),
    );
    repository.update.mockResolvedValue(makeShipment({ status: 'cancelled' }));

    await service.cancel('ol_shipment_1');

    expect(repository.update).toHaveBeenCalledWith(
      'ol_shipment_1',
      expect.objectContaining({ status: 'cancelled', voidInDoubtAt: null }),
    );
  });

  describe('a clear carrier refusal is not a doubt (#4467)', () => {
    it('should not record a doubt when the carrier answered with a 4xx-class rejection', async () => {
      repository.findById.mockResolvedValue(
        makeShipment({ status: 'generated', providerShipmentId: 'shipx-9' }),
      );
      cancellerAdapter.cancelShipment.mockRejectedValue(
        new ShippingProviderRejectionException(
          'inpost',
          'shipx.shipment_status_incorrect',
          'shipment_status_incorrect',
        ),
      );

      await expect(service.cancel('ol_shipment_1')).rejects.toBeInstanceOf(
        ShippingProviderRejectionException,
      );
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should still record a doubt when the carrier answered with a 5xx', async () => {
      repository.findById.mockResolvedValue(
        makeShipment({ status: 'generated', providerShipmentId: 'shipx-9' }),
      );
      cancellerAdapter.cancelShipment.mockRejectedValue(
        new ShippingProviderRejectionException('allegro', 'api.http-503', 'unavailable'),
      );

      await expect(service.cancel('ol_shipment_1')).rejects.toThrow('unavailable');
      expect(repository.update).toHaveBeenCalledWith('ol_shipment_1', {
        voidInDoubtAt: expect.any(Date),
      });
    });
  });
});
