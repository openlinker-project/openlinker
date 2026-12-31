/**
 * Shipment Dispatch Service unit tests (#835).
 *
 * Mocks the three ports (ShipmentRepositoryPort + IFulfillmentRoutingService +
 * IIntegrationsService → a fake ShippingProviderManager adapter). Covers every
 * branch of the convergence seam: omp_fulfilled (default + configured),
 * ol_managed_carrier happy path, source_brokered identical path, idempotency,
 * generateLabel failure, and the exhaustiveness guard.
 */

import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import {
  FULFILLMENT_PROCESSOR_KIND,
  type FulfillmentProcessorKind,
  type FulfillmentRoutingResolution,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import { type IOrderRecordService, OrderRecord, type PaymentStatus } from '@openlinker/core/orders';
import type { SyncLockPort } from '@openlinker/core/sync';
import { ShipmentDispatchService, readProviderFieldErrors } from './shipment-dispatch.service';
import type { ShipmentDispatchInput } from '../types/shipment-dispatch.types';
import { Shipment } from '../../domain/entities/shipment.entity';
import type { ShipmentRepositoryPort } from '../../domain/ports/shipment-repository.port';
import type { ShippingProviderManagerPort } from '../../domain/ports/shipping-provider-manager.port';
import { UndispatchableResolutionException } from '../../domain/exceptions/undispatchable-resolution.exception';
import type { IOrderHoldService, OrderHold } from '@openlinker/core/orders';
import { OrderNotDispatchableHeldException } from '../../domain/exceptions/order-not-dispatchable-held.exception';
import { OrderNotDispatchablePaymentStatusException } from '../../domain/exceptions/order-not-dispatchable-payment-status.exception';
import { ShippingProviderRejectionException } from '../../domain/exceptions/shipping-provider-rejection.exception';
import { ShipmentDispatchContendedException } from '../../domain/exceptions/shipment-dispatch-contended.exception';
import { LabelPurchaseUnsettledException } from '../../domain/exceptions/label-purchase-unsettled.exception';
import { WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE } from '../../domain/types/write-outcome-unknown.types';
import { FulfillmentWorkDispatchConflictException } from '../../domain/exceptions/fulfillment-work-dispatch-conflict.exception';
import { AdditionalLabelRefusedException } from '../../domain/exceptions/additional-label-refused.exception';
import { ReplacementCancelFailedException } from '../../domain/exceptions/replacement-cancel-failed.exception';
import { Logger } from '@openlinker/shared/logging';

/**
 * Build an OrderRecord whose snapshot carries the given payment status (or none)
 * and, optionally, a marketplace-sourced COD collect amount (#1435).
 */
function makeOrderRecord(
  paymentStatus?: PaymentStatus,
  codToCollect?: { amount: string; currency: string },
): OrderRecord {
  const snapshot: Record<string, unknown> = {};
  if (paymentStatus !== undefined) snapshot.paymentStatus = paymentStatus;
  if (codToCollect !== undefined) snapshot.codToCollect = codToCollect;
  return new OrderRecord(
    'ol_order_1',
    'ol_customer_1',
    SOURCE,
    null,
    snapshot,
    [],
    'ready',
    new Date(),
    new Date(),
  );
}

const SOURCE = 'conn-allegro';
const INPOST = 'conn-inpost';
const PS = 'conn-prestashop';

function makeInput(overrides: Partial<ShipmentDispatchInput> = {}): ShipmentDispatchInput {
  return {
    sourceConnectionId: SOURCE,
    sourceDeliveryMethodId: 'allegro-courier',
    orderId: 'ol_order_1',
    deliveryIntent: 'address',
    recipient: {
      email: 'buyer@example.com',
      phone: '+48500600700',
      address: {
        street: 'Krakowska',
        buildingNumber: '12',
        city: 'Poznań',
        postCode: '60-001',
        countryCode: 'PL',
      },
    },
    parcel: { dimensions: { length: 200, width: 150, height: 100 }, weightGrams: 1200 },
    ...overrides,
  };
}

function makeShipment(overrides: Partial<Shipment> = {}): Shipment {
  return new Shipment(
    overrides.id ?? 'ol_shipment_1',
    overrides.orderId ?? 'ol_order_1',
    overrides.connectionId ?? INPOST,
    overrides.shippingMethod ?? 'kurier',
    overrides.status ?? 'draft',
    overrides.providerShipmentId ?? null,
    overrides.paczkomatId ?? null,
    overrides.trackingNumber ?? null,
    overrides.labelPdfRef ?? null,
    null,
    null,
    null,
    overrides.failedAt ?? null,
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
    null,
    null,
    null,
    null,
    // #4467 additional-label provenance - an ordinary label by default.
    overrides.labelReason ?? null,
    overrides.replacesShipmentId ?? null,
    overrides.supersededAt ?? null,
  );
}

function resolution(
  overrides: Partial<FulfillmentRoutingResolution> = {},
): FulfillmentRoutingResolution {
  return {
    processorKind: overrides.processorKind ?? FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
    processorConnectionId:
      overrides.processorConnectionId === undefined ? INPOST : overrides.processorConnectionId,
    source: overrides.source ?? 'rule',
    processorAvailable: overrides.processorAvailable ?? true,
    parcelProfile: null,
    providerServiceId: overrides.providerServiceId ?? null,
  };
}

/**
 * A `getAdapter` answer carrying just the `config` the dispatch path reads. Cast
 * because the real return type carries a full `Connection` plus adapter
 * metadata, and none of it is consulted here - the opt-in read touches
 * `connection.config` and nothing else.
 */
function connectionWithConfig(
  config: Record<string, unknown>
): Awaited<ReturnType<IIntegrationsService['getAdapter']>> {
  return { connection: { id: 'conn-1', config } } as unknown as Awaited<
    ReturnType<IIntegrationsService['getAdapter']>
  >;
}

/**
 * A `getAdapter` answer for a connection the caller picked for an additional
 * label (#4467): `ShippingProviderManager` supported and enabled unless told
 * otherwise. Cast for the same reason as `connectionWithConfig`.
 */
function carrierConnection(
  id: string,
  capabilities: { supported?: string[]; enabled?: string[] } = {},
): Awaited<ReturnType<IIntegrationsService['getAdapter']>> {
  const supported = capabilities.supported ?? ['ShippingProviderManager'];
  return {
    connection: { id, config: {}, enabledCapabilities: capabilities.enabled ?? supported },
    metadata: { supportedCapabilities: supported },
  } as unknown as Awaited<ReturnType<IIntegrationsService['getAdapter']>>;
}

/**
 * A sales channel that wants the tracking number when the label is bought
 * (#4465). The default mock deliberately does not, because `on-handover` is the
 * default every channel reads as.
 */
function optedInConnection(): Awaited<ReturnType<IIntegrationsService['getAdapter']>> {
  return connectionWithConfig({ shipping: { trackingNoticeMoment: 'on-label' } });
}

/** The order's participants as identifier mappings, by connection id. */
function participants(...connectionIds: string[]): never {
  return connectionIds.map((connectionId) => ({
    externalId: `ext-${connectionId}`,
    platformType: 'x',
    connectionId,
    entityType: 'Order',
  })) as never;
}

describe('ShipmentDispatchService', () => {
  let repository: jest.Mocked<ShipmentRepositoryPort>;
  let routing: jest.Mocked<IFulfillmentRoutingService>;
  let integrations: jest.Mocked<IIntegrationsService>;
  let adapter: jest.Mocked<ShippingProviderManagerPort>;
  let orders: jest.Mocked<IOrderRecordService>;
  let dispatchLock: jest.Mocked<SyncLockPort>;
  let orderHolds: jest.Mocked<IOrderHoldService>;
  let fulfillmentWorks: {
    resolveLinkForOrder: jest.Mock;
    listBlockingRejectionConnectionIds: jest.Mock;
    findWorkById: jest.Mock;
    summarizeWorkForOrders: jest.Mock;
    listBuyerNoteAcknowledgements: jest.Mock;
  };
  let jobQueue: { enqueue: jest.Mock; enqueueBulk: jest.Mock; enqueueDetailed: jest.Mock };
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let cancellation: { cancel: jest.Mock };
  let service: ShipmentDispatchService;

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
    routing = {
      getRules: jest.fn(),
      getRulesOf: jest.fn(),
      getCandidateProcessors: jest.fn(),
      getParcelLink: jest.fn(),
      replaceRules: jest.fn(),
      resolve: jest.fn(),
      resolveBatch: jest.fn(),
    };
    adapter = {
      generateLabel: jest.fn(),
      getTracking: jest.fn(),
      // Default InPost-like support set; overridden per-test for DPD.
      getSupportedMethods: jest.fn().mockReturnValue(['paczkomat', 'kurier']),
    };
    integrations = {
      // #4465: the label-time notice is opt-in per channel, so the DEFAULT
      // connection here carries no `config.shipping.trackingNoticeMoment`.
      getAdapter: jest.fn().mockResolvedValue(connectionWithConfig({})),
      getCapabilityAdapter: jest.fn().mockResolvedValue(adapter),
      resolveAdapterMetadata: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    };
    orders = {
      persistOrder: jest.fn(),
      markSentToChosenShop: jest.fn(),
      wasSentToChosenShop: jest.fn(),
      persistIncomingSnapshot: jest.fn(),
      updateSyncStatus: jest.fn(),
      getOrderRecord: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
      findByIds: jest.fn(),
      findInternalIdsByOrderNumber: jest.fn(),
      updateFulfillmentState: jest.fn(),
      markItemResolutionFailure: jest.fn(),
      getFailedSyncValueSummary: jest.fn(),
      markCancelled: jest.fn(),
      recordEarlyCancellationSignal: jest.fn(),
      markSalesDocumentBlock: jest.fn(),
      markFulfillmentBlock: jest.fn(),
      markDestinationRoutingBlock: jest.fn(),
      markFulfillmentRoutingSkip: jest.fn(),
      listOrderIdsByFulfillmentBlockReasons: jest.fn(),
      listOrderIdsHeldForVariant: jest.fn(),
      markPacked: jest.fn(),
      markBuyerNoteRead: jest.fn(),
      setGiftOrder: jest.fn(),
      clearPacked: jest.fn(),
      applyOrderEdit: jest.fn(),
      recordAmendment: jest.fn(),
      getActivityByConnection: jest.fn(),
      getEarliestOrderDateByConnection: jest.fn(),
      getSalesAndChannelAnalytics: jest.fn(),
      getHourlySalesTrend: jest.fn(),
      getOrderPipelineSummary: jest.fn(),
      getTopProducts: jest.fn(),
      findDispatchDeadlineCandidates: jest.fn(),
      countOrdersWithOmsAttention: jest.fn(),
      markOmsAttention: jest.fn(),
      getTopProductVariantSales: jest.fn(),
      discoverSalesDocumentMarkets: jest.fn(),
      getDeliveryCountryFacts: jest.fn(),
      getCurrencyMismatchOrders: jest.fn(),
      getCurrencyMismatchOrdersByConnection: jest.fn(),
      getProductMatchingErrorOrders: jest.fn(),
      notifyOrderReceived: jest.fn(),
      notifyIngestionTransitions: jest.fn().mockResolvedValue(undefined),
      notifyDocumentIssued: jest.fn(),
      notifyShippedIfPending: jest.fn(),
      freezeLineExpansion: jest.fn(),
      countOpenOrdersByBundleVersion: jest.fn(),
      countOrdersForSkusSince: jest.fn(),
      listObservedSourcePaymentMethods: jest.fn(),
      fillUnknownPaymentMethodForKey: jest.fn(),
      getDisplayStatuses: jest.fn(),
      setUnreadBuyerMessages: jest.fn(),
    };
    const fulfillmentProjection = { recompute: jest.fn(), announceShippedWithoutTracking: jest.fn() };
    // Unheld by default (#2339): as with the lock below, every pre-existing test
    // asserts the dispatch path itself, so the hold gate must not change their
    // behaviour.
    orderHolds = {
      getOpenHold: jest.fn().mockResolvedValue(null),
      place: jest.fn(),
      release: jest.fn(),
      listHolds: jest.fn(),
    } as unknown as jest.Mocked<IOrderHoldService>;
    // Uncontended by default (#1917): every pre-existing test asserts the
    // dispatch path itself, so the lock must not change their behaviour.
    dispatchLock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
      extend: jest.fn().mockResolvedValue(true),
    };
    // #2402: by default the order is unrouted, so no work links — every
    // pre-existing assertion in this file then holds byte for byte.
    fulfillmentWorks = {
      resolveLinkForOrder: jest.fn().mockResolvedValue({ kind: 'none' }),
      listBlockingRejectionConnectionIds: jest.fn().mockResolvedValue([]),
      findWorkById: jest.fn().mockResolvedValue(null),
      summarizeWorkForOrders: jest.fn().mockResolvedValue(new Map()),
      listBuyerNoteAcknowledgements: jest.fn().mockResolvedValue([]),
    };
    // #3365: every successful label buy enqueues the dispatch notification, so
    // the queue is present on every pre-existing test. Resolving by default
    // keeps them byte-identical; the enqueue is best-effort, so a rejection
    // would be swallowed rather than changing any assertion here.
    jobQueue = {
      enqueue: jest.fn().mockResolvedValue('job-1'),
      enqueueBulk: jest.fn().mockResolvedValue([]),
      enqueueDetailed: jest.fn(),
    };
    // One sales channel on the order, plus the carrier the gate must ignore.
    identifierMapping = {
      getExternalIds: jest.fn().mockResolvedValue(participants('conn-shop', INPOST)),
    } as unknown as jest.Mocked<IIdentifierMappingService>;
    cancellation = { cancel: jest.fn() };
    service = new ShipmentDispatchService(
      repository,
      routing,
      integrations,
      orders,
      fulfillmentProjection,
      dispatchLock,
      orderHolds,
      fulfillmentWorks,
      jobQueue,
      identifierMapping,
      cancellation,
      singleSalesSpaceScopeService(),
    );
  });

  /**
   * Arrange the `ol_managed_carrier` happy path so a permitted order dispatches.
   * Shared by both gate suites — the two gates differ in what they refuse, not
   * in what a permitted dispatch looks like.
   */
  function arrangeOlManagedCarrierHappyPath(): void {
    routing.resolve.mockResolvedValue(
      resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
    );
    repository.findActiveByOrderId.mockResolvedValue(null);
    repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
    adapter.generateLabel.mockResolvedValue({
      providerShipmentId: 'shipx-1',
      trackingNumber: null,
      labelPdfRef: 'shipx:label:shipx-1',
    });
    repository.update.mockResolvedValue(makeShipment({ status: 'generated', providerShipmentId: 'shipx-1' }));
  }

  // ADR-093: an automatic label reads the kind off the same record, so both reach one carrier.
  it('should route by the delivery kind of the order itself', async () => {
    arrangeOlManagedCarrierHappyPath();
    const record = makeOrderRecord();
    record.orderSnapshot.pickupPoint = { id: 'POZ01A' };
    orders.getOrderRecord.mockResolvedValue(record);

    await service.dispatch(makeInput());

    expect(routing.resolve).toHaveBeenCalledWith(expect.objectContaining({ deliveryKind: 'locker' }));
  });

  describe('the carrier service is stored on the shipment (#4337)', () => {
    it('should persist the service the carrier reports', async () => {
      arrangeOlManagedCarrierHappyPath();
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: null,
        labelPdfRef: 'shipx:label:shipx-1',
        serviceCode: 'inpost_locker_standard',
      });

      await service.dispatch(makeInput());

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ serviceCode: 'inpost_locker_standard' }),
      );
    });

    it('should leave serviceCode null when the carrier reports none', async () => {
      arrangeOlManagedCarrierHappyPath();

      await service.dispatch(makeInput());

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ serviceCode: null }),
      );
    });
  });

  describe('the carrier-of-record is stored at label time (#4496)', () => {
    it('should persist the carrier the label result reports without waiting for a poll', async () => {
      arrangeOlManagedCarrierHappyPath();
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'broker-1',
        trackingNumber: '1Z999',
        labelPdfRef: 'broker:label:1',
        carrier: 'ups',
      });

      await service.dispatch(makeInput());

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ status: 'generated', carrier: 'ups' }),
      );
    });

    it('should not write a carrier when the label result reports none', async () => {
      arrangeOlManagedCarrierHappyPath();

      await service.dispatch(makeInput());

      const generatedPatch = repository.update.mock.calls
        .map(([, patch]) => patch)
        .find((patch) => patch.status === 'generated');
      expect(generatedPatch).toBeDefined();
      expect(generatedPatch).not.toHaveProperty('carrier');
    });

    it('should never overwrite a carrier already on the row', async () => {
      arrangeOlManagedCarrierHappyPath();
      repository.create.mockResolvedValue(makeShipment({ status: 'draft', carrier: 'dpd' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'broker-1',
        trackingNumber: null,
        labelPdfRef: 'broker:label:1',
        carrier: 'ups',
      });

      await service.dispatch(makeInput());

      const generatedPatch = repository.update.mock.calls
        .map(([, patch]) => patch)
        .find((patch) => patch.status === 'generated');
      expect(generatedPatch).not.toHaveProperty('carrier');
    });
  });

  describe('the parcel is stored on the shipment (#4336)', () => {
    it.each([
      [{ template: 'medium' }],
      [{ dimensions: { length: 380, width: 190, height: 640 }, weightGrams: 2500 }],
    ])('should pass the parcel (%#) to create so it is persisted', async (parcel) => {
      arrangeOlManagedCarrierHappyPath();

      await service.dispatch(makeInput({ parcel }));

      expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ parcel }));
    });
  });

  describe('hold dispatch gate (#2339)', () => {
    const openHold = { id: 'hold-1', reason: 'fraud-review' } as unknown as OrderHold;

    it('should refuse dispatch terminally when the order carries an open hold', async () => {
      routing.resolve.mockResolvedValue(resolution());
      orderHolds.getOpenHold.mockResolvedValue(openHold);

      await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
        OrderNotDispatchableHeldException,
      );

      // No carrier work happens once the gate blocks — nothing was charged.
      expect(repository.findActiveByOrderId).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should name the hold and its reason so the refusal is actionable', async () => {
      routing.resolve.mockResolvedValue(resolution());
      orderHolds.getOpenHold.mockResolvedValue(openHold);

      await expect(service.dispatch(makeInput())).rejects.toMatchObject({
        holdId: 'hold-1',
        holdReason: 'fraud-review',
      });
    });

    it('should dispatch once the hold is released, with no manual step', async () => {
      arrangeOlManagedCarrierHappyPath();
      orderHolds.getOpenHold.mockResolvedValue(null);

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
      expect(adapter.generateLabel).toHaveBeenCalled();
    });

    it('should fail closed when the hold read throws', async () => {
      routing.resolve.mockResolvedValue(resolution());
      orderHolds.getOpenHold.mockRejectedValue(new Error('db down'));

      await expect(service.dispatch(makeInput())).rejects.toThrow('db down');
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });
  });

  // #3365. Before this, `notifyDispatched` had one caller - the "Mark
  // dispatched" button - so a marketplace learned a tracking number only if
  // somebody clicked, and a label bought by `fulfillment.work.autoDispatch`
  // told nobody at all. Both paths reach `dispatch()`, so the enqueue lives
  // here and covers both.
  describe('automatic dispatch notification (#3365)', () => {
    it('enqueues the notification once a label is bought, when the connection opted in', async () => {
      arrangeOlManagedCarrierHappyPath();
      integrations.getAdapter.mockResolvedValue(optedInConnection());

      await service.dispatch(makeInput());

      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'shipping.shipment.notifyDispatched',
          payload: expect.objectContaining({ schemaVersion: 1 }),
          // Per SHIPMENT, so the retry path - which reuses the same row after
          // a failed label - does not enqueue a second notification for one
          // parcel.
          options: expect.objectContaining({
            dedupeKey: expect.stringContaining('shipment:notifyDispatched:') as unknown as string,
          }),
        }),
      );
    });

    // The label is bought and the carrier has committed. A queue that is
    // momentarily unreachable must not turn that into a failed dispatch - the
    // operator's manual action is the remaining route, and the warn names it.
    it('still reports the dispatch when the enqueue fails', async () => {
      arrangeOlManagedCarrierHappyPath();
      integrations.getAdapter.mockResolvedValue(optedInConnection());
      jobQueue.enqueue.mockRejectedValue(new Error('redis down'));

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
    });

    // THE PATH THAT TOLD NOBODY (#3365 audit). A retry that finds the carrier
    // already minted a label ADOPTS it and used to `return` straight out,
    // short-circuiting past the only `enqueueDispatchNotification` in the file.
    // The parcel shipped, the marketplace was never told, and permanently:
    // `waybillRelayedAt` stayed null so the failure counter stayed 0 and the
    // "Tracking not sent" badge could never render, while
    // `ShipmentStatusSyncService`'s push gate opens only from
    // `dispatched`/`in-transit` and nothing else moves a row off `generated`.
    it('enqueues the notification for a label ADOPTED on the retry path', async () => {
      routing.resolve.mockResolvedValue(
        resolution({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      );
      // An existing row from a prior attempt, with no provider reference yet -
      // which is what sends `dispatch` down the reconciliation branch.
      const prior = makeShipment({ status: 'failed', providerShipmentId: null });
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(prior);
      const adopted = makeShipment({ status: 'generated', providerShipmentId: 'shipx-adopted' });
      repository.update.mockResolvedValue(adopted);
      (adapter as unknown as { findShipmentByReference: jest.Mock }).findShipmentByReference =
        jest.fn().mockResolvedValue({
          providerShipmentId: 'shipx-adopted',
          trackingNumber: 'TRACK-ADOPTED',
          labelPdfRef: 'shipx:label:shipx-adopted',
        });

      integrations.getAdapter.mockResolvedValue(optedInConnection());

      integrations.getAdapter.mockResolvedValue(optedInConnection());

      await service.dispatch(makeInput());

      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('enqueues nothing when the connection did not opt in', async () => {
      // The default state of every install. Buying a label and dispatching a
      // parcel are two acts, and telling the buyer "your order shipped" the
      // moment a label prints is a claim the operator has to choose to make.
      routing.resolve.mockResolvedValue(resolution());
      const generated = makeShipment({ status: 'generated' });
      repository.create.mockResolvedValue(makeShipment());
      repository.update.mockResolvedValue(generated);
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: 'TRACK-1',
        labelPdfRef: 'shipx:label:shipx-1',
      });

      await service.dispatch(makeInput());

      expect(jobQueue.enqueue).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('does not notify when the opt-in cannot be read, and does not fail the dispatch', async () => {
      // The label is bought by this point. A config read that fails must not
      // turn a completed dispatch into an error, and must not send a notice on
      // a guess either.
      routing.resolve.mockResolvedValue(resolution());
      const generated = makeShipment({ status: 'generated' });
      repository.create.mockResolvedValue(makeShipment());
      repository.update.mockResolvedValue(generated);
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: 'TRACK-1',
        labelPdfRef: 'shipx:label:shipx-1',
      });
      integrations.getAdapter.mockRejectedValue(new Error('connection vanished'));

      await expect(service.dispatch(makeInput())).resolves.toBeDefined();

      expect(jobQueue.enqueue).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('enqueues nothing when the only on-label connection is the carrier itself (#4465)', async () => {
      // The carrier is the relay's origin, never told, so its own config must
      // not open the gate.
      arrangeOlManagedCarrierHappyPath();
      identifierMapping.getExternalIds.mockResolvedValue(participants(INPOST));
      integrations.getAdapter.mockResolvedValue(optedInConnection());

      await service.dispatch(makeInput());

      expect(jobQueue.enqueue).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('enqueues when one channel of several chose on-label (#4465)', async () => {
      arrangeOlManagedCarrierHappyPath();
      identifierMapping.getExternalIds.mockResolvedValue(participants('conn-shop', 'conn-ps', INPOST));
      integrations.getAdapter.mockImplementation((connectionId: string) =>
        Promise.resolve(connectionId === 'conn-ps' ? optedInConnection() : connectionWithConfig({})),
      );

      await service.dispatch(makeInput());

      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('enqueues nothing and still reports the dispatch when the participants cannot be listed', async () => {
      arrangeOlManagedCarrierHappyPath();
      integrations.getAdapter.mockResolvedValue(optedInConnection());
      identifierMapping.getExternalIds.mockRejectedValue(new Error('db down'));

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
      expect(jobQueue.enqueue).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shipping.shipment.notifyDispatched' }),
      );
    });

    it('enqueues nothing when the label was never bought', async () => {
      routing.resolve.mockResolvedValue(resolution());
      orderHolds.getOpenHold.mockRejectedValue(new Error('db down'));

      await expect(service.dispatch(makeInput())).rejects.toThrow('db down');

      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('payment-status dispatch gate (#938)', () => {
    const arrangeHappyPath = arrangeOlManagedCarrierHappyPath;

    it.each(['awaiting', 'refunded'] as const)(
      'should reject dispatch with OrderNotDispatchablePaymentStatusException when payment status is %s',
      async (paymentStatus) => {
        routing.resolve.mockResolvedValue(resolution());
        orders.getOrderRecord.mockResolvedValue(makeOrderRecord(paymentStatus));

        await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
          OrderNotDispatchablePaymentStatusException,
        );

        // No shipment work happens once the gate blocks.
        expect(repository.findActiveByOrderId).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
        expect(adapter.generateLabel).not.toHaveBeenCalled();
      },
    );

    it.each(['paid', 'cod'] as const)(
      'should permit dispatch when payment status is %s',
      async (paymentStatus) => {
        arrangeHappyPath();
        orders.getOrderRecord.mockResolvedValue(makeOrderRecord(paymentStatus));

        const result = await service.dispatch(makeInput());

        expect(result.kind).toBe('dispatched');
        expect(adapter.generateLabel).toHaveBeenCalled();
      },
    );

    it('should permit dispatch when the order has no payment status (graceful degradation)', async () => {
      arrangeHappyPath();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord(undefined));

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
    });

    it('should permit dispatch when no order record is found', async () => {
      arrangeHappyPath();
      orders.getOrderRecord.mockResolvedValue(null);

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
    });

    it('should fail closed (propagate) when the order record read throws', async () => {
      routing.resolve.mockResolvedValue(resolution());
      orders.getOrderRecord.mockRejectedValue(new Error('db down'));

      await expect(service.dispatch(makeInput())).rejects.toThrow('db down');
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });
  });

  describe('omp_fulfilled (branch-1, no OL label)', () => {
    it('should return omp_fulfilled for the default (null connection)', async () => {
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled, processorConnectionId: null, source: 'default' }),
      );

      const result = await service.dispatch(makeInput());

      expect(result).toEqual({ kind: 'omp_fulfilled' });
      expect(repository.findActiveByOrderId).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('should return omp_fulfilled for a CONFIGURED omp_fulfilled rule (non-null connection)', async () => {
      // The Q3 catch: a configured omp_fulfilled rule pins a method to a
      // specific OMP and resolves with a non-null connection — but the OMP
      // still ships externally, so no OL label.
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled, processorConnectionId: PS, source: 'rule' }),
      );

      const result = await service.dispatch(makeInput());

      expect(result).toEqual({ kind: 'omp_fulfilled' });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('REGRESSION PIN — resolve() is the only routing mechanism; a work id does not steer it (AC-3)', async () => {
      // A PIN, not evidence: this path returns at `omp_fulfilled` before it ever
      // reads `fulfillmentWorkId`, so it passes identically with the field
      // deleted. It exists to fail if someone later makes routing consult a
      // work-carried value.
      //
      // #2402 AC-3 is worded as "`resolve()` still wins over a work's processor
      // hint". There IS no such hint: no field on `FulfillmentWork` proposes a
      // processor, so the AC is already held on `main` — `ShipmentDispatchService`
      // owns the `resolve()` call precisely so "there is no parallel routing
      // mechanism by construction". This pins that, rather than testing an
      // invented composer that would make the test unable to fail for the
      // reason it claims.
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OmpFulfilled, processorConnectionId: null, source: 'default' }),
      );

      const result = await service.dispatch(makeInput());

      // The work id changes nothing about routing: the resolved kind still
      // decides, and a 3PL still mints no shipment and no providerShipmentId.
      expect(routing.resolve).toHaveBeenCalled();
      expect(result).toEqual({ kind: 'omp_fulfilled' });
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('label-generating dispatch', () => {
    it('should create a draft shipment, generate the label, and persist generated for ol_managed_carrier', async () => {
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      const draft = makeShipment({ status: 'draft' });
      repository.create.mockResolvedValue(draft);
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: null,
        labelPdfRef: 'shipx:label:shipx-1',
      });
      const generated = makeShipment({ status: 'generated', providerShipmentId: 'shipx-1' });
      repository.update.mockResolvedValue(generated);

      const input = makeInput({ deliveryIntent: 'pickup_point', paczkomatId: 'POZ08A' });
      const result = await service.dispatch(input);

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(INPOST, 'ShippingProviderManager');
      expect(repository.create).toHaveBeenCalledWith({
        orderId: 'ol_order_1',
        connectionId: INPOST,
        // The parcel the label is bought with is stored with it (#4336); no work
        // link resolved here, so the column is left unset.
        parcel: input.parcel,
        fulfillmentWorkId: undefined,
        // pickup_point intent resolves to InPost's point method via getSupportedMethods (#979).
        shippingMethod: 'paczkomat',
        deliveryIntent: 'pickup_point',
        paczkomatId: 'POZ08A',
        // Persisted for audit (A2) — the source method this shipment routed from.
        sourceDeliveryMethodId: 'allegro-courier',
      });
      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({
          shipmentId: draft.id,
          connectionId: INPOST,
          orderId: 'ol_order_1',
          shippingMethod: 'paczkomat',
          paczkomatId: 'POZ08A',
          // The identity seam resolves the provider delivery-method id from the
          // source method (#833 ADR-012) and threads it to the adapter.
          deliveryMethodId: 'allegro-courier',
          recipient: input.recipient,
          parcel: input.parcel,
        }),
      );
      expect(repository.update).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          status: 'generated',
          providerShipmentId: 'shipx-1',
          trackingNumber: undefined,
          labelPdfRef: 'shipx:label:shipx-1',
        }),
      );
      expect(result).toEqual({ kind: 'dispatched', shipment: generated });
    });

    it('should pass the routed rule providerServiceId to generateLabel (#4497)', async () => {
      routing.resolve.mockResolvedValue(resolution({ providerServiceId: 'svc-dpd-classic' }));
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'fg-1',
        trackingNumber: null,
        labelPdfRef: 'fg-1',
      });
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ providerServiceId: 'svc-dpd-classic' }),
      );
    });

    it('should leave providerServiceId unset when the routed rule names no service (#4497)', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: null,
        labelPdfRef: 'shipx-1',
      });
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ providerServiceId: undefined }),
      );
    });

    /** Shared happy-path routing + repo mocks for the COD gate tests (#1435). */
    function primeCodDispatch(): void {
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'dpd-1',
        trackingNumber: 'dpd-1',
        labelPdfRef: 'dpd-1',
      });
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
    }

    it('should hand the order total to the adapter as the default declared value', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(
        Object.assign(makeOrderRecord('paid'), { totalAmount: 54.89, currency: 'PLN' }),
      );

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ orderValue: { amount: '54.89', currency: 'PLN' } }),
      );
    });

    it('should read the default declared value from the snapshot when the order is not ready yet', async () => {
      primeCodDispatch();
      const awaitingMapping = makeOrderRecord('paid');
      awaitingMapping.orderSnapshot.totals = { total: 647.95, currency: 'PLN' };
      orders.getOrderRecord.mockResolvedValue(awaitingMapping);

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ orderValue: { amount: '647.95', currency: 'PLN' } }),
      );
    });

    it('should hand no default declared value when the order carries no total', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('paid'));

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ orderValue: undefined }));
    });

    it('should apply the order-sourced COD amount for a cod order, ignoring the caller amount (#1435)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord('cod', { amount: '510.94', currency: 'PLN' }),
      );

      await service.dispatch(makeInput({ cod: { amount: '1.00', currency: 'PLN' } }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: { amount: '510.94', currency: 'PLN' } }),
      );
    });

    it('should persist the COD that was actually sent with the label (#4337)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord('cod', { amount: '510.94', currency: 'PLN' }),
      );

      await service.dispatch(makeInput({ cod: { amount: '1.00', currency: 'PLN' } }));

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cod: { amount: '510.94', currency: 'PLN' } }),
      );
    });

    it('should persist no COD for a prepaid order whose caller COD was stripped (#4337)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('paid'));

      await service.dispatch(makeInput({ cod: { amount: '39.99', currency: 'PLN' } }));

      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ cod: null }),
      );
    });

    it('should fall back to the caller COD amount for a cod order with no sourced amount (#1435)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('cod'));

      const cod = { amount: '39.99', currency: 'PLN' };
      await service.dispatch(makeInput({ cod }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ cod }));
    });

    it('should strip caller-supplied COD for an explicitly prepaid (paid) order (#1435)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('paid'));

      await service.dispatch(makeInput({ cod: { amount: '39.99', currency: 'PLN' } }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: undefined }),
      );
    });

    // Regression guard (#1435): non-marketplace sources (PrestaShop / WooCommerce)
    // don't report payment status, so an operator-typed COD (DPD, #966) must pass
    // through when the status is unknown — the gate is a `paid`-only block-list,
    // NOT an allow-list.
    it('should keep caller-supplied COD when there is no order record (#1435)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(null);

      const cod = { amount: '39.99', currency: 'PLN' };
      await service.dispatch(makeInput({ cod }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ cod }));
    });

    it('should keep caller-supplied COD when the order reports no payment status (DPD/PrestaShop) (#1435)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord(undefined));

      const cod = { amount: '39.99', currency: 'PLN' };
      await service.dispatch(makeInput({ cod }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ cod }));
    });

    // An order that says nothing about how it is paid (an unrecognised plugin
    // gateway, say) must never pre-fill a COD amount from the order record, even
    // if one were present on the snapshot: only an order REPORTED cash-on-delivery
    // may supply it (#3294). The operator's own figure stays authoritative.
    it('should not take a COD amount from the order when its payment status is unreported (#3294)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord(undefined, { amount: '510.94', currency: 'PLN' }),
      );

      const cod = { amount: '39.99', currency: 'PLN' };
      await service.dispatch(makeInput({ cod }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ cod }));
    });

    it('should send no COD at all when the order is unreported and the caller supplies none (#3294)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(
        makeOrderRecord(undefined, { amount: '510.94', currency: 'PLN' }),
      );

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ cod: undefined }),
      );
    });

    it('should forward cod as undefined when the caller omits it', async () => {
      primeCodDispatch();
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: null,
        labelPdfRef: 'shipx:label:shipx-1',
      });
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('cod'));

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(expect.objectContaining({ cod: undefined }));
    });

    it('should forward the caller-supplied insured value to the adapter unchanged (#1542)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('paid'));

      const insuredValue = { amount: '150.00', currency: 'PLN' };
      await service.dispatch(makeInput({ insuredValue }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ insuredValue }),
      );
    });

    it('should forward insuredValue as undefined when the caller omits it (#1542)', async () => {
      primeCodDispatch();
      orders.getOrderRecord.mockResolvedValue(makeOrderRecord('paid'));

      await service.dispatch(makeInput());

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ insuredValue: undefined }),
      );
    });

    it('should dispatch source_brokered through the identical path (no rework for #833)', async () => {
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.SourceBrokered, processorConnectionId: SOURCE }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ connectionId: SOURCE }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'allegro-1',
        trackingNumber: 'TRACK-1',
        labelPdfRef: 'allegro:label:1',
      });
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));

      const result = await service.dispatch(makeInput());

      expect(result.kind).toBe('dispatched');
      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(SOURCE, 'ShippingProviderManager');
      expect(adapter.generateLabel).toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ status: 'generated', trackingNumber: 'TRACK-1' }),
      );
    });

    it('should be idempotent — return the existing non-terminal shipment without re-dispatching', async () => {
      routing.resolve.mockResolvedValue(resolution());
      const existing = makeShipment({ status: 'generated', providerShipmentId: 'shipx-existing' });
      repository.findActiveByOrderId.mockResolvedValue(existing);

      const result = await service.dispatch(makeInput());

      expect(result).toEqual({ kind: 'dispatched', shipment: existing });
      expect(repository.create).not.toHaveBeenCalled();
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should reuse a failed branch-one shipment on retry instead of inserting a duplicate', async () => {
      // Regression: a prior dispatch that failed before minting a waybill leaves
      // a terminal `(order, connection)` row with providerShipmentId = NULL. The
      // partial-unique index forbids a second such row, so the retry must reset
      // and reuse it rather than `create()` a duplicate (which threw
      // UQ_shipments_branch_one_per_order_conn and wedged every retry).
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier, processorConnectionId: INPOST }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      const failed = makeShipment({
        id: 'ol_shipment_prior',
        status: 'failed',
        failedAt: new Date(),
        errorMessage: 'previous 401',
      });
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(failed);
      const reset = makeShipment({ id: 'ol_shipment_prior', status: 'draft' });
      const generated = makeShipment({
        id: 'ol_shipment_prior',
        status: 'generated',
        providerShipmentId: 'dpd-1',
      });
      repository.update.mockResolvedValueOnce(reset).mockResolvedValueOnce(generated);
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'dpd-1',
        trackingNumber: 'dpd-1',
        labelPdfRef: 'dpd:label:1',
      });

      const result = await service.dispatch(makeInput({ deliveryIntent: 'address' }));

      // No duplicate INSERT — the prior row is recycled.
      expect(repository.create).not.toHaveBeenCalled();
      // First update resets the failed row back to a clean draft for this attempt.
      expect(repository.update).toHaveBeenNthCalledWith(
        1,
        'ol_shipment_prior',
        expect.objectContaining({
          status: 'draft',
          shippingMethod: 'kurier',
          failedAt: null,
          errorMessage: null,
        }),
      );
      // The label is generated against the reused shipment id.
      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shipmentId: 'ol_shipment_prior' }),
      );
      expect(result).toEqual({ kind: 'dispatched', shipment: generated });
    });

    it('should persist failed and rethrow when generateLabel rejects', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      const draft = makeShipment({ status: 'draft' });
      repository.create.mockResolvedValue(draft);
      const boom = new Error('paczkomat unavailable');
      adapter.generateLabel.mockRejectedValue(boom);
      repository.update.mockResolvedValue(makeShipment({ status: 'failed' }));

      await expect(service.dispatch(makeInput())).rejects.toBe(boom);

      expect(repository.update).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          status: 'failed',
          errorMessage: 'paczkomat unavailable',
          providerCode: null,
        }),
      );
    });

    it('should log the provider rejection code + details, not just the message (#1428)', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
      repository.update.mockResolvedValue(makeShipment({ status: 'failed' }));
      const rejection = new ShippingProviderRejectionException(
        'inpost',
        'target_point',
        'validation errors',
        { fieldErrors: { custom_attributes: [{ target_point: ['does_not_exist'] }] } },
      );
      adapter.generateLabel.mockRejectedValue(rejection);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await expect(service.dispatch(makeInput())).rejects.toBe(rejection);

      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('code=target_point');
      expect(logged).toContain('does_not_exist');
      warn.mockRestore();
    });

    it('should persist the structured providerCode on a ShippingProviderRejectionException (#1918)', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      const draft = makeShipment({ status: 'draft' });
      repository.create.mockResolvedValue(draft);
      repository.update.mockResolvedValue(makeShipment({ status: 'failed' }));
      const rejection = new ShippingProviderRejectionException(
        'inpost',
        'preflight.missing-parcel-template',
        'validation errors',
      );
      adapter.generateLabel.mockRejectedValue(rejection);

      await expect(service.dispatch(makeInput())).rejects.toBe(rejection);

      expect(repository.update).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          status: 'failed',
          providerCode: 'preflight.missing-parcel-template',
        }),
      );
    });

    it('should persist the carrier field errors on a ShippingProviderRejectionException (#4462)', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      const draft = makeShipment({ status: 'draft' });
      repository.create.mockResolvedValue(draft);
      repository.update.mockResolvedValue(makeShipment({ status: 'failed' }));
      const rejection = new ShippingProviderRejectionException('inpost', 'validation_failed', 'validation errors', {
        fieldErrors: { 'custom_attributes.target_point': ['does_not_exist'] },
      });
      adapter.generateLabel.mockRejectedValue(rejection);

      await expect(service.dispatch(makeInput())).rejects.toBe(rejection);

      expect(repository.update).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          status: 'failed',
          providerFieldErrors: { 'custom_attributes.target_point': ['does_not_exist'] },
        }),
      );
    });

    it('should persist no field errors when the failure is a plain Error (#4462)', async () => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      const draft = makeShipment({ status: 'draft' });
      repository.create.mockResolvedValue(draft);
      repository.update.mockResolvedValue(makeShipment({ status: 'failed' }));
      adapter.generateLabel.mockRejectedValue(new Error('boom'));

      await expect(service.dispatch(makeInput())).rejects.toThrow('boom');

      expect(repository.update).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({ status: 'failed', providerFieldErrors: null }),
      );
    });
  });

  describe('readProviderFieldErrors (#4462)', () => {
    it('should return the flat field map when it is well formed', () => {
      expect(readProviderFieldErrors({ fieldErrors: { a: ['x', 'y'] } })).toEqual({ a: ['x', 'y'] });
    });

    it('should return null when details carry no field errors', () => {
      expect(readProviderFieldErrors(undefined)).toBeNull();
      expect(readProviderFieldErrors({ paczkomatId: 'OPO05A' })).toBeNull();
      expect(readProviderFieldErrors({ fieldErrors: {} })).toBeNull();
    });

    it('should return null when a value is not a list of strings', () => {
      expect(
        readProviderFieldErrors({ fieldErrors: { custom_attributes: [{ target_point: ['x'] }] } }),
      ).toBeNull();
      expect(readProviderFieldErrors({ fieldErrors: ['x'] })).toBeNull();
    });
  });

  describe('delivery-intent resolution (#979)', () => {
    beforeEach(() => {
      routing.resolve.mockResolvedValue(resolution());
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment({ status: 'draft' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'prov-1',
        trackingNumber: null,
        labelPdfRef: 'label:1',
      });
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
    });

    it('should resolve pickup_point to the DPD point method (pickup) and persist both', async () => {
      adapter.getSupportedMethods.mockReturnValue(['kurier', 'pickup']);

      await service.dispatch(makeInput({ deliveryIntent: 'pickup_point', paczkomatId: 'PL11033' }));

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ shippingMethod: 'pickup', deliveryIntent: 'pickup_point' }),
      );
      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shippingMethod: 'pickup' }),
      );
    });

    it('should resolve pickup_point to the InPost point method (paczkomat)', async () => {
      adapter.getSupportedMethods.mockReturnValue(['paczkomat', 'kurier']);

      await service.dispatch(makeInput({ deliveryIntent: 'pickup_point', paczkomatId: 'POZ08A' }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shippingMethod: 'paczkomat' }),
      );
    });

    it('should resolve address to kurier', async () => {
      adapter.getSupportedMethods.mockReturnValue(['kurier', 'pickup']);

      await service.dispatch(makeInput({ deliveryIntent: 'address' }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shippingMethod: 'kurier' }),
      );
    });

    it('should fall back to a legacy shippingMethod when deliveryIntent is absent', async () => {
      adapter.getSupportedMethods.mockReturnValue(['kurier', 'pickup']);

      await service.dispatch(makeInput({ deliveryIntent: undefined, shippingMethod: 'pickup' }));

      expect(adapter.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shippingMethod: 'pickup' }),
      );
    });

    it('should throw UndispatchableResolutionException when neither intent nor method is present', async () => {
      await expect(
        service.dispatch(makeInput({ deliveryIntent: undefined })),
      ).rejects.toBeInstanceOf(UndispatchableResolutionException);
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should throw when the resolved carrier cannot fulfil the intent', async () => {
      adapter.getSupportedMethods.mockReturnValue(['kurier']); // courier-only

      await expect(
        service.dispatch(makeInput({ deliveryIntent: 'pickup_point' })),
      ).rejects.toBeInstanceOf(UndispatchableResolutionException);
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });
  });

  describe('exhaustiveness guard', () => {
    it('should throw for an unknown processor kind', async () => {
      routing.resolve.mockResolvedValue(
        resolution({ processorKind: 'teleporter' as FulfillmentProcessorKind, processorConnectionId: INPOST }),
      );

      await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
        UndispatchableResolutionException,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });
  });
  // ── #1917 per-order dispatch serialization ─────────────────────────────────

  describe('per-order dispatch lock (#1917)', () => {
    /** Arrange the ol_managed_carrier happy path so a dispatch reaches the carrier. */
    function arrangeCarrierPath(): void {
      routing.resolve.mockResolvedValue(
        resolution({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment());
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-1',
        trackingNumber: '620000000000000000000001',
        labelPdfRef: 'ref-1',
      });
    }

    it('should acquire the lock keyed on the order before dispatching', async () => {
      arrangeCarrierPath();

      await service.dispatch(makeInput());

      expect(dispatchLock.acquire).toHaveBeenCalledWith(
        'shipment:dispatch:ol_order_1',
        expect.any(Number),
      );
    });

    it('should release the lock after a successful dispatch', async () => {
      arrangeCarrierPath();

      await service.dispatch(makeInput());

      expect(dispatchLock.release).toHaveBeenCalledWith('shipment:dispatch:ol_order_1', 'lock-token');
    });

    it('should release the lock when the dispatch throws', async () => {
      arrangeCarrierPath();
      adapter.generateLabel.mockRejectedValue(new Error('carrier down'));

      await expect(service.dispatch(makeInput())).rejects.toThrow('carrier down');

      expect(dispatchLock.release).toHaveBeenCalledWith('shipment:dispatch:ol_order_1', 'lock-token');
    });

    it('should not let a release failure mask the dispatch result', async () => {
      arrangeCarrierPath();
      dispatchLock.release.mockRejectedValue(new Error('redis gone'));

      // A label may already be paid for at this point — surfacing the release
      // error instead of the result would lose it.
      await expect(service.dispatch(makeInput())).resolves.toEqual({
        kind: 'dispatched',
        shipment: expect.objectContaining({ status: 'generated' }),
      });
    });

    it('should return the concurrent dispatch\'s shipment when contended and the peer finished', async () => {
      const winner = makeShipment({
        id: 'ol_shipment_winner',
        status: 'generated',
        providerShipmentId: 'shipx-winner',
      });
      dispatchLock.acquire.mockResolvedValue(null);
      repository.findActiveByOrderId.mockResolvedValue(winner);

      await expect(service.dispatch(makeInput())).resolves.toEqual({
        kind: 'dispatched',
        shipment: winner,
      });
      // The whole point: the loser must not reach the carrier.
      expect(adapter.generateLabel).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should throw contended when the peer has only persisted a draft with no provider id', async () => {
      // The peer persists its draft row BEFORE calling generateLabel, so a row
      // existing is not a label existing. Reporting that draft as `dispatched`
      // would advertise a waybill the operator cannot download; the retryable
      // contended exception is the honest answer.
      dispatchLock.acquire.mockResolvedValue(null);
      repository.findActiveByOrderId.mockResolvedValue(
        makeShipment({ id: 'ol_shipment_inflight', status: 'draft', providerShipmentId: null }),
      );

      await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
        ShipmentDispatchContendedException,
      );
      expect(adapter.generateLabel).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should throw contended when the lock is held and no shipment exists yet', async () => {
      dispatchLock.acquire.mockResolvedValue(null);
      repository.findActiveByOrderId.mockResolvedValue(null);

      await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
        ShipmentDispatchContendedException,
      );
      expect(adapter.generateLabel).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('should not release a lock it never acquired', async () => {
      dispatchLock.acquire.mockResolvedValue(null);
      repository.findActiveByOrderId.mockResolvedValue(null);

      await expect(service.dispatch(makeInput())).rejects.toBeInstanceOf(
        ShipmentDispatchContendedException,
      );
      expect(dispatchLock.release).not.toHaveBeenCalled();
    });
  });

  // ── #1917 lost-carrier-response adoption ───────────────────────────────────

  describe('reference reconciliation on retry (#1917)', () => {
    /**
     * Arrange a RETRY: a prior attempt left a terminal branch-one row with no
     * provider id — the shape a lost `generateLabel` response leaves behind.
     */
    function arrangeRetry(priorOverrides: Partial<Shipment> = {}): Shipment {
      const priorRow = makeShipment({
        id: 'ol_shipment_c7b2',
        status: 'failed',
        errorMessage: 'socket hang up',
        // The prior attempt used exactly the parameters `makeInput()` sends, so
        // adoption is describing the same label the operator is asking for.
        shippingMethod: 'kurier',
        deliveryIntent: 'address',
        sourceDeliveryMethodId: 'allegro-courier',
        ...priorOverrides,
      });
      routing.resolve.mockResolvedValue(
        resolution({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null); // `failed` is terminal
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(priorRow);
      repository.update.mockImplementation((id, patch) =>
        // `patch.parcel` is the dispatch shape, `Shipment.parcel` the stored record.
        Promise.resolve(makeShipment({ id, ...patch, parcel: undefined })),
      );
      return priorRow;
    }

    describe('work linkage on the retry branch (#2402)', () => {
      it('should CLAIM the link on the reused row — the create path never runs here', async () => {
        // The retry branch reuses a prior row via `update()`, so it never passes
        // through `CreateShipmentInput`. Without this claim, a branch-1 row
        // minted by the status poll before its order was routed could never
        // acquire a link at all.
        arrangeRetry();
        fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
          kind: 'unique',
          workId: 'ol_fulfillmentwork_1',
        });
        adapter.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2402',
          trackingNumber: null,
          labelPdfRef: 'ref-2402',
        });
        integrations.getCapabilityAdapter.mockResolvedValue(adapter);

        await service.dispatch(makeInput());

        expect(repository.claimFulfillmentWorkLink).toHaveBeenCalledWith(
          'ol_shipment_c7b2',
          'ol_fulfillmentwork_1',
        );
        // The row already exists; creating one would be a duplicate label.
        expect(repository.create).not.toHaveBeenCalled();
      });

      it('should not claim when the order resolves to no work', async () => {
        arrangeRetry();
        adapter.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2402',
          trackingNumber: null,
          labelPdfRef: 'ref-2402',
        });
        integrations.getCapabilityAdapter.mockResolvedValue(adapter);

        await service.dispatch(makeInput());

        expect(repository.claimFulfillmentWorkLink).not.toHaveBeenCalled();
      });

      it('should leave the link unset when the order resolves to several works', async () => {
        // Attributing one parcel across N works needs line grain (#2727); an
        // unset link is recoverable, a wrong one is not.
        arrangeRetry();
        fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
          kind: 'ambiguous',
          workIds: ['ol_fulfillmentwork_1', 'ol_fulfillmentwork_2'],
        });
        adapter.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2402',
          trackingNumber: null,
          labelPdfRef: 'ref-2402',
        });
        integrations.getCapabilityAdapter.mockResolvedValue(adapter);

        await service.dispatch(makeInput());

        expect(repository.claimFulfillmentWorkLink).not.toHaveBeenCalled();
      });

      it('should still dispatch when the work lookup throws', async () => {
        // The link is provenance; the label is the operator-facing act. A
        // hiccup in the fulfilment context must never fail a dispatch that
        // would otherwise succeed — and a thrown lookup would, unguarded.
        arrangeRetry();
        fulfillmentWorks.resolveLinkForOrder.mockRejectedValue(new Error('db down'));
        adapter.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2402',
          trackingNumber: null,
          labelPdfRef: 'ref-2402',
        });
        integrations.getCapabilityAdapter.mockResolvedValue(adapter);

        const result = await service.dispatch(makeInput());

        expect(result.kind).toBe('dispatched');
        expect(repository.claimFulfillmentWorkLink).not.toHaveBeenCalled();
      });

      it('should NOT claim on the create branch — the create input already carried it', async () => {
        // Claiming here too would be a redundant second write against a row
        // whose link was just set in the INSERT.
        routing.resolve.mockResolvedValue(
          resolution({
            processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
            processorConnectionId: INPOST,
          }),
        );
        repository.findActiveByOrderId.mockResolvedValue(null);
        repository.findBranchOneByOrderAndConnection.mockResolvedValue(null);
        repository.create.mockResolvedValue(makeShipment());
        repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
        fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
          kind: 'unique',
          workId: 'ol_fulfillmentwork_1',
        });
        adapter.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2402',
          trackingNumber: null,
          labelPdfRef: 'ref-2402',
        });
        integrations.getCapabilityAdapter.mockResolvedValue(adapter);

        await service.dispatch(makeInput());

        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ fulfillmentWorkId: 'ol_fulfillmentwork_1' }),
        );
        expect(repository.claimFulfillmentWorkLink).not.toHaveBeenCalled();
      });
    });

    it('should adopt the carrier shipment instead of creating a second one', async () => {
      arrangeRetry();
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn().mockResolvedValue({
          providerShipmentId: 'shipx-first',
          trackingNumber: '620000000000000000000088',
        }),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      const result = await service.dispatch(makeInput());

      expect(reconciling.findShipmentByReference).toHaveBeenCalledWith({
        reference: 'ol_shipment_c7b2',
      });
      // No second paid label.
      expect(reconciling.generateLabel).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenLastCalledWith('ol_shipment_c7b2', {
        status: 'generated',
        providerShipmentId: 'shipx-first',
        trackingNumber: '620000000000000000000088',
      });
      expect(result).toEqual({
        kind: 'dispatched',
        shipment: expect.objectContaining({ providerShipmentId: 'shipx-first' }),
      });
    });

    describe('an unattended dispatch after a purchase with an unknown outcome', () => {
      const unattended = (): ShipmentDispatchInput =>
        makeInput({ unattended: true, fulfillmentWorkId: 'work-1' });

      function arrangeUnknown(
        prior: Partial<Shipment>,
        lookup: jest.Mock | null
      ): jest.Mocked<ShippingProviderManagerPort> {
        const row = arrangeRetry({ providerCode: WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE, ...prior });
        repository.findByOrderId.mockResolvedValue([row]);
        const carrier = lookup ? { ...adapter, findShipmentByReference: lookup } : adapter;
        integrations.getCapabilityAdapter.mockResolvedValue(carrier);
        return carrier;
      }

      it('should adopt the label the carrier already holds and clear the failure', async () => {
        const carrier = arrangeUnknown(
          {},
          jest.fn().mockResolvedValue({ providerShipmentId: 'shipx-first', trackingNumber: null })
        );

        const result = await service.dispatch(unattended());

        expect(carrier.generateLabel).not.toHaveBeenCalled();
        expect(repository.claimFulfillmentWorkLink).toHaveBeenCalledWith(
          'ol_shipment_c7b2',
          'work-1'
        );
        expect(repository.update).toHaveBeenCalledWith(
          'ol_shipment_c7b2',
          expect.objectContaining({
            status: 'generated',
            providerShipmentId: 'shipx-first',
            failedAt: null,
            providerCode: null,
          })
        );
        expect(result).toMatchObject({ kind: 'dispatched' });
      });

      it.each<[string, Partial<Shipment>, jest.Mock | null, boolean]>([
        ['the lookup fails', {}, jest.fn().mockRejectedValue(new Error('503')), true],
        ['the lookup finds nothing', {}, jest.fn().mockResolvedValue(null), false],
        ['the carrier has no lookup', {}, null, false],
        ['the parcel now goes elsewhere', { paczkomatId: 'POZ01' }, jest.fn(), false],
        ['a routing change moved the order', { connectionId: PS, id: 'other' }, jest.fn(), false],
        [
          'the attempt died before it recorded anything',
          { status: 'draft', providerCode: null },
          jest.fn().mockResolvedValue(null),
          false,
        ],
      ])('should buy nothing when %s', async (_when, prior, lookup, lookupFailed) => {
        const carrier = arrangeUnknown(prior, lookup);
        if (prior.connectionId === PS) {
          repository.findBranchOneByOrderAndConnection.mockResolvedValue(null);
        }

        const error: unknown = await service.dispatch(unattended()).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(LabelPurchaseUnsettledException);
        expect(error).toMatchObject({ lookupFailed, writeOutcomeUnknown: true });
        expect(carrier.generateLabel).not.toHaveBeenCalled();
        // The row still says "unknown" for the next attempt.
        expect(repository.update).not.toHaveBeenCalled();
      });

      it('should not take the label of another work on a split order', async () => {
        const lookup = jest.fn();
        const carrier = arrangeUnknown({ fulfillmentWorkId: 'work-2' }, lookup);

        await expect(service.dispatch(unattended())).rejects.toBeInstanceOf(
          FulfillmentWorkDispatchConflictException
        );
        expect(lookup).not.toHaveBeenCalled();
        expect(carrier.generateLabel).not.toHaveBeenCalled();
      });

      it('should still buy after an attempt the carrier refused', async () => {
        const carrier = arrangeUnknown({ providerCode: 'api.http-429' }, null);
        carrier.generateLabel.mockResolvedValue({
          providerShipmentId: 'shipx-2',
          trackingNumber: null,
          labelPdfRef: 'ref-2',
        });

        await service.dispatch(unattended());

        expect(carrier.generateLabel).toHaveBeenCalledTimes(1);
      });
    });

    it.each([
      ['the write may have been applied', null, { writeOutcomeUnknown: true }],
      ['an earlier unknown purchase was never settled', WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE, {}],
    ])('should record the outcome as unknown when %s', async (_when, priorCode, marker) => {
      arrangeRetry({ providerCode: priorCode });
      adapter.generateLabel.mockRejectedValue(Object.assign(new Error('boom'), marker));

      await expect(service.dispatch(makeInput())).rejects.toThrow('boom');

      expect(repository.update).toHaveBeenLastCalledWith(
        'ol_shipment_c7b2',
        expect.objectContaining({
          status: 'failed',
          providerCode: WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE,
        })
      );
    });

    it('should generate a label when the carrier holds nothing under the reference', async () => {
      arrangeRetry();
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn().mockResolvedValue(null),
      };
      reconciling.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-2',
        trackingNumber: null,
        labelPdfRef: 'ref-2',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      await service.dispatch(makeInput());

      expect(reconciling.generateLabel).toHaveBeenCalled();
    });

    it('should retry, not report as dispatched, a waybill-less draft an earlier attempt abandoned', async () => {
      // The attempt reset the row to `draft`, then died before its `failed`
      // write landed. `draft` is non-terminal, so it reads as active; returning
      // it claimed a label that was never bought.
      const abandoned = arrangeRetry({ status: 'draft', errorMessage: null });
      repository.findActiveByOrderId.mockResolvedValue(abandoned);
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn().mockResolvedValue(null),
      };
      reconciling.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-3',
        trackingNumber: '620000000000000000000099',
        labelPdfRef: 'ref-3',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      const result = await service.dispatch(makeInput());

      expect(reconciling.findShipmentByReference).toHaveBeenCalledWith({
        reference: 'ol_shipment_c7b2',
      });
      expect(reconciling.generateLabel).toHaveBeenCalledWith(
        expect.objectContaining({ shipmentId: 'ol_shipment_c7b2' }),
      );
      expect(repository.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        kind: 'dispatched',
        shipment: expect.objectContaining({ providerShipmentId: 'shipx-3' }),
      });
    });

    it('should fall through to generateLabel when the lookup throws', async () => {
      arrangeRetry();
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn().mockRejectedValue(new Error('404 not found')),
      };
      reconciling.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-3',
        trackingNumber: null,
        labelPdfRef: 'ref-3',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      // Non-fatal by design: a reconciler that cannot answer must never block a
      // dispatch the operator explicitly asked for.
      await expect(service.dispatch(makeInput())).resolves.toEqual({
        kind: 'dispatched',
        shipment: expect.anything(),
      });
      expect(reconciling.generateLabel).toHaveBeenCalled();
    });

    it('should not look up when the adapter does not implement the capability', async () => {
      arrangeRetry();
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-4',
        trackingNumber: null,
        labelPdfRef: 'ref-4',
      });

      await service.dispatch(makeInput());

      // DPD-shaped adapter: unchanged, pre-#1917 behaviour.
      expect(adapter.generateLabel).toHaveBeenCalled();
    });

    it('should not look up on a first dispatch', async () => {
      routing.resolve.mockResolvedValue(
        resolution({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(null); // no prior attempt
      repository.create.mockResolvedValue(makeShipment());
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn(),
      };
      reconciling.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-5',
        trackingNumber: null,
        labelPdfRef: 'ref-5',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      await service.dispatch(makeInput());

      // The reference has never been sent to the carrier, so the lookup is
      // guaranteed-empty and would only add latency.
      expect(reconciling.findShipmentByReference).not.toHaveBeenCalled();
    });

    it('should not adopt when the retry changes the label parameters', async () => {
      // The operator deliberately switched from a courier delivery to a locker.
      // A label minted under the previous parameters is NOT what they asked for,
      // and adopting it would leave the row describing a paczkomat shipment that
      // was actually paid for as a courier one.
      arrangeRetry();
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn(),
      };
      reconciling.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-6',
        trackingNumber: null,
        labelPdfRef: 'ref-6',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await service.dispatch(makeInput({ deliveryIntent: 'pickup_point', paczkomatId: 'POZ08A' }));

      expect(reconciling.findShipmentByReference).not.toHaveBeenCalled();
      expect(reconciling.generateLabel).toHaveBeenCalled();
      // Silent divergence would be undebuggable from the row alone.
      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('shippingMethod');
      expect(logged).toContain('paczkomatId');
      expect(logged).toContain('deliveryIntent');
      warn.mockRestore();
    });

    it('should still adopt when the prior row predates the nullable parameter columns', async () => {
      // A NULL `deliveryIntent` / `sourceDeliveryMethodId` on the prior row means
      // "not recorded" (columns added after the first shipping release), not
      // "different" — the material change would show up in `shippingMethod`.
      arrangeRetry({ deliveryIntent: null, sourceDeliveryMethodId: null });
      const reconciling = {
        ...adapter,
        findShipmentByReference: jest.fn().mockResolvedValue({
          providerShipmentId: 'shipx-legacy',
          trackingNumber: null,
        }),
      };
      integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

      await service.dispatch(makeInput());

      expect(reconciling.findShipmentByReference).toHaveBeenCalled();
      expect(reconciling.generateLabel).not.toHaveBeenCalled();
    });
  });

  describe('a split order never reports another work\'s shipment as its own (#3340 follow-up)', () => {
    it('should throw when an active shipment already exists, the order is ambiguous, and it is not linked to THIS work', async () => {
      routing.resolve.mockResolvedValue(resolution());
      // Work A's own shipment, created while the order already had >1 live
      // work, so #2402's own rule left its link NULL — reproducing the
      // reported bug exactly: the active row cannot be told apart from "mine"
      // by its `fulfillmentWorkId` alone.
      const workASShipment = makeShipment({
        id: 'ol_shipment_work_a',
        status: 'generated',
        providerShipmentId: 'shipx-work-a',
        fulfillmentWorkId: null,
      });
      repository.findActiveByOrderId.mockResolvedValue(workASShipment);
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
        kind: 'ambiguous',
        workIds: ['ol_fulfillmentwork_a', 'ol_fulfillmentwork_b'],
      });

      await expect(
        service.dispatch(makeInput({ fulfillmentWorkId: 'ol_fulfillmentwork_b' })),
      ).rejects.toBeInstanceOf(FulfillmentWorkDispatchConflictException);

      // Never a false success naming another parcel's shipment.
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should NOT throw when the caller supplies no fulfillmentWorkId — the manual route is unaffected', async () => {
      routing.resolve.mockResolvedValue(resolution());
      const existing = makeShipment({ status: 'generated', providerShipmentId: 'shipx-existing' });
      repository.findActiveByOrderId.mockResolvedValue(existing);
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
        kind: 'ambiguous',
        workIds: ['ol_fulfillmentwork_a', 'ol_fulfillmentwork_b'],
      });

      const result = await service.dispatch(makeInput());

      expect(result).toEqual({ kind: 'dispatched', shipment: existing });
    });

    it('should NOT throw when the order has only ONE live work, even though the active row is unlinked', async () => {
      // A legitimate branch-1 row the status poll minted before this order was
      // routed. No ambiguity exists, so nothing else could own this shipment.
      routing.resolve.mockResolvedValue(resolution());
      const existing = makeShipment({
        status: 'generated',
        providerShipmentId: 'shipx-single-work',
        fulfillmentWorkId: null,
      });
      repository.findActiveByOrderId.mockResolvedValue(existing);
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
        kind: 'unique',
        workId: 'ol_fulfillmentwork_only',
      });

      const result = await service.dispatch(
        makeInput({ fulfillmentWorkId: 'ol_fulfillmentwork_only' }),
      );

      expect(result).toEqual({ kind: 'dispatched', shipment: existing });
    });

    it('should NOT throw when the active shipment is already linked to THIS caller\'s work — an idempotent retry', async () => {
      routing.resolve.mockResolvedValue(resolution());
      const own = makeShipment({
        status: 'generated',
        providerShipmentId: 'shipx-own',
        fulfillmentWorkId: 'ol_fulfillmentwork_b',
      });
      repository.findActiveByOrderId.mockResolvedValue(own);
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
        kind: 'ambiguous',
        workIds: ['ol_fulfillmentwork_a', 'ol_fulfillmentwork_b'],
      });

      const result = await service.dispatch(
        makeInput({ fulfillmentWorkId: 'ol_fulfillmentwork_b' }),
      );

      expect(result).toEqual({ kind: 'dispatched', shipment: own });
    });

    it('should stamp the caller-supplied fulfillmentWorkId on a genuinely NEW shipment, preferred over the ambiguous guess', async () => {
      routing.resolve.mockResolvedValue(
        resolution({
          processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
          processorConnectionId: INPOST,
        }),
      );
      repository.findActiveByOrderId.mockResolvedValue(null);
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(null);
      repository.create.mockResolvedValue(makeShipment());
      repository.update.mockResolvedValue(makeShipment({ status: 'generated' }));
      // Even though the per-order guess is ambiguous, the caller KNOWS which
      // work this dispatch is for.
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({
        kind: 'ambiguous',
        workIds: ['ol_fulfillmentwork_a', 'ol_fulfillmentwork_b'],
      });
      adapter.generateLabel.mockResolvedValue({
        providerShipmentId: 'shipx-new',
        trackingNumber: null,
        labelPdfRef: 'ref-new',
      });
      integrations.getCapabilityAdapter.mockResolvedValue(adapter);

      await service.dispatch(makeInput({ fulfillmentWorkId: 'ol_fulfillmentwork_b' }));

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ fulfillmentWorkId: 'ol_fulfillmentwork_b' }),
      );
    });
  });

  describe('one more label for an order that already has one (#4467)', () => {
    const FIRST = makeShipment({
      id: 'ol_shipment_first',
      status: 'dispatched',
      providerShipmentId: 'shipx-first',
      trackingNumber: '602',
    });

    function arrangeAdditional(): void {
      arrangeOlManagedCarrierHappyPath();
      repository.findByOrderId.mockResolvedValue([FIRST]);
      repository.findBranchOneByOrderAndConnection.mockResolvedValue(null);
      fulfillmentWorks.resolveLinkForOrder.mockResolvedValue({ kind: 'none' });
    }

    it('should buy a second parcel even though the order already has an active label', async () => {
      arrangeAdditional();

      const result = await service.dispatch(
        makeInput({ additionalLabel: { reason: 'second-parcel' } }),
      );

      expect(result.kind).toBe('dispatched');
      expect(repository.findActiveByOrderId).not.toHaveBeenCalled();
      expect(adapter.generateLabel).toHaveBeenCalledTimes(1);
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ labelReason: 'second-parcel', replacesShipmentId: undefined }),
      );
      expect(cancellation.cancel).not.toHaveBeenCalled();
    });

    it('should never announce a second parcel to the order participants', async () => {
      arrangeAdditional();
      integrations.getAdapter.mockResolvedValue(
        connectionWithConfig({ shipping: { notifyMarketplaceOnLabelPurchase: true } }),
      );
      repository.update.mockResolvedValue(
        makeShipment({ status: 'generated', providerShipmentId: 'shipx-1', labelReason: 'second-parcel' }),
      );

      await service.dispatch(makeInput({ additionalLabel: { reason: 'second-parcel' } }));

      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('should refuse when the order has no label yet', async () => {
      arrangeAdditional();
      repository.findByOrderId.mockResolvedValue([]);

      await expect(
        service.dispatch(makeInput({ additionalLabel: { reason: 'second-parcel' } })),
      ).rejects.toBeInstanceOf(AdditionalLabelRefusedException);
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should cancel the old label first and link the replacement to it', async () => {
      arrangeAdditional();
      const canceller = { ...adapter, cancelShipment: jest.fn() };
      integrations.getCapabilityAdapter.mockResolvedValue(canceller);
      const order: string[] = [];
      cancellation.cancel.mockImplementation(() => {
        order.push('cancel');
        return Promise.resolve();
      });
      canceller.generateLabel.mockImplementation(() => {
        order.push('generate');
        return Promise.resolve({ providerShipmentId: 'shipx-2', trackingNumber: null, labelPdfRef: 'x' });
      });

      await service.dispatch(
        makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: FIRST.id } }),
      );

      expect(cancellation.cancel).toHaveBeenCalledWith(FIRST.id);
      expect(order).toEqual(['cancel', 'generate']);
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ labelReason: 'replacement', replacesShipmentId: FIRST.id }),
      );
    });

    it('should buy nothing when the carrier refuses to cancel the old label', async () => {
      arrangeAdditional();
      integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, cancelShipment: jest.fn() });
      cancellation.cancel.mockRejectedValue(new Error('parcel already collected'));

      await expect(
        service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: FIRST.id } }),
        ),
      ).rejects.toBeInstanceOf(ReplacementCancelFailedException);
      expect(adapter.generateLabel).not.toHaveBeenCalled();
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('should buy the replacement anyway and supersede the old label when asked to', async () => {
      arrangeAdditional();
      integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, cancelShipment: jest.fn() });
      cancellation.cancel.mockRejectedValue(new Error('shipment_status_incorrect'));

      await service.dispatch(
        makeInput({
          additionalLabel: {
            reason: 'replacement',
            replacesShipmentId: FIRST.id,
            proceedIfNotCancelled: true,
          },
        }),
      );

      expect(adapter.generateLabel).toHaveBeenCalledTimes(1);
      expect(repository.update).toHaveBeenCalledWith(FIRST.id, { supersededAt: expect.any(Date) });
    });

    it('should not supersede the old label when the carrier did cancel it', async () => {
      arrangeAdditional();
      integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, cancelShipment: jest.fn() });
      cancellation.cancel.mockResolvedValue(undefined);

      await service.dispatch(
        makeInput({
          additionalLabel: {
            reason: 'replacement',
            replacesShipmentId: FIRST.id,
            proceedIfNotCancelled: true,
          },
        }),
      );

      expect(repository.update).not.toHaveBeenCalledWith(FIRST.id, expect.anything());
    });

    it('should leave the old label counting when the new one fails after a refused cancel', async () => {
      arrangeAdditional();
      integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, cancelShipment: jest.fn() });
      cancellation.cancel.mockRejectedValue(new Error('shipment_status_incorrect'));
      adapter.generateLabel.mockRejectedValue(new Error('carrier down'));

      await expect(
        service.dispatch(
          makeInput({
            additionalLabel: {
              reason: 'replacement',
              replacesShipmentId: FIRST.id,
              proceedIfNotCancelled: true,
            },
          }),
        ),
      ).rejects.toThrow('carrier down');
      expect(repository.update).not.toHaveBeenCalledWith(FIRST.id, expect.anything());
    });

    it('should replace a label of a carrier that cannot cancel without trying to cancel', async () => {
      arrangeAdditional();

      await service.dispatch(
        makeInput({
          additionalLabel: {
            reason: 'replacement',
            replacesShipmentId: FIRST.id,
            proceedIfNotCancelled: true,
          },
        }),
      );

      expect(cancellation.cancel).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith(FIRST.id, { supersededAt: expect.any(Date) });
    });

    it('should refuse a replacement up front when the carrier cannot cancel labels', async () => {
      arrangeAdditional();

      await expect(
        service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: FIRST.id } }),
        ),
      ).rejects.toMatchObject({ refusal: 'replacement-not-supported' });
      expect(cancellation.cancel).not.toHaveBeenCalled();
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should refuse to replace a label that is not a live label of the order', async () => {
      arrangeAdditional();

      await expect(
        service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: 'ol_shipment_other' } }),
        ),
      ).rejects.toMatchObject({ refusal: 'replaced-label-not-found' });
      expect(cancellation.cancel).not.toHaveBeenCalled();
    });

    it('should report a contended additional label instead of handing back the existing one', async () => {
      arrangeAdditional();
      dispatchLock.acquire.mockResolvedValue(null);
      repository.findActiveByOrderId.mockResolvedValue(FIRST);

      await expect(
        service.dispatch(makeInput({ additionalLabel: { reason: 'second-parcel' } })),
      ).rejects.toBeInstanceOf(ShipmentDispatchContendedException);
    });

    it('should buy the label from the connection the caller picked', async () => {
      arrangeAdditional();
      integrations.getAdapter.mockResolvedValue(carrierConnection('conn-other'));

      await service.dispatch(
        makeInput({ additionalLabel: { reason: 'second-parcel', connectionId: 'conn-other' } }),
      );

      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith(
        'conn-other',
        'ShippingProviderManager',
      );
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'conn-other' }),
      );
    });

    it('should refuse a connection that does not issue labels before anything else happens', async () => {
      arrangeAdditional();
      integrations.getAdapter.mockResolvedValue(
        carrierConnection('conn-shop', { supported: ['ProductMaster'] }),
      );

      await expect(
        service.dispatch(
          makeInput({ additionalLabel: { reason: 'second-parcel', connectionId: 'conn-shop' } }),
        ),
      ).rejects.toMatchObject({ refusal: 'connection-not-a-carrier' });
      expect(repository.findByOrderId).not.toHaveBeenCalled();
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(adapter.generateLabel).not.toHaveBeenCalled();
    });

    it('should refuse a connection that has label issuing switched off', async () => {
      arrangeAdditional();
      integrations.getAdapter.mockResolvedValue(
        carrierConnection('conn-off', { enabled: [] }),
      );

      await expect(
        service.dispatch(
          makeInput({ additionalLabel: { reason: 'second-parcel', connectionId: 'conn-off' } }),
        ),
      ).rejects.toMatchObject({ refusal: 'connection-not-a-carrier' });
      expect(repository.findByOrderId).not.toHaveBeenCalled();
    });

    describe('replacing a second parcel (#4467 review)', () => {
      const SECOND = makeShipment({
        id: 'ol_shipment_second',
        status: 'generated',
        providerShipmentId: 'shipx-second',
        trackingNumber: '603',
        labelReason: 'second-parcel',
      });

      function arrangeReplaceSecond(): void {
        arrangeAdditional();
        repository.findByOrderId.mockResolvedValue([SECOND, FIRST]);
        integrations.getCapabilityAdapter.mockResolvedValue({ ...adapter, cancelShipment: jest.fn() });
        cancellation.cancel.mockResolvedValue(undefined);
        // The created row carries what `create` was given, so the relay check
        // sees the reason the replacement was really stored with.
        let created: Shipment | undefined;
        repository.create.mockImplementation((input) => {
          created = makeShipment({
            id: 'ol_shipment_new',
            status: 'draft',
            labelReason: input.labelReason ?? null,
            replacesShipmentId: input.replacesShipmentId ?? null,
          });
          return Promise.resolve(created);
        });
        repository.update.mockImplementation((id, patch) =>
          Promise.resolve(
            makeShipment({
              ...(created && id === created.id
                ? { labelReason: created.labelReason, replacesShipmentId: created.replacesShipmentId }
                : {}),
              id,
              ...patch,
              parcel: undefined,
            }),
          ),
        );
      }

      it('should store the replacement of a second parcel as a second parcel', async () => {
        arrangeReplaceSecond();

        await service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: SECOND.id } }),
        );

        expect(cancellation.cancel).toHaveBeenCalledWith(SECOND.id);
        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ labelReason: 'second-parcel', replacesShipmentId: SECOND.id }),
        );
      });

      it('should never announce the replacement of a second parcel to the order participants', async () => {
        arrangeReplaceSecond();
        integrations.getAdapter.mockResolvedValue(optedInConnection());

        await service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: SECOND.id } }),
        );

        expect(jobQueue.enqueue).not.toHaveBeenCalled();
      });

      it('should still announce the replacement of the first label', async () => {
        arrangeReplaceSecond();
        integrations.getAdapter.mockResolvedValue(optedInConnection());

        await service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: FIRST.id } }),
        );

        expect(repository.create).toHaveBeenCalledWith(
          expect.objectContaining({ labelReason: 'replacement', replacesShipmentId: FIRST.id }),
        );
        expect(jobQueue.enqueue).toHaveBeenCalled();
      });
    });

    describe('retrying a replacement whose cancel went through (#4467 review)', () => {
      const OLD = makeShipment({
        id: 'ol_shipment_first',
        status: 'cancelled',
        providerShipmentId: 'shipx-first',
      });
      // The failed attempt used exactly the parameters `makeInput()` sends, so
      // adoption is describing the same label the operator asks for again.
      const ATTEMPT = makeShipment({
        id: 'ol_shipment_attempt',
        status: 'failed',
        providerShipmentId: null,
        labelReason: 'replacement',
        replacesShipmentId: OLD.id,
        shippingMethod: 'kurier',
        deliveryIntent: 'address',
        sourceDeliveryMethodId: 'allegro-courier',
      });

      function arrangeRetryReplacement(): void {
        arrangeAdditional();
        repository.findByOrderId.mockResolvedValue([ATTEMPT, OLD]);
        repository.findBranchOneByOrderAndConnection.mockResolvedValue(ATTEMPT);
        repository.update.mockImplementation((id, patch) =>
          Promise.resolve(makeShipment({ id, ...patch, parcel: undefined })),
        );
      }

      it('should buy the replacement onto the failed attempt without cancelling again', async () => {
        arrangeRetryReplacement();

        const result = await service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: OLD.id } }),
        );

        expect(result.kind).toBe('dispatched');
        expect(cancellation.cancel).not.toHaveBeenCalled();
        expect(repository.create).not.toHaveBeenCalled();
        expect(repository.update).toHaveBeenCalledWith(
          ATTEMPT.id,
          expect.objectContaining({ labelReason: 'replacement', replacesShipmentId: OLD.id }),
        );
        expect(adapter.generateLabel).toHaveBeenCalledTimes(1);
        // The old label is cancelled, not superseded.
        expect(repository.update).not.toHaveBeenCalledWith(OLD.id, expect.anything());
      });

      it('should adopt the label the failed attempt already bought instead of buying another', async () => {
        arrangeRetryReplacement();
        const reconciling = {
          ...adapter,
          findShipmentByReference: jest.fn().mockResolvedValue({
            providerShipmentId: 'shipx-lost',
            trackingNumber: '620000000000000000000099',
          }),
        };
        integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

        await service.dispatch(
          makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: OLD.id } }),
        );

        expect(reconciling.findShipmentByReference).toHaveBeenCalledWith({ reference: ATTEMPT.id });
        expect(reconciling.generateLabel).not.toHaveBeenCalled();
        expect(repository.update).toHaveBeenCalledWith(
          ATTEMPT.id,
          expect.objectContaining({ labelReason: 'replacement', replacesShipmentId: OLD.id }),
        );
      });

      it('should refuse to retry a replacement that was already bought', async () => {
        arrangeRetryReplacement();
        const bought = makeShipment({
          id: 'ol_shipment_bought',
          status: 'generated',
          providerShipmentId: 'shipx-2',
          labelReason: 'replacement',
          replacesShipmentId: OLD.id,
        });
        repository.findByOrderId.mockResolvedValue([bought, ATTEMPT, OLD]);

        await expect(
          service.dispatch(
            makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: OLD.id } }),
          ),
        ).rejects.toMatchObject({ refusal: 'replaced-label-not-found' });
        expect(adapter.generateLabel).not.toHaveBeenCalled();
      });

      it('should refuse the retry once an ordinary label bought later took its place (#4538 review)', async () => {
        arrangeRetryReplacement();
        // Bought on another carrier after the attempt failed, with no link to
        // the old label; it already relays a number to the channel.
        const later = makeShipment({
          id: 'ol_shipment_later',
          connectionId: 'conn-dpd',
          status: 'generated',
          providerShipmentId: 'dpd-1',
          createdAt: new Date(ATTEMPT.createdAt.getTime() + 60_000),
        });
        repository.findByOrderId.mockResolvedValue([later, ATTEMPT, OLD]);

        await expect(
          service.dispatch(
            makeInput({ additionalLabel: { reason: 'replacement', replacesShipmentId: OLD.id } }),
          ),
        ).rejects.toMatchObject({ refusal: 'replaced-label-not-found' });
        expect(adapter.generateLabel).not.toHaveBeenCalled();
      });

      it('should keep the replacement link when an ordinary label is bought onto the failed attempt', async () => {
        arrangeRetryReplacement();

        await service.dispatch(makeInput());

        expect(repository.update).toHaveBeenCalledWith(
          ATTEMPT.id,
          expect.objectContaining({ labelReason: 'replacement', replacesShipmentId: OLD.id }),
        );
      });
    });

    describe('retrying a second parcel onto its failed waybill-less row', () => {
      const ATTEMPT = makeShipment({
        id: 'ol_shipment_second_attempt',
        status: 'failed',
        providerShipmentId: null,
        labelReason: 'second-parcel',
        shippingMethod: 'kurier',
        deliveryIntent: 'address',
        sourceDeliveryMethodId: 'allegro-courier',
      });

      beforeEach(() => {
        arrangeAdditional();
        repository.findByOrderId.mockResolvedValue([ATTEMPT, FIRST]);
        repository.findBranchOneByOrderAndConnection.mockResolvedValue(ATTEMPT);
        repository.update.mockImplementation((id, patch) =>
          Promise.resolve(makeShipment({ id, ...patch, parcel: undefined })),
        );
      });

      it('should reuse the failed row and keep it a second parcel', async () => {
        await service.dispatch(makeInput({ additionalLabel: { reason: 'second-parcel' } }));

        expect(repository.create).not.toHaveBeenCalled();
        expect(repository.update).toHaveBeenCalledWith(
          ATTEMPT.id,
          expect.objectContaining({ labelReason: 'second-parcel', replacesShipmentId: null }),
        );
        expect(adapter.generateLabel).toHaveBeenCalledTimes(1);
      });

      it('should adopt a second parcel the failed attempt already bought', async () => {
        const reconciling = {
          ...adapter,
          findShipmentByReference: jest.fn().mockResolvedValue({
            providerShipmentId: 'shipx-lost',
            trackingNumber: null,
          }),
        };
        integrations.getCapabilityAdapter.mockResolvedValue(reconciling);

        await service.dispatch(makeInput({ additionalLabel: { reason: 'second-parcel' } }));

        expect(reconciling.findShipmentByReference).toHaveBeenCalledWith({ reference: ATTEMPT.id });
        expect(reconciling.generateLabel).not.toHaveBeenCalled();
      });
    });
  });
});
