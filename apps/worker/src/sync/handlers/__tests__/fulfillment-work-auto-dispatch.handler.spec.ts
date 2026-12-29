/**
 * Fulfillment Work Auto-Dispatch Handler tests (#3340, closing #2729)
 *
 * The pure derivation (weight, recipient, delivery intent) has its own spec
 * in `libs/core/src/shipping/domain/auto-dispatch.spec.ts`. What is asserted
 * here is the handler's OWN job: the config gate, the "buy at most once"
 * guard, the assembly of a `ShipmentDispatchInput` from a work + an order,
 * and the ADR-007 outcome split across every named refusal.
 *
 * @module apps/worker/src/sync/handlers/__tests__
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SyncJobEntity as SyncJob } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import { FulfillmentWorkNotFoundError } from '@openlinker/core/fulfillment';
import {
  AUTO_DISPATCH_OUTCOME_REASONS,
  LabelPurchaseUnsettledException,
  OrderNotDispatchableHeldException,
  OrderNotDispatchablePaymentStatusException,
  ShippingProviderRejectionException,
  UndispatchableResolutionException,
} from '@openlinker/core/shipping';

import { FulfillmentWorkAutoDispatchHandler } from '../fulfillment-work-auto-dispatch.handler';

describe('FulfillmentWorkAutoDispatchHandler', () => {
  let handler: FulfillmentWorkAutoDispatchHandler;
  let integrations: { getAdapter: jest.Mock; getCapabilityAdapter: jest.Mock };
  let worklist: { get: jest.Mock };
  let shipmentQuery: { findByFulfillmentWorkIds: jest.Mock };
  let shipmentDispatch: { dispatch: jest.Mock };
  let orderRecords: { getOrderRecord: jest.Mock };
  let products: { getVariantsByIds: jest.Mock };
  let routing: { resolve: jest.Mock };
  let dispatchRouter: { routeDispatch: jest.Mock };

  const readyRecord = (overrides: Record<string, unknown> = {}) => ({
    internalOrderId: 'ol_order_1',
    recordStatus: 'ready',
    sourceConnectionId: 'src-conn-1',
    sourceDeliveryMethodId: 'method-1',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    orderSnapshot: {
      id: 'ol_order_1',
      customerEmail: 'buyer@example.com',
      shipping: { methodId: 'method-1', methodName: 'DPD Courier' },
      shippingAddress: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        address1: 'ul. Testowa 1',
        city: 'Warszawa',
        postalCode: '00-001',
        country: 'PL',
        phone: '+48123456789',
      },
      billingAddress: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        address1: 'ul. Testowa 1',
        city: 'Warszawa',
        postalCode: '00-001',
        country: 'PL',
      },
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      ...overrides,
    },
  });

  const workView = (overrides: Record<string, unknown> = {}) => ({
    id: 'w1',
    orderId: 'ol_order_1',
    assignedConnectionId: 'conn-1',
    lines: [{ id: 'l1', orderLineId: 'oli-1', productVariantId: 'v1', totalQuantity: 2, cancelledQuantity: 0 }],
    ...overrides,
  });

  const job = (payload: Record<string, unknown>): SyncJob =>
    ({
      id: 'job-1',
      jobType: 'fulfillment.work.autoDispatch' as unknown as SyncJob['jobType'],
      connectionId: 'conn-1',
      payload,
      idempotencyKey: 'k',
      status: 'queued',
      attempts: 0,
      maxAttempts: 10,
      nextRunAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as unknown as SyncJob;

  const validPayload = { workId: 'w1', orderId: 'ol_order_1' };

  beforeEach(() => {
    integrations = {
      getAdapter: jest.fn().mockResolvedValue({
        connection: { config: { autoDispatch: { enabled: true } } },
        metadata: {},
      }),
      getCapabilityAdapter: jest.fn(),
    };
    routing = {
      resolve: jest.fn().mockResolvedValue({
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        source: 'default',
        processorAvailable: true,
        parcelProfile: null,
      }),
    };
    worklist = { get: jest.fn().mockResolvedValue(workView()) };
    shipmentQuery = { findByFulfillmentWorkIds: jest.fn().mockResolvedValue(new Map()) };
    shipmentDispatch = {
      dispatch: jest.fn().mockResolvedValue({ kind: 'dispatched', shipment: { id: 'ol_shipment_1' } }),
    };
    orderRecords = { getOrderRecord: jest.fn().mockResolvedValue(readyRecord()) };
    products = { getVariantsByIds: jest.fn().mockResolvedValue([{ id: 'v1', weightGrams: 200 }]) };

    dispatchRouter = {
      routeDispatch: jest
        .fn()
        .mockResolvedValue({ status: 'via-shipment', shipmentId: 'ol_shipment_1' }),
    };

    handler = new FulfillmentWorkAutoDispatchHandler(
      integrations as never,
      worklist as never,
      shipmentQuery as never,
      shipmentDispatch as never,
      orderRecords as never,
      products as never,
      routing as never,
      dispatchRouter as never
    );
  });

  describe('telling the channel once the label exists (#4659)', () => {
    const onClose = (): void => {
      integrations.getAdapter.mockResolvedValue({
        connection: { config: { autoDispatch: { enabled: true, trigger: 'on-parcel-closed' } } },
        metadata: {},
      });
      worklist.get.mockResolvedValue(workView({ parcelClosedAt: new Date() }));
    };

    it('should route the closed work after the purchase, not before', async () => {
      onClose();
      const order: string[] = [];
      shipmentDispatch.dispatch.mockImplementation(() => {
        order.push('buy');
        return Promise.resolve({ kind: 'dispatched', shipment: { id: 'ol_shipment_1' } });
      });
      dispatchRouter.routeDispatch.mockImplementation(() => {
        order.push('tell');
        return Promise.resolve({ status: 'via-shipment', shipmentId: 'ol_shipment_1' });
      });

      expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
      expect(order).toEqual(['buy', 'tell']);
      expect(dispatchRouter.routeDispatch).toHaveBeenCalledWith('w1');
    });

    it('should route it when a retry finds the label already bought', async () => {
      onClose();
      shipmentQuery.findByFulfillmentWorkIds.mockResolvedValue(
        new Map([['w1', [{ id: 's1', providerShipmentId: 'p1' }]]])
      );

      expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
      expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
      expect(dispatchRouter.routeDispatch).toHaveBeenCalledWith('w1');
    });

    it('should tell nobody when the label is refused', async () => {
      onClose();
      products.getVariantsByIds.mockResolvedValue([{ id: 'v1', weightGrams: null }]);

      expect(await handler.execute(job(validPayload))).toMatchObject({
        outcome: 'business_failure',
      });
      expect(dispatchRouter.routeDispatch).not.toHaveBeenCalled();
    });

    it('should tell nobody when the box was reopened meanwhile', async () => {
      onClose();
      worklist.get.mockResolvedValue(workView({ parcelClosedAt: null }));

      await handler.execute(job(validPayload));
      expect(dispatchRouter.routeDispatch).not.toHaveBeenCalled();
    });

    it('should tell nobody with the on-accept trigger, where the close does it', async () => {
      worklist.get.mockResolvedValue(workView({ parcelClosedAt: new Date() }));

      await handler.execute(job(validPayload));
      expect(dispatchRouter.routeDispatch).not.toHaveBeenCalled();
    });

    it('should still succeed when the relay throws', async () => {
      onClose();
      dispatchRouter.routeDispatch.mockRejectedValue(new Error('redis down'));

      expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
    });
  });

  it('should report a malformed payload as terminal without calling anything', async () => {
    expect(await handler.execute(job({ workId: '', orderId: 'o' }))).toEqual({
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_payload_invalid',
    });
    expect(integrations.getAdapter).not.toHaveBeenCalled();
  });

  it('should refuse (not-enabled) when the connection has not opted in', async () => {
    integrations.getAdapter.mockResolvedValue({ connection: { config: {} }, metadata: {} });

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_not_enabled' });
    expect(worklist.get).not.toHaveBeenCalled();
    expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
  });

  it('should treat already-has-label as a no-op success, never a failure', async () => {
    shipmentQuery.findByFulfillmentWorkIds.mockResolvedValue(
      new Map([['w1', [{ providerShipmentId: 'ext-1' }]]])
    );

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
    expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
  });

  it('should NOT treat a failed (label-less) prior shipment as already-has-label', async () => {
    shipmentQuery.findByFulfillmentWorkIds.mockResolvedValue(
      new Map([['w1', [{ providerShipmentId: null }]]])
    );

    await handler.execute(job(validPayload));

    expect(shipmentDispatch.dispatch).toHaveBeenCalled();
  });

  it('should refuse (no-weight) when a variant carries no weight and no fallback is configured', async () => {
    products.getVariantsByIds.mockResolvedValue([{ id: 'v1', weightGrams: null }]);

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_weight' });
    expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
  });

  it('should fall back to the configured defaultWeightGrams', async () => {
    integrations.getAdapter.mockResolvedValue({
      connection: { config: { autoDispatch: { enabled: true, defaultWeightGrams: 150 } } },
      metadata: {},
    });
    products.getVariantsByIds.mockResolvedValue([{ id: 'v1', weightGrams: null }]);

    await handler.execute(job(validPayload));

    expect(shipmentDispatch.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ parcel: { weightGrams: 300 } })
    );
  });

  it('should carry the operator-chosen parcelTemplate on the parcel', async () => {
    integrations.getAdapter.mockResolvedValue({
      connection: { config: { autoDispatch: { enabled: true, parcelTemplate: 'small' } } },
      metadata: {},
    });

    await handler.execute(job(validPayload));

    expect(shipmentDispatch.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ parcel: { weightGrams: 400, template: 'small' } })
    );
  });

  it('should refuse (no-address) when the order carries no deliverable recipient', async () => {
    orderRecords.getOrderRecord.mockResolvedValue(
      readyRecord({ shippingAddress: undefined, billingAddress: undefined })
    );

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_address' });
    expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
  });

  it('should build the dispatch input from the work and the order', async () => {
    await handler.execute(job(validPayload));

    expect(shipmentDispatch.dispatch).toHaveBeenCalledWith({
      sourceConnectionId: 'src-conn-1',
      sourceDeliveryMethodId: 'method-1',
      deliveryIntent: 'address',
      paczkomatId: undefined,
      orderId: 'ol_order_1',
      // The #2402 work-to-shipment link, stamped at the source rather than
      // repaired afterwards — this handler knows which work it is buying for.
      fulfillmentWorkId: 'w1',
      recipient: {
        firstName: 'Anna',
        lastName: 'Kowalska',
        email: 'buyer@example.com',
        phone: '+48123456789',
        address: {
          street: 'ul. Testowa 1',
          buildingNumber: 'ul. Testowa 1',
          city: 'Warszawa',
          postCode: '00-001',
          countryCode: 'PL',
        },
      },
      parcel: { weightGrams: 400 },
      unattended: true,
    });
  });

  it('should treat a work not found as RETRYABLE', async () => {
    worklist.get.mockRejectedValue(new FulfillmentWorkNotFoundError('w1'));

    await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  it('should treat an order record not found as RETRYABLE', async () => {
    orderRecords.getOrderRecord.mockResolvedValue(null);

    await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  it('should treat an unreadable order snapshot as RETRYABLE', async () => {
    orderRecords.getOrderRecord.mockResolvedValue({
      internalOrderId: 'ol_order_1',
      recordStatus: 'awaiting_mapping',
      orderSnapshot: {},
    });

    await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  it('should report a held/unpaid order as a TERMINAL business_failure (work-not-eligible)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new OrderNotDispatchablePaymentStatusException('ol_order_1', 'awaiting')
    );

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_work_not_eligible' });
  });

  it('should report a held order as a TERMINAL business_failure (work-not-eligible)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new OrderNotDispatchableHeldException('ol_order_1', 'hold-1', 'fraud_review')
    );

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_work_not_eligible' });
  });

  it('should report an unresolvable delivery shape as a TERMINAL business_failure (no-delivery-method)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new UndispatchableResolutionException('no supported method')
    );

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'business_failure', outcomeReason: 'auto_dispatch_no_delivery_method' });
  });

  it('should report a carrier refusal as a TERMINAL business_failure (#3987)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new ShippingProviderRejectionException(
        'inpost',
        'trucker_ID_is_not_set_for_organization',
        'refused'
      )
    );

    expect(await handler.execute(job(validPayload))).toEqual({
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_carrier_refused',
    });
  });

  it('should report an adapter preflight failure as a TERMINAL business_failure (#3987)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new ShippingProviderRejectionException(
        'inpost',
        'preflight.missing-dimensions-or-weight',
        'missing'
      )
    );

    expect(await handler.execute(job(validPayload))).toEqual({
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_preflight_failed',
    });
  });

  it.each(['api.http-503', 'api.http-429'])(
    'should keep a transient carrier rejection (%s) RETRYABLE',
    async (code) => {
      shipmentDispatch.dispatch.mockRejectedValue(
        new ShippingProviderRejectionException('inpost', code, 'upstream down')
      );

      await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(
        SyncJobExecutionError
      );
    }
  );

  it.each([null, 'shipx.something', 'api.http-unknown', 'api.http-408', 'api.http-401'])(
    'should end a rejection with code %s as TERMINAL (core does not class it transient)',
    async (code) => {
      shipmentDispatch.dispatch.mockRejectedValue(
        new ShippingProviderRejectionException('inpost', code as string, 'refused')
      );

      expect(await handler.execute(job(validPayload))).toEqual({
        outcome: 'business_failure',
        outcomeReason: 'auto_dispatch_carrier_refused',
      });
    }
  );

  it('should treat a 4xx carrier rejection as terminal (#3987)', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(
      new ShippingProviderRejectionException('inpost', 'api.http-422', 'bad parcel')
    );

    expect(await handler.execute(job(validPayload))).toEqual({
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_carrier_refused',
    });
  });

  describe('a purchase with an unknown outcome', () => {
    const terminal = {
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_outcome_unknown',
    };
    const ambiguous = (): Error =>
      Object.assign(new Error('socket hang up'), { writeOutcomeUnknown: true });
    const routeTo = (carrier: Record<string, unknown>): void => {
      routing.resolve.mockResolvedValue({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'carrier-1',
        source: 'rule',
        processorAvailable: true,
        parcelProfile: null,
      });
      integrations.getCapabilityAdapter.mockResolvedValue(carrier);
    };

    it('should end as its own reason when the carrier has no reference lookup', async () => {
      routeTo({});
      shipmentDispatch.dispatch.mockRejectedValue(ambiguous());

      expect(await handler.execute(job(validPayload))).toEqual(terminal);
    });

    it('should retry when the carrier can be asked for the label', async () => {
      routeTo({ findShipmentByReference: jest.fn() });
      shipmentDispatch.dispatch.mockRejectedValue(ambiguous());

      const error: unknown = await handler.execute(job(validPayload)).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(SyncJobExecutionError);
      // With the ambiguous write as its cause the carrier's classifier would kill the job.
      expect((error as SyncJobExecutionError).cause).toBeUndefined();
    });

    it('should end when the carrier was asked and did not confirm a label', async () => {
      routeTo({ findShipmentByReference: jest.fn() });
      shipmentDispatch.dispatch.mockRejectedValue(
        new LabelPurchaseUnsettledException('ol_order_1', 's1', false)
      );

      expect(await handler.execute(job(validPayload))).toEqual(terminal);
    });

    it('should ask again when the lookup failed, and stop on the last attempt', async () => {
      routeTo({ findShipmentByReference: jest.fn() });
      shipmentDispatch.dispatch.mockRejectedValue(
        new LabelPurchaseUnsettledException('ol_order_1', 's1', true, new Error('503'))
      );

      await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(
        SyncJobExecutionError
      );
      expect(await handler.execute({ ...job(validPayload), attempts: 9 } as SyncJob)).toEqual(
        terminal
      );
    });
  });

  it('should treat any other adapter/infra failure as RETRYABLE', async () => {
    shipmentDispatch.dispatch.mockRejectedValue(new Error('network blip'));

    await expect(handler.execute(job(validPayload))).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  it('should return ok on an omp_fulfilled result with no label bought', async () => {
    shipmentDispatch.dispatch.mockResolvedValue({ kind: 'omp_fulfilled' });

    expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
  });

  it('should skip the variant lookup entirely for a work with no lines', async () => {
    worklist.get.mockResolvedValue(workView({ lines: [] }));

    // Reported under the no-weight code: a work with no lines has no weight to
    // total, so it takes the same `resolveParcel` refusal, and the code says
    // where the handler actually went rather than inventing a seventh branch.
    expect(await handler.execute(job(validPayload))).toEqual({
      outcome: 'business_failure',
      outcomeReason: 'auto_dispatch_no_weight',
    });
    expect(products.getVariantsByIds).not.toHaveBeenCalled();
  });

  describe('routing rule parcel profile (#3651)', () => {
    const ruleResolution = (parcelProfile: Record<string, unknown> | null) => ({
      processorKind: 'source_brokered',
      processorConnectionId: 'allegro-1',
      source: 'rule',
      processorAvailable: true,
      parcelProfile,
    });
    const profile = (overrides: Record<string, unknown> = {}) => ({
      parcelTemplate: null,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      defaultWeightGrams: null,
      ...overrides,
    });
    const dimensionAdapter = (requiresDimensions: boolean) => ({
      getSupportedMethods: () => ['paczkomat', 'kurier'],
      getParcelRequirements: () => ({ requiresDimensions }),
    });

    it('should prefer the rule template over the connection-wide one', async () => {
      integrations.getAdapter.mockResolvedValue({
        connection: { config: { autoDispatch: { enabled: true, parcelTemplate: 'small' } } },
        metadata: {},
      });
      routing.resolve.mockResolvedValue(ruleResolution(profile({ parcelTemplate: 'large' })));
      integrations.getCapabilityAdapter.mockResolvedValue({ getSupportedMethods: () => ['kurier'] });

      await handler.execute(job(validPayload));

      expect(shipmentDispatch.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ parcel: { weightGrams: 400, template: 'large' } })
      );
    });

    it('should pass the rule box as dimensions', async () => {
      routing.resolve.mockResolvedValue(
        ruleResolution(profile({ lengthMm: 300, widthMm: 200, heightMm: 100 }))
      );
      integrations.getCapabilityAdapter.mockResolvedValue(dimensionAdapter(true));

      await handler.execute(job(validPayload));

      expect(shipmentDispatch.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          parcel: { weightGrams: 400, dimensions: { length: 300, width: 200, height: 100 } },
        })
      );
    });

    it('should refuse (no-dimensions) before dispatch when the carrier requires a box and the rule has none', async () => {
      routing.resolve.mockResolvedValue(ruleResolution(null));
      integrations.getCapabilityAdapter.mockResolvedValue(dimensionAdapter(true));

      expect(await handler.execute(job(validPayload))).toEqual({
        outcome: 'business_failure',
        outcomeReason: 'auto_dispatch_no_dimensions',
      });
      expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
    });

    it('should refuse (no-template) before dispatch when the carrier requires a size and none is set', async () => {
      routing.resolve.mockResolvedValue(ruleResolution(null));
      integrations.getCapabilityAdapter.mockResolvedValue({
        getSupportedMethods: () => ['paczkomat', 'kurier'],
        getParcelRequirements: () => ({ requiresDimensions: false, requiresTemplate: true }),
      });

      expect(await handler.execute(job(validPayload))).toEqual({
        outcome: 'business_failure',
        outcomeReason: 'auto_dispatch_no_template',
      });
      expect(shipmentDispatch.dispatch).not.toHaveBeenCalled();
    });

    it('should not refuse when the carrier declares no dimension requirement', async () => {
      routing.resolve.mockResolvedValue(ruleResolution(null));
      integrations.getCapabilityAdapter.mockResolvedValue(dimensionAdapter(false));

      expect(await handler.execute(job(validPayload))).toEqual({ outcome: 'ok' });
    });

    it('should not resolve a carrier adapter for an OMP-fulfilled default', async () => {
      await handler.execute(job(validPayload));

      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });
  });

  describe('the refusal strings an operator reads back (#2729)', () => {
    it('should write exactly the outcomeReason strings the refusal read classifies', () => {
      // `GET connections/:id/auto-dispatch/refusals` maps these strings to a
      // reason code through `AUTO_DISPATCH_OUTCOME_REASONS`. A string the
      // handler writes that the table does not know would surface as `unknown`,
      // and a table entry the handler never writes is a promise nothing keeps.
      const source = readFileSync(
        join(__dirname, '..', 'fulfillment-work-auto-dispatch.handler.ts'),
        'utf8'
      );
      const written = new Set(
        Array.from(source.matchAll(/'(auto_dispatch_[a-z_]+)'/g), (m) => m[1])
      );

      expect([...written].sort()).toEqual(Object.keys(AUTO_DISPATCH_OUTCOME_REASONS).sort());
    });
  });
});
