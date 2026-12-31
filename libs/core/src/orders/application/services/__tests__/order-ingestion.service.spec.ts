/**
 * Order Ingestion Service Tests
 *
 * Unit tests for OrderIngestionService. Focus on cursor safety, locking, and enqueue behavior.
 *
 * @module libs/core/src/orders/application/services/__tests__
 */

import type { IBundleDefinitionService } from '@openlinker/core/products';
import type { IOrderChangeService } from '../order-change.service.interface';
import type { IPaymentWritebackService } from '../../interfaces/payment-writeback.service.interface';
import type { IOrderCancellationEffectsService } from '../../interfaces/order-cancellation-effects.service.interface';
import type { IOrderSourceAmendmentEffectsService } from '../../interfaces/order-source-amendment-effects.service.interface';
import { OrderIngestionService } from '../order-ingestion.service';
import { CapabilityNotSupportedException } from '@openlinker/core/integrations';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { OrderSourcePort } from '@openlinker/core/orders';
import type { ISyncCursorsService, SyncJobQueuePort, SyncLockPort } from '@openlinker/core/sync';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type {
  ICustomerIdentityResolverService,
  IOrderCustomerProjectionUpdaterService,
} from '@openlinker/core/customers';
import type { IOrderSyncService } from '../../interfaces/order-sync.service.interface';
import type { IOrderRecordService } from '../../interfaces/order-record.service.interface';
import type { IOrderItemRefResolverService } from '../../interfaces/order-item-ref-resolver.service.interface';
import type { ItemResolutionResult } from '../order-item-ref-resolver.types';
import type { IOrderLifecycleRelayService } from '../../interfaces/order-lifecycle-relay.service.interface';
import type { IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import type { IProductsService, ITaxRateJournalService } from '@openlinker/core/products';
import type { IReservationService } from '@openlinker/core/inventory';
import { AmbiguousReservationPositionError } from '@openlinker/core/inventory';
import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import type {
  FulfillmentBlockReason,
  FulfillmentRouterPort,
  FulfillmentRouterResolverPort,
  IRoutingCommitService,
  RoutingCommitOutcome,
} from '@openlinker/core/fulfillment';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { IncomingOrder } from '../../../domain/types/incoming-order.types';
import { OrderAlreadyOnHoldError } from '../../../domain/exceptions/order-already-on-hold.error';
import { MissingOrderItemMappingError } from '../../../domain/exceptions/missing-order-item-mapping.error';
import { OrderSyncStartUnavailableError } from '../../../domain/exceptions/order-sync-start-unavailable.error';
import { OrderPlacedBeforeSyncStartError } from '../../../domain/exceptions/order-placed-before-sync-start.error';
import { NoOrderDestinationsAvailableException } from '../../../domain/exceptions/no-order-destinations-available.exception';
import type { OrderRecord } from '../../../domain/entities/order-record.entity';

// #2396 — the ONE router-resolution seam. Mocked so the `selected` arm is
// reachable in a unit test; on every real installation it answers `null`, which
// is why the production default below is `null` too and every pre-existing spec
// keeps asserting the pass-through.
// #2408 — the ONE router-resolution seam, now an injected port rather than a
// module function. Mocked so the `selected` arm is reachable in a unit test; on
// every installation that has not adopted OMS routing the real resolver answers
// `null`, which is why the default below is `null` too and every pre-existing
// spec keeps asserting the pass-through.
const resolveRouterMock = jest.fn<Promise<FulfillmentRouterPort | null>, [string]>();
const routerResolver: FulfillmentRouterResolverPort = {
  resolve: resolveRouterMock,
};

describe('OrderIngestionService', () => {
  let service: OrderIngestionService;
  let bundleDefinitions: { findCurrentByVariantIds: jest.Mock; findConfirmedMultipacks: jest.Mock };

  let integrationsService: jest.Mocked<IIntegrationsService>;
  // Only the two methods the SUT actually calls — tight Pick<> mock surface
  // per #718 review.
  let syncCursors: jest.Mocked<Pick<ISyncCursorsService, 'getCursor' | 'advanceCursor' | 'deleteCursor'>>;
  let jobQueue: jest.Mocked<SyncJobQueuePort>;
  let lock: jest.Mocked<SyncLockPort>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let orderSyncService: jest.Mocked<IOrderSyncService>;
  let orderRecordService: jest.Mocked<IOrderRecordService>;
  let orderGifts: { applyGiftRules: jest.Mock };
  let lineAcceptances: { findByOrderId: jest.Mock };
  let orderSource: jest.Mocked<OrderSourcePort>;
  let orderItemRefResolver: jest.Mocked<IOrderItemRefResolverService>;
  let customerIdentityResolver: jest.Mocked<ICustomerIdentityResolverService>;
  let customerProjectionUpdater: jest.Mocked<IOrderCustomerProjectionUpdaterService>;
  let orderLifecycleRelay: jest.Mocked<IOrderLifecycleRelayService>;
  let autoIssueTrigger: jest.Mocked<IAutoIssueTriggerService>;
  let productsService: jest.Mocked<IProductsService>;
  let taxRateJournal: jest.Mocked<ITaxRateJournalService>;
  let reservationService: jest.Mocked<IReservationService>;
  let fulfillmentRouting: jest.Mocked<IFulfillmentRoutingService>;
  // #2396 — the fulfilment intercept's two dependencies. Defaults describe the
  // router-less install every deployment is today: no connection claims A2, so
  // `selectPrimaryFulfillmentRouter` returns `no-claimant` and `route` is never
  // reached. Every pre-existing spec therefore asserts the pass-through.
  let routingCommit: jest.Mocked<IRoutingCommitService>;
  let orderChanges: jest.Mocked<
    Pick<IOrderChangeService, 'findOpenByOrder' | 'confirm' | 'claimApplied' | 'findLatestByTarget'>
  >;
  let connections: jest.Mocked<Pick<ConnectionPort, 'list' | 'get'>>;
  let cancellationEffects: { applyEffects: jest.Mock };
  let sourceAmendmentEffects: { reconcile: jest.Mock; accept: jest.Mock };
  let paymentWriteback: { planAfterSync: jest.Mock };
  let buyerBlocklist: { match: jest.Mock };
  let orderHolds: {
    getOpenHold: jest.Mock;
    listHolds: jest.Mock;
    place: jest.Mock;
    attachBlocklistHits: jest.Mock;
  };
  let bundleDocuments: { resolveForDocuments: jest.Mock };

  const connectionId = 'connection-123';
  const cursorKey = 'allegro.orders.lastEventId';

  beforeEach(() => {
    // The router-less default, restated here because the resolver is now an
    // injected mock rather than a module mock carrying its own default.
    resolveRouterMock.mockReset();
    resolveRouterMock.mockResolvedValue(null);

    orderSource = {
      listOrderFeed: jest.fn(),
      getOrder: jest.fn(),
      updateOfferQuantity: jest.fn(),
    } as unknown as jest.Mocked<OrderSourcePort>;

    integrationsService = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(orderSource),
      getAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    syncCursors = {
      getCursor: jest.fn(),
      advanceCursor: jest.fn(),
      deleteCursor: jest.fn(),
    };

    jobQueue = {
      enqueue: jest.fn(),
      enqueueBulk: jest.fn(),
      enqueueDetailed: jest.fn(),
    } as unknown as jest.Mocked<SyncJobQueuePort>;

    lock = {
      acquire: jest.fn(),
      release: jest.fn(),
      extend: jest.fn(),
    } as unknown as jest.Mocked<SyncLockPort>;

    identifierMapping = {
      getOrCreateInternalId: jest.fn(),
      getInternalId: jest.fn(),
      getExternalIds: jest.fn(),
      createMapping: jest.fn(),
      batchGetOrCreateInternalIds: jest.fn(),
      deleteMapping: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    orderItemRefResolver = {
      resolve: jest.fn(),
      tryResolve: jest.fn(),
    } as unknown as jest.Mocked<IOrderItemRefResolverService>;

    orderSyncService = {
      syncOrder: jest.fn(),
    } as unknown as jest.Mocked<IOrderSyncService>;

    orderRecordService = {
      persistOrder: jest.fn().mockResolvedValue({}),
      // `cancelledAt: null` by default so a mock that doesn't override this
      // return value isn't mistaken for an early-cancellation signal (#2069) —
      // an omitted field would read as `undefined`, which the service treats
      // as "no signal" via `!= null`, but making it explicit here pins that.
      persistIncomingSnapshot: jest.fn().mockResolvedValue({ cancelledAt: null }),
      updateSyncStatus: jest.fn().mockResolvedValue(undefined),
      getOrderRecord: jest.fn(),
      freezeLineExpansion: jest
        .fn()
        .mockImplementation((_id: string, e: unknown) => Promise.resolve(e)),
      notifyOrderReceived: jest.fn().mockResolvedValue(undefined),
      notifyIngestionTransitions: jest.fn().mockResolvedValue(undefined),
      findMany: jest.fn(),
      findByIds: jest.fn(),
      markItemResolutionFailure: jest.fn().mockResolvedValue(undefined),
      markCancelled: jest.fn().mockResolvedValue(undefined),
      recordEarlyCancellationSignal: jest.fn().mockResolvedValue(undefined),
      markSalesDocumentBlock: jest.fn().mockResolvedValue(undefined),
      markFulfillmentBlock: jest.fn().mockResolvedValue(undefined),
      markFulfillmentRoutingSkip: jest.fn().mockResolvedValue(undefined),
      markOmsAttention: jest.fn().mockResolvedValue(undefined),
      listOrderIdsByFulfillmentBlockReasons: jest.fn().mockResolvedValue([]),
      listOrderIdsHeldForVariant: jest.fn(),
      markDestinationRoutingBlock: jest.fn().mockResolvedValue(undefined),
      recordAmendment: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<IOrderRecordService>;

    customerIdentityResolver = {
      resolveCustomerIdentity: jest.fn().mockResolvedValue({
        internalCustomerId: 'ol_customer_test',
        usedEmailFallback: false,
        collisionDetected: false,
      }),
    } as unknown as jest.Mocked<ICustomerIdentityResolverService>;

    customerProjectionUpdater = {
      updateProjectionsForOrder: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<IOrderCustomerProjectionUpdaterService>;

    orderLifecycleRelay = {
      relay: jest.fn().mockResolvedValue({ targets: [] }),
    } as unknown as jest.Mocked<IOrderLifecycleRelayService>;
    autoIssueTrigger = {
      onOrderTransition: jest.fn().mockResolvedValue({ kind: 'none' }),
    } as unknown as jest.Mocked<IAutoIssueTriggerService>;
    // #2054: default to "the catalogue has never been asked", the honest
    // post-deploy state - so these specs assert the pre-tax-rate behaviour.
    productsService = {
      getEffectiveTaxRate: jest.fn().mockResolvedValue({
        code: null,
        countryIso2: null,
        readAt: null,
      }),
      // #3588: default "no variant has a cost".
      getVariantsByIds: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IProductsService>;
    // #2250: the provenance journal. Default resolves to `null` (a repeat
    // observation), which is what `record` returns when nothing changed.
    taxRateJournal = {
      record: jest.fn().mockResolvedValue(null),
      getLatestPerConnection: jest.fn().mockResolvedValue([]),
    };

    // #2344: the advisory reservation ledger. Defaults grant nothing and skip
    // nothing, so every pre-existing spec asserts the pre-reservation behaviour.
    reservationService = {
      reserveForOrder: jest.fn().mockResolvedValue({ granted: [], skipped: [] }),
    } as unknown as jest.Mocked<IReservationService>;
    // #2344: the default topology is `omp_fulfilled` — the marketplace ships —
    // so a hold is recorded diagnostically and subtracted from nothing.
    fulfillmentRouting = {
      resolve: jest.fn().mockResolvedValue({
        processorKind: 'omp_fulfilled',
        processorConnectionId: null,
        source: 'default',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      }),
    } as unknown as jest.Mocked<IFulfillmentRoutingService>;

    routingCommit = {
      route: jest.fn(),
    } as unknown as jest.Mocked<IRoutingCommitService>;
    connections = { list: jest.fn().mockResolvedValue([]), get: jest.fn() };

    orderChanges = {
      findOpenByOrder: jest.fn().mockResolvedValue([]),
      findLatestByTarget: jest.fn().mockResolvedValue(null),
      confirm: jest.fn().mockResolvedValue(true),
      claimApplied: jest.fn().mockResolvedValue(true),
    };
    cancellationEffects = {
      applyEffects: jest.fn().mockResolvedValue({
        cancelledWorkIds: [],
        releasedHoldIds: [],
        correctionProposal: null,
        correctionUnavailableReason: null,
      }),
    };
    bundleDefinitions = {
      findCurrentByVariantIds: jest.fn().mockResolvedValue([]),
      findConfirmedMultipacks: jest.fn().mockResolvedValue([]),
    };
    bundleDocuments = { resolveForDocuments: jest.fn().mockResolvedValue(undefined) };
    lineAcceptances = { findByOrderId: jest.fn().mockResolvedValue([]) };
    orderGifts = {
      applyGiftRules: jest
        .fn()
        .mockImplementation(({ order }: { order: unknown }) =>
          Promise.resolve({ order, outcomes: [] })
        ),
    };
    sourceAmendmentEffects = {
      reconcile: jest.fn().mockResolvedValue({
        outcome: 'nothing-to-do',
        lines: [],
        cause: null,
        closedParcels: [],
      }),
      accept: jest.fn(),
    };
    paymentWriteback = { planAfterSync: jest.fn().mockResolvedValue(undefined) };
    // #3597: nobody is blocklisted and nothing is held unless a test says so.
    buyerBlocklist = { match: jest.fn().mockResolvedValue([]) };
    orderHolds = {
      getOpenHold: jest.fn().mockResolvedValue(null),
      listHolds: jest.fn().mockResolvedValue([]),
      place: jest.fn().mockResolvedValue(undefined),
      attachBlocklistHits: jest.fn().mockResolvedValue(true),
    };
    service = new OrderIngestionService(
      integrationsService,
      syncCursors as unknown as ISyncCursorsService,
      jobQueue,
      lock,
      identifierMapping,
      orderItemRefResolver,
      orderSyncService,
      customerIdentityResolver,
      orderRecordService,
      customerProjectionUpdater,
      orderLifecycleRelay,
      autoIssueTrigger,
      productsService,
      taxRateJournal,
      reservationService,
      fulfillmentRouting,
      routingCommit,
      connections as unknown as ConnectionPort,
      routerResolver,
      orderChanges as unknown as IOrderChangeService,
      cancellationEffects as unknown as IOrderCancellationEffectsService,
      bundleDefinitions as unknown as IBundleDefinitionService,
      bundleDocuments as never,
      sourceAmendmentEffects as unknown as IOrderSourceAmendmentEffectsService,
      paymentWriteback as unknown as IPaymentWritebackService,
      // #3938: no gift rules in these tests unless one overrides the mock.
      orderGifts as never,
      // #4461: no operator line acceptances unless a test seeds one.
      lineAcceptances as never,
      orderHolds as never,
      buyerBlocklist as never
    );
  });

  describe('bundle shares for a destination order', () => {
    const order = {
      id: 'ol_order_1',
      items: [{ id: 'set', price: 90, unitPriceGross: 90, quantity: 1 }],
      totals: { currency: 'PLN' },
    };
    const physical = [
      { id: 'set~c:mug', productId: 'p-mug', parentLineId: 'set' },
      { id: 'set~c:pad', productId: 'p-pad', parentLineId: 'set' },
    ];
    const presentation = {
      byLineId: {
        set: [
          { lineId: 'set~c:mug', variantId: 'v-mug', productId: 'p-mug', name: null, quantity: 1, unitPriceGross: 100 },
          { lineId: 'set~c:pad', variantId: 'v-pad', productId: 'p-pad', name: null, quantity: 1, unitPriceGross: 5 },
        ],
      },
    };
    const withShares = (items: unknown[]): Promise<Array<{ id: string; shareGross?: number }>> =>
      (service as unknown as { withBundleShares: (...a: unknown[]) => Promise<never> }).withBundleShares(
        order,
        items,
        'conn-1'
      );

    it('should re-read the record after the expansion was frozen, so a first-seen order is split too', async () => {
      const reread = { id: 'ol_order_1', bundleLines: [{}] };
      orderRecordService.getOrderRecord.mockResolvedValue(reread as never);
      bundleDocuments.resolveForDocuments.mockResolvedValue(presentation);

      const out = await withShares(physical);

      expect(bundleDocuments.resolveForDocuments).toHaveBeenCalledWith(reread, 'conn-1');
      expect(out.map((i) => i.shareGross)).toEqual([85.72, 4.28]);
    });

    it('should leave the items untouched when the order has no bundle presentation', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({ id: 'ol_order_1' } as never);
      bundleDocuments.resolveForDocuments.mockResolvedValue(undefined);

      const out = await withShares(physical);

      expect(out.every((i) => i.shareGross === undefined)).toBe(true);
    });

    it('should not fail the ingestion when the split cannot be read', async () => {
      orderRecordService.getOrderRecord.mockRejectedValue(new Error('db down'));

      const out = await withShares(physical);

      expect(out).toHaveLength(2);
    });
  });

  describe('advisory reservations (#2344)', () => {
    const externalOrderId = 'checkout-res';
    const reservableIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [
        {
          id: 'line-1',
          productRef: { type: 'variant' as const, externalId: 'ext-v1' },
          quantity: 2,
          price: 10,
        },
      ],
      totals: { subtotal: 20, tax: 0, shipping: 0, total: 20, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    const ambiguityFor = (orderLineIds: string[]) =>
      new AmbiguousReservationPositionError(
        orderLineIds.map((orderLineId) => ({
          orderLineId,
          productId: 'ol_product_1',
          productVariantId: 'ol_variant_1',
          candidateInventoryItemIds: ['inv-1', 'inv-2'],
        }))
      );

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_res');
      orderSource.getOrder.mockResolvedValue(reservableIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: true,
        internalProductId: 'ol_product_1',
        internalVariantId: 'ol_variant_1',
      });
    });

    it('should add the gift lines BEFORE the reservation and reserve them like any line (#3938)', async () => {
      orderGifts.applyGiftRules.mockImplementation(({ order }: { order: { items: unknown[] } }) =>
        Promise.resolve({
          order: {
            ...order,
            items: [
              ...order.items,
              {
                id: 'ol-gift:r1:1',
                productId: 'ol_product_gift',
                variantId: 'ol_variant_gift',
                quantity: 1,
                price: 0,
                gift: { source: 'ol-rule', ruleRef: 'r1' },
              },
            ],
          },
          outcomes: [],
        })
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderGifts.applyGiftRules.mock.invocationCallOrder[0]).toBeLessThan(
        reservationService.reserveForOrder.mock.invocationCallOrder[0]
      );
      expect(orderGifts.applyGiftRules).toHaveBeenCalledWith(
        expect.objectContaining({ isFirstIngestion: true, sourceConnectionId: connectionId })
      );
      const input = reservationService.reserveForOrder.mock.calls[0][0];
      expect(input.lines.map((l: { orderLineId: string }) => l.orderLineId)).toEqual([
        'line-1',
        'ol-gift:r1:1',
      ]);
    });

    it('should allow new gift grants only before the order is frozen, routed or mirrored', async () => {
      await service.syncOrderFromSource(connectionId, externalOrderId);
      expect(orderGifts.applyGiftRules).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowNewGrants: true })
      );

      // A re-ingestion of an order whose lines were frozen (routing follows the freeze).
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        recordStatus: 'ready',
        syncStatus: [],
        lineExpansion: { v: 1, definitions: [] },
      } as unknown as OrderRecord);
      await service.syncOrderFromSource(connectionId, externalOrderId);
      expect(orderGifts.applyGiftRules).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowNewGrants: false })
      );

      // ... or one already mirrored to a destination.
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        recordStatus: 'ready',
        syncStatus: [{ destinationConnectionId: 'dest', status: 'synced' }],
        lineExpansion: null,
      } as unknown as OrderRecord);
      await service.syncOrderFromSource(connectionId, externalOrderId);
      expect(orderGifts.applyGiftRules).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowNewGrants: false })
      );
    });

    it('should stamp the catalogue tax rate on a gift line so a destination that needs one does not refuse the order (#3939)', async () => {
      productsService.getEffectiveTaxRate.mockImplementation((productId: string) =>
        Promise.resolve(
          productId === 'ol_product_gift'
            ? { code: '23', countryIso2: 'PL', readAt: new Date('2026-01-01T00:00:00Z') }
            : { code: null, countryIso2: null, readAt: null }
        )
      );
      orderGifts.applyGiftRules.mockImplementation(({ order }: { order: { items: unknown[] } }) =>
        Promise.resolve({
          order: {
            ...order,
            items: [
              ...order.items,
              {
                id: 'ol-gift:r1:1',
                productId: 'ol_product_gift',
                variantId: 'ol_variant_gift',
                quantity: 1,
                price: 0,
                gift: { source: 'ol-rule', ruleRef: 'r1' },
              },
            ],
          },
          outcomes: [],
        })
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const sent = orderSyncService.syncOrder.mock.calls[0][0].order.items.find(
        (item: { id: string }) => item.id === 'ol-gift:r1:1'
      );
      expect(sent).toMatchObject({ taxRate: '23', taxSource: 'shop', price: 0 });
    });

    it('should reserve the order lines after persistOrder and before destination dispatch', async () => {
      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
      const input = reservationService.reserveForOrder.mock.calls[0][0];
      expect(input.orderRecordId).toBe('ol_order_res');
      expect(input.lines).toEqual([
        expect.objectContaining({
          orderLineId: 'line-1',
          productId: 'ol_product_1',
          productVariantId: 'ol_variant_1',
          quantity: 2,
        }),
      ]);
      expect(orderRecordService.persistOrder.mock.invocationCallOrder[0]).toBeLessThan(
        reservationService.reserveForOrder.mock.invocationCallOrder[0]
      );
      expect(reservationService.reserveForOrder.mock.invocationCallOrder[0]).toBeLessThan(
        orderSyncService.syncOrder.mock.invocationCallOrder[0]
      );
    });

    it('should freeze the expansion and reserve the COMPONENTS of a bundle line (#3607)', async () => {
      const definition = {
        variantId: 'ol_variant_1',
        version: 1,
        components: [
          { variantId: 'ol_variant_a', productId: 'ol_product_a', quantity: 3 },
          { variantId: 'ol_variant_b', productId: 'ol_product_b', quantity: 1 },
        ],
      };
      bundleDefinitions.findCurrentByVariantIds.mockResolvedValue([definition]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.freezeLineExpansion).toHaveBeenCalledWith('ol_order_res', {
        v: 1,
        definitions: [definition],
      });
      expect(orderRecordService.freezeLineExpansion.mock.invocationCallOrder[0]).toBeLessThan(
        reservationService.reserveForOrder.mock.invocationCallOrder[0]
      );
      expect(reservationService.reserveForOrder.mock.calls[0][0].lines).toEqual([
        expect.objectContaining({
          orderLineId: 'line-1~c:ol_variant_a',
          productId: 'ol_product_a',
          productVariantId: 'ol_variant_a',
          quantity: 6,
        }),
        expect.objectContaining({
          orderLineId: 'line-1~c:ol_variant_b',
          productId: 'ol_product_b',
          quantity: 2,
        }),
      ]);
      // The destination mirror keeps the commercial line.
      expect(orderSyncService.syncOrder.mock.calls[0][0].order.items).toEqual([
        expect.objectContaining({ id: 'line-1', variantId: 'ol_variant_1' }),
      ]);
    });

    it('should stamp diagnostic on the omp_fulfilled topology', async () => {
      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
    });

    it('should stamp published when OL executes fulfillment', async () => {
      fulfillmentRouting.resolve.mockResolvedValue({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'carrier-1',
        source: 'rule',
        processorAvailable: true,
        parcelProfile: null,
        providerServiceId: null,
      });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('published');
    });

    it('should stamp diagnostic when the resolved processor is unavailable', async () => {
      // `published` asserts OL executes this order; claiming that over a route
      // OL cannot drive would be false, and the stamp is insert-only.
      fulfillmentRouting.resolve.mockResolvedValue({
        processorKind: 'ol_managed_carrier',
        processorConnectionId: 'carrier-1',
        source: 'rule',
        processorAvailable: false,
        parcelProfile: null,
        providerServiceId: null,
      });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
    });

    it('should stamp diagnostic — never published — when routing cannot be resolved', async () => {
      fulfillmentRouting.resolve.mockRejectedValue(new Error('routing store unreachable'));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
    });

    it('should not fail ingestion when the reservation throws', async () => {
      // An advisory hold must never cost a paid order.
      reservationService.reserveForOrder.mockRejectedValue(
        new Error('insufficient available-to-promise')
      );

      const results = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(results).toEqual([]);
      expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
    });

    it('should skip the retry entirely when every line was ambiguous', async () => {
      // One line, and it is the ambiguous one — so there is nothing left to
      // claim and no empty second call is issued.
      reservationService.reserveForOrder.mockRejectedValueOnce(ambiguityFor(['line-1']));

      const results = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(results).toEqual([]);
      expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
    });

    it("should retry once with only the unambiguous lines rather than losing the order's holds", async () => {
      orderSource.getOrder.mockResolvedValue({
        ...reservableIncoming,
        items: [reservableIncoming.items[0], { ...reservableIncoming.items[0], id: 'line-2' }],
      });
      reservationService.reserveForOrder
        .mockRejectedValueOnce(ambiguityFor(['line-1']))
        .mockResolvedValue({ granted: [], skipped: [] });

      const results = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(results).toEqual([]);
      expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(2);
      expect(reservationService.reserveForOrder.mock.calls[1][0].lines).toEqual([
        expect.objectContaining({ orderLineId: 'line-2' }),
      ]);
    });

    it('should not fail ingestion when the retry itself throws', async () => {
      // The retry is single-pass by construction: a second refusal falls into
      // the outer catch rather than looping.
      orderSource.getOrder.mockResolvedValue({
        ...reservableIncoming,
        items: [reservableIncoming.items[0], { ...reservableIncoming.items[0], id: 'line-2' }],
      });
      reservationService.reserveForOrder
        .mockRejectedValueOnce(ambiguityFor(['line-1']))
        .mockRejectedValueOnce(new Error('insufficient available-to-promise'));

      const results = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(results).toEqual([]);
      expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(2);
      expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
    });

    it('should record no hold when the kill switch is off', async () => {
      const previous = process.env.OL_RESERVATIONS_ENABLED;
      process.env.OL_RESERVATIONS_ENABLED = 'false';
      try {
        const results = await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(results).toEqual([]);
        expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
        // Ingestion is otherwise byte-identical to its pre-#2344 behaviour.
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      } finally {
        if (previous === undefined) delete process.env.OL_RESERVATIONS_ENABLED;
        else process.env.OL_RESERVATIONS_ENABLED = previous;
      }
    });

    it('should not reserve for an order that arrived already cancelled', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...reservableIncoming,
        status: 'cancelled',
      });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
    });

    // #2069 review — the exact race the early-cancellation signal exists for:
    // the source's order RESOURCE still reports the pre-cancel status when
    // `getOrder` runs (the event journal that produced the signal leads the
    // resource), so `incoming.status` alone must not be trusted once
    // `persistIncomingSnapshot` reports a consumed signal via `cancelledAt`.
    it('should not reserve, and should enqueue stock-restore, when the incoming status still lags a consumed early-cancellation signal', async () => {
      orderSource.getOrder.mockResolvedValue(reservableIncoming); // status still 'BOUGHT'
      orderRecordService.persistIncomingSnapshot.mockResolvedValue({
        cancelledAt: new Date('2026-08-01T10:00:00.000Z'),
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'marketplace.offer.stockRestore',
          payload: expect.objectContaining({ internalOrderId: 'ol_order_res' }),
        })
      );
    });

    // #2069 re-review — the residue found in the fix above: on the poll AFTER
    // the one that consumed the signal, `persistIncomingSnapshot` no longer
    // has anything to consume, so it returns `upsert()`'s own return value
    // (`fromRawRow` resets every column outside its write set, and
    // `cancelledAt` is deliberately outside it) — `cancelledAt: null` here,
    // even though the row IS cancelled. Without also reading the
    // pre-persist `existing` record loaded via `getOrderRecord`, this poll
    // would silently regress to the original defect.
    it('should not reserve, and should enqueue stock-restore, on a poll AFTER the signal was already consumed', async () => {
      orderSource.getOrder.mockResolvedValue(reservableIncoming); // status still 'BOUGHT'
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        cancelledAt: new Date('2026-08-01T10:00:00.000Z'),
        orderSnapshot: { status: 'BOUGHT' },
      } as unknown as OrderRecord);
      orderRecordService.persistIncomingSnapshot.mockResolvedValue({
        cancelledAt: null,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'marketplace.offer.stockRestore',
          payload: expect.objectContaining({ internalOrderId: 'ol_order_res' }),
        })
      );
    });
  });

  describe('auto-issue trigger (OL #1120)', () => {
    const externalOrderId = 'checkout-1';
    const baseIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_test');
      orderSource.getOrder.mockResolvedValue(baseIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
    });

    it("should plan the payment writeback with this run's results after the sync settled (#3963)", async () => {
      const results = [
        {
          destinationConnectionId: 'dest-1',
          status: 'success' as const,
          orderRef: { orderId: '1027' },
          created: false,
        },
      ];
      orderSyncService.syncOrder.mockResolvedValue(results);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-42');

      expect(paymentWriteback.planAfterSync).toHaveBeenCalledTimes(1);
      expect(paymentWriteback.planAfterSync).toHaveBeenCalledWith(
        expect.objectContaining({
          order: expect.objectContaining({ id: 'ol_order_test' }),
          sourceConnectionId: connectionId,
          results,
        })
      );
      expect(orderSyncService.syncOrder.mock.invocationCallOrder[0]).toBeLessThan(
        paymentWriteback.planAfterSync.mock.invocationCallOrder[0]
      );
    });

    it('calls onOrderTransition at the terminal path with the in-scope sourceEventId as the 3rd arg', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-42');

      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      const [order, srcConn, evt] = autoIssueTrigger.onOrderTransition.mock.calls[0];
      expect(order).toEqual(expect.objectContaining({ id: 'ol_order_test' }));
      expect(srcConn).toBe(connectionId);
      expect(evt).toBe('evt-42');
      // Fires only after destination status is settled.
      expect(orderSyncService.syncOrder.mock.invocationCallOrder[0]).toBeLessThan(
        autoIssueTrigger.onOrderTransition.mock.invocationCallOrder[0]
      );
    });

    it('passes the just-persisted buyerTaxId as the 5th arg (#3187, ADR-073 decision 1)', async () => {
      // Read from `persisted`, NEVER `existing` (unlike `taxRateEra`, which is
      // deliberately pre-persist): `buyerTaxId` is computed fresh by
      // `persistOrder` from THIS transition's order, so a first-seen order
      // (`existing === null`) must still carry its correct value here.
      orderRecordService.persistOrder.mockResolvedValueOnce({
        buyerTaxId: '5213796333',
      } as never);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const call = autoIssueTrigger.onOrderTransition.mock.calls[0];
      expect(call[4]).toBe('5213796333');
    });

    it('swallows a thrown onOrderTransition failure — order sync still returns results — with a PII-safe log', async () => {
      const warnSpy = jest
        .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
        .mockImplementation(() => undefined);
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockRejectedValueOnce(
        new Error('issuance exploded for buyer Jan Kowalski')
      );

      const results = await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-7');

      expect(results).toEqual([]);
      const logged = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).not.toContain('Jan Kowalski');
      expect(logged).not.toContain('correlationId');
      expect(logged).toContain('evt-7');
      warnSpy.mockRestore();
    });

    it('a destination-echo re-read returns [] and does NOT call onOrderTransition', async () => {
      orderRecordService.getOrderRecord.mockResolvedValueOnce({
        sourceConnectionId: 'other-connection',
      } as never);

      const results = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(results).toEqual([]);
      expect(autoIssueTrigger.onOrderTransition).not.toHaveBeenCalled();
    });

    // #2100 (ADR-041 decision 11): the trigger REPORTS a block, this service WRITES
    // it. That split is what keeps the trigger's one-way edge (F3) intact.
    const block = {
      reason: 'unresolved-routing',
      unresolvedReason: 'ambiguous-connection-no-primary',
      detail: '2 invoicing connections, none marked primary',
    } as const;

    it('persists the block the trigger reported', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({ kind: 'blocked', block });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-9');

      expect(orderRecordService.markSalesDocumentBlock).toHaveBeenCalledWith(
        'ol_order_test',
        block,
        { action: 'set', matchedRuleId: null }
      );
    });

    it('writes null through on `none` — the level-triggered clear', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({ kind: 'none' });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-10');

      // Skipping this write would make a once-persisted badge permanent. The
      // no-op case is suppressed in the repository's WHERE clause, not here —
      // a caller-side comparison would have to trust a record read before the
      // destination round-trip, and a concurrent clear could make a genuinely
      // new answer look unchanged.
      expect(orderRecordService.markSalesDocumentBlock).toHaveBeenCalledWith(
        'ol_order_test',
        null,
        {
          action: 'set',
          matchedRuleId: null,
        }
      );
    });

    it('threads the matched rule id through on `none` (#3186)', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({
        kind: 'none',
        matchedRuleId: 'rule-1',
      });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-11');

      // The gate is the ONE caller that re-decides the rule, so it always says
      // `set` — never `preserve` (#3186 review), or a deleted rule would outlive
      // the decision it produced.
      expect(orderRecordService.markSalesDocumentBlock).toHaveBeenCalledWith(
        'ol_order_test',
        null,
        { action: 'set', matchedRuleId: 'rule-1' }
      );
    });

    it('writes NOTHING on `indeterminate` — the gate could not tell, so the reason stands', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({ kind: 'indeterminate' });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-13');

      // Erasing a true reason and replacing it with nothing is the silent decline
      // ADR-041 §54 forbids — worse than leaving a possibly-stale one.
      expect(orderRecordService.markSalesDocumentBlock).not.toHaveBeenCalled();
    });

    it('swallows a failed block write with its OWN message — the order pipeline still succeeds', async () => {
      const warnSpy = jest
        .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
        .mockImplementation(() => undefined);
      orderSyncService.syncOrder.mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({
        kind: 'blocked',
        block: { reason: 'trigger-model-manual' },
      });
      orderRecordService.markSalesDocumentBlock.mockRejectedValueOnce(new Error('db down'));

      const results = await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-11');

      // A lost write self-heals on the next transition; a thrown one would not.
      expect(results).toEqual([]);
      const logged = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
      // A persistence failure is not a trigger failure — reporting it as one would
      // send the next reader to the wrong service.
      expect(logged).toContain('Failed to persist the sales-document block outcome');
      expect(logged).not.toContain('Auto-issue trigger failed');
      warnSpy.mockRestore();
    });
  });

  describe('syncFromMarketplace', () => {
    it('skips when lock cannot be acquired', async () => {
      lock.acquire.mockResolvedValueOnce(null);

      const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

      expect(result.skippedDueToLock).toBe(true);
      expect(syncCursors.getCursor).not.toHaveBeenCalled();
      expect(jobQueue.enqueueBulk).not.toHaveBeenCalled();
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('commits cursor only after enqueueBulk succeeds', async () => {
      lock.acquire.mockResolvedValueOnce('token-1');
      lock.release.mockResolvedValueOnce(true);

      syncCursors.getCursor.mockResolvedValueOnce('event-100');
      orderSource.listOrderFeed.mockResolvedValueOnce({
        items: [
          {
            externalOrderId: 'checkout-1',
            eventType: 'updated',
            occurredAt: '2024-01-01T00:00:00Z',
            eventKey: 'event-101',
          },
        ],
        nextCursor: 'event-101',
      });

      jobQueue.enqueueBulk.mockResolvedValueOnce([]);

      const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

      expect(result.committed).toBe(true);
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(connectionId, cursorKey, 'event-101');
      expect(jobQueue.enqueueBulk).toHaveBeenCalledWith([
        expect.objectContaining({
          type: 'marketplace.order.sync',
          connectionId,
          payload: expect.objectContaining({
            externalOrderId: 'checkout-1',
            eventKey: 'event-101',
          }),
          options: { dedupeKey: `marketplace:${connectionId}:order:event-101` },
        }),
      ]);
    });

    describe('newest-first history import (#4228)', () => {
      const seededKey = `${cursorKey}.seededAt`;
      let headCursor: jest.Mock;
      let listOrdersInWindow: jest.Mock;

      beforeEach(() => {
        lock.acquire.mockResolvedValue('token-1');
        lock.release.mockResolvedValue(true);
        headCursor = jest.fn().mockResolvedValue('event-900');
        listOrdersInWindow = jest.fn().mockResolvedValue({ items: [], nextCursor: null, done: true });
        (orderSource as unknown as { headCursor: jest.Mock }).headCursor = headCursor;
        (orderSource as unknown as { listOrdersInWindow: jest.Mock }).listOrdersInWindow =
          listOrdersInWindow;
        syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
          Promise.resolve(key === 'orders.syncStart' ? '{"mode":"all","order":"newest-first"}' : null)
        );
        jobQueue.enqueueDetailed.mockResolvedValue({ jobId: 'j1', isExisting: false });
      });

      it('should seed the live feed at the head and enqueue the first import page before the marker', async () => {
        const calls: string[] = [];
        jobQueue.enqueueDetailed.mockImplementation(() => {
          calls.push('enqueue');
          return Promise.resolve({ jobId: 'j1', isExisting: false });
        });
        syncCursors.advanceCursor.mockImplementation((_c: string, key: string) => {
          calls.push(`advance:${key}`);
          return Promise.resolve();
        });

        const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(calls).toEqual([
          'enqueue',
          `advance:${cursorKey}`,
          `advance:${seededKey}`,
          'advance:orders.syncStarted',
        ]);
        expect(jobQueue.enqueueDetailed).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'marketplace.orders.import',
            payload: expect.objectContaining({ direction: 'newest-first', cursor: null, page: 1 }),
          })
        );
        expect(result.nextCursor).toBe('event-900');
        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.syncStart');
      });

      it('should carry the chosen start date into the import window', async () => {
        syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
          Promise.resolve(
            key === 'orders.syncStart'
              ? '{"mode":"from","from":"2026-10-01","order":"newest-first"}'
              : null
          )
        );

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(jobQueue.enqueueDetailed).toHaveBeenCalledWith(
          expect.objectContaining({ payload: expect.objectContaining({ from: '2026-10-01' }) })
        );
        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          connectionId,
          'orders.placedFrom',
          '2026-09-30T10:00:00.000Z'
        );
      });

      it('should start no import and read the live feed from the beginning when the head is empty', async () => {
        headCursor.mockResolvedValue(null);
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(jobQueue.enqueueDetailed).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          connectionId,
          seededKey,
          expect.any(String)
        );
        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.syncStart');
        expect(orderSource.listOrderFeed).toHaveBeenCalledWith(
          expect.objectContaining({ fromCursor: null })
        );
      });

      it('should mint a different run id for every seed when the head is unchanged', async () => {
        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });
        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        const runIds = jobQueue.enqueueDetailed.mock.calls.map(
          ([request]) => (request.payload as { runId: string }).runId
        );
        expect(runIds).toHaveLength(2);
        expect(runIds[0]).not.toBe(runIds[1]);
        expect(runIds[0]).toMatch(/^start:.+:event-900:[a-z0-9]+$/);
      });

      it('should throw when the first import page was swallowed by an existing key', async () => {
        jobQueue.enqueueDetailed.mockResolvedValue({ jobId: 'j1', isExisting: true });

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toThrow(
          /first page of the order import was not queued/
        );
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
        expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
      });

      it('should leave the intent untouched when the pre-flight window read refuses', async () => {
        listOrdersInWindow.mockRejectedValue(new OrderSyncStartUnavailableError('no read_all_orders'));

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toBeInstanceOf(
          OrderSyncStartUnavailableError
        );
        expect(listOrdersInWindow).toHaveBeenCalledWith(
          expect.objectContaining({ direction: 'newest-first', cursor: null, limit: 1 })
        );
        expect(jobQueue.enqueueDetailed).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
        expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
      });

      it('should refuse with a typed error when the adapter cannot read a window', async () => {
        delete (orderSource as unknown as { listOrdersInWindow?: jest.Mock }).listOrdersInWindow;

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toBeInstanceOf(
          OrderSyncStartUnavailableError
        );
        expect(jobQueue.enqueueDetailed).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      });
    });

    describe('importOrderWindow (#4228)', () => {
      let listOrdersInWindow: jest.Mock;
      const payload = {
        schemaVersion: 1 as const,
        runId: 'run-1',
        from: '2026-10-01',
        direction: 'newest-first' as const,
        cursor: null,
        page: 1,
      };

      beforeEach(() => {
        lock.acquire.mockResolvedValue('token-1');
        lock.release.mockResolvedValue(true);
        jobQueue.enqueueBulk.mockResolvedValue([]);
        listOrdersInWindow = jest.fn();
        (orderSource as unknown as { listOrdersInWindow: jest.Mock }).listOrdersInWindow =
          listOrdersInWindow;
      });

      it('should enqueue the orders and the next page, sharing the live feed dedupe key', async () => {
        listOrdersInWindow.mockResolvedValue({
          items: [
            {
              externalOrderId: '7',
              eventType: 'created',
              occurredAt: '2026-10-02T00:00:00.000Z',
              eventKey: '7:2026-10-02 00:00:00:created',
            },
          ],
          nextCursor: 'id:7',
          done: false,
        });

        const result = await service.importOrderWindow(connectionId, payload);

        expect(listOrdersInWindow).toHaveBeenCalledWith(
          expect.objectContaining({ from: '2026-10-01', direction: 'newest-first', cursor: null })
        );
        expect(jobQueue.enqueueBulk).toHaveBeenNthCalledWith(1, [
          expect.objectContaining({
            type: 'marketplace.order.sync',
            options: {
              dedupeKey: `marketplace:${connectionId}:order:7:2026-10-02 00:00:00:created`,
            },
          }),
        ]);
        expect(jobQueue.enqueueBulk).toHaveBeenNthCalledWith(2, [
          expect.objectContaining({
            type: 'marketplace.orders.import',
            payload: expect.objectContaining({ cursor: 'id:7', page: 2, runId: 'run-1' }),
            options: { dedupeKey: `marketplace:${connectionId}:orders-import:run-1:2` },
          }),
        ]);
        expect(result).toEqual({ fetched: 1, enqueued: 1, done: false, skippedDueToLock: false });
      });

      it('should end the chain on the last page and never touch the live cursor', async () => {
        listOrdersInWindow.mockResolvedValue({ items: [], nextCursor: null, done: true });

        const result = await service.importOrderWindow(connectionId, payload);

        expect(result.done).toBe(true);
        expect(jobQueue.enqueueBulk).toHaveBeenCalledTimes(1);
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
        expect(syncCursors.getCursor).not.toHaveBeenCalled();
      });

      it('should report a held lock so the caller retries instead of dropping the chain', async () => {
        lock.acquire.mockResolvedValue(null);

        const result = await service.importOrderWindow(connectionId, payload);

        expect(result.skippedDueToLock).toBe(true);
        expect(listOrdersInWindow).not.toHaveBeenCalled();
      });

      it('should stop with a business failure when the shop answers the same page twice', async () => {
        listOrdersInWindow.mockResolvedValue({ items: [], nextCursor: 'id:7', done: false });

        await expect(
          service.importOrderWindow(connectionId, { ...payload, cursor: 'id:7', page: 2 })
        ).rejects.toThrow('same page of orders twice');
        expect(jobQueue.enqueueBulk).toHaveBeenCalledTimes(1);
      });

      it('should stop a chain that runs past the page ceiling without reading the shop', async () => {
        await expect(
          service.importOrderWindow(connectionId, { ...payload, page: 2001 })
        ).rejects.toThrow('passed 2000 pages');
        expect(listOrdersInWindow).not.toHaveBeenCalled();
        expect(lock.acquire).not.toHaveBeenCalled();
      });

      it('should refuse a range whose end is before its start or that is not a date', async () => {
        await expect(
          service.importOrderWindow(connectionId, { ...payload, from: '2026-10-05', to: '2026-10-01' })
        ).rejects.toThrow('not valid');
        await expect(
          service.importOrderWindow(connectionId, { ...payload, from: 'garbage' })
        ).rejects.toThrow('not valid');
        expect(listOrdersInWindow).not.toHaveBeenCalled();
      });

      it('should not enqueue the next page when enqueueing the orders fails', async () => {
        listOrdersInWindow.mockResolvedValue({ items: [], nextCursor: 'id:7', done: false });
        jobQueue.enqueueBulk.mockRejectedValueOnce(new Error('queue down'));

        await expect(service.importOrderWindow(connectionId, payload)).rejects.toThrow('queue down');
        expect(jobQueue.enqueueBulk).toHaveBeenCalledTimes(1);
      });
    });

    describe('first-poll seeding (#4228)', () => {
      const seededKey = `${cursorKey}.seededAt`;
      let headCursor: jest.Mock;

      beforeEach(() => {
        lock.acquire.mockResolvedValue('token-1');
        lock.release.mockResolvedValue(true);
        headCursor = jest.fn();
        (orderSource as unknown as { headCursor: jest.Mock }).headCursor = headCursor;
        // A connection created after #4228 always carries an intent; absence is a legacy one.
        syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
          Promise.resolve(key === 'orders.syncStart' ? '{"mode":"now"}' : null)
        );
      });

      it('should seed the cursor at the head and enqueue nothing on the first poll', async () => {
        headCursor.mockResolvedValue('event-900');

        const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        expect(jobQueue.enqueueBulk).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(connectionId, cursorKey, 'event-900');
        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          connectionId,
          seededKey,
          expect.any(String)
        );
        expect(result).toEqual({
          fetched: 0,
          enqueued: 0,
          nextCursor: 'event-900',
          committed: true,
          skippedDueToLock: false,
        });
        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.syncStart');
      });

      it('should keep the applied start, since the intent row is deleted right after', async () => {
        headCursor.mockResolvedValue('event-900');

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          connectionId,
          'orders.syncStarted',
          expect.stringContaining('"mode":"now"')
        );
      });

      it('should write the marker before deleting the intent so a crash in between only re-seeds', async () => {
        headCursor.mockResolvedValue('event-900');
        const order: string[] = [];
        syncCursors.advanceCursor.mockImplementation((_c: string, key: string) => {
          order.push(`advance:${key}`);
          return Promise.resolve();
        });
        syncCursors.deleteCursor.mockImplementation(() => {
          order.push('delete');
          return Promise.resolve();
        });

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(order).toEqual([
          'advance:orders.placedFrom',
          `advance:${cursorKey}`,
          `advance:${seededKey}`,
          'advance:orders.syncStarted',
          'delete',
        ]);
      });

      it('should set the floor "orders placed from" to the moment the head was read (#4776)', async () => {
        headCursor.mockResolvedValue('event-900');
        const before = Date.now();

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        const floorCall = syncCursors.advanceCursor.mock.calls.find(
          ([, key]) => key === 'orders.placedFrom'
        );
        expect(floorCall).toBeDefined();
        const floor = new Date(floorCall?.[2] as string).getTime();
        expect(floor).toBeGreaterThanOrEqual(before);
        expect(floor).toBeLessThanOrEqual(Date.now());
      });

      it('should not seed when the floor cannot be written, so the poll retries with the intent (#4776)', async () => {
        headCursor.mockResolvedValue('event-900');
        syncCursors.advanceCursor.mockImplementation((_c: string, key: string) =>
          key === 'orders.placedFrom' ? Promise.reject(new Error('db down')) : Promise.resolve()
        );

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toThrow(
          'db down'
        );

        expect(syncCursors.advanceCursor).not.toHaveBeenCalledWith(
          connectionId,
          cursorKey,
          expect.anything()
        );
        expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
      });

      it('should remove the floor when the source has no orders, since every order is read (#4776)', async () => {
        headCursor.mockResolvedValue(null);
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.placedFrom');
        expect(syncCursors.advanceCursor).not.toHaveBeenCalledWith(
          connectionId,
          'orders.placedFrom',
          expect.anything()
        );
      });

      it('should keep reading history, seeding nothing, for a legacy connection with no intent', async () => {
        syncCursors.getCursor.mockResolvedValue(null);
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(headCursor).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
        expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
        expect(orderSource.listOrderFeed).toHaveBeenCalledWith(
          expect.objectContaining({ fromCursor: null })
        );
      });

      it('should poll normally when the seeded marker already exists', async () => {
        syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
          Promise.resolve(key === seededKey ? '2026-01-01T00:00:00.000Z' : null)
        );
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(headCursor).not.toHaveBeenCalled();
        expect(orderSource.listOrderFeed).toHaveBeenCalled();
      });

      it('should propagate the error and commit nothing when the head read fails', async () => {
        headCursor.mockRejectedValue(new Error('head failed'));

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toThrow(
          'head failed'
        );

        expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      });

      it('should mark the start applied and read the feed from the beginning when the source has no orders', async () => {
        headCursor.mockResolvedValue(null);
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
          connectionId,
          seededKey,
          expect.any(String)
        );
        expect(syncCursors.advanceCursor).not.toHaveBeenCalledWith(
          connectionId,
          cursorKey,
          expect.anything()
        );
        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.syncStart');
        expect(orderSource.listOrderFeed).toHaveBeenCalledWith(
          expect.objectContaining({ fromCursor: null })
        );
      });

      it('should treat a blank head like an empty source when seeding', async () => {
        headCursor.mockResolvedValue('  ');
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.syncStart');
        expect(orderSource.listOrderFeed).toHaveBeenCalledWith(
          expect.objectContaining({ fromCursor: null })
        );
      });

      it('should not seed when the connection already has a cursor', async () => {
        syncCursors.getCursor.mockResolvedValue('event-100');
        orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
        jobQueue.enqueueBulk.mockResolvedValue([]);

        await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

        expect(headCursor).not.toHaveBeenCalled();
        expect(orderSource.listOrderFeed).toHaveBeenCalled();
      });

      it('should refuse with a typed error when the adapter cannot find the head', async () => {
        delete (orderSource as unknown as { headCursor?: jest.Mock }).headCursor;

        await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toBeInstanceOf(
          OrderSyncStartUnavailableError
        );
        expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
      });

      describe('the operator start choice', () => {
        const intentKey = 'orders.syncStart';
        let cursorForDate: jest.Mock;

        const withIntent = (raw: string | null): void => {
          syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
            Promise.resolve(key === intentKey ? raw : null)
          );
        };

        beforeEach(() => {
          cursorForDate = jest.fn();
          (orderSource as unknown as { cursorForDate: jest.Mock }).cursorForDate = cursorForDate;
          headCursor.mockResolvedValue('event-900');
          orderSource.listOrderFeed.mockResolvedValue({ items: [], nextCursor: null });
          jobQueue.enqueueBulk.mockResolvedValue([]);
        });

        it('should seed at the head when the intent says now', async () => {
          withIntent('{"mode":"now"}');

          await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

          expect(headCursor).toHaveBeenCalled();
          expect(cursorForDate).not.toHaveBeenCalled();
          expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        });

        it('should read the whole history and write only the marker when the intent says all', async () => {
          withIntent('{"mode":"all"}');

          await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

          expect(headCursor).not.toHaveBeenCalled();
          // The marker, and the record of the start that was applied; never the feed cursor.
          expect(syncCursors.advanceCursor).toHaveBeenCalledTimes(2);
          expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
            connectionId,
            seededKey,
            expect.any(String)
          );
          expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
            connectionId,
            'orders.syncStarted',
            expect.stringContaining('"mode":"all"')
          );
          expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, intentKey);
          // Every order is asked for, so no floor holds any back (#4776).
          expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, 'orders.placedFrom');
          expect(orderSource.listOrderFeed).toHaveBeenCalledWith(
            expect.objectContaining({ fromCursor: null })
          );
        });

        it('should commit the date cursor and enqueue nothing when the intent says from', async () => {
          withIntent('{"mode":"from","from":"2026-10-01"}');
          cursorForDate.mockResolvedValue('2026-10-01 00:00:00|0');

          const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

          expect(cursorForDate).toHaveBeenCalledWith('2026-10-01');
          expect(headCursor).not.toHaveBeenCalled();
          expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
          expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
            connectionId,
            cursorKey,
            '2026-10-01 00:00:00|0'
          );
          expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
            connectionId,
            seededKey,
            expect.any(String)
          );
          expect(syncCursors.deleteCursor).toHaveBeenCalledWith(connectionId, intentKey);
          // The first instant of the day anywhere (UTC+14), so the floor never
          // hides an order the date read itself takes in (#4776).
          expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
            connectionId,
            'orders.placedFrom',
            '2026-09-30T10:00:00.000Z'
          );
          expect(result.committed).toBe(true);
        });

        it('should let a typed unavailable error from the adapter propagate untouched', async () => {
          withIntent('{"mode":"from","from":"2026-10-01"}');
          cursorForDate.mockRejectedValue(new OrderSyncStartUnavailableError('shop refuses'));

          await expect(
            service.ingestOrders(connectionId, { cursorKey, limit: 10 })
          ).rejects.toBeInstanceOf(OrderSyncStartUnavailableError);
          expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
        });

        it('should throw and commit nothing when from is chosen but the adapter cannot do dates', async () => {
          withIntent('{"mode":"from","from":"2026-10-01"}');
          delete (orderSource as unknown as { cursorForDate?: jest.Mock }).cursorForDate;

          await expect(
            service.ingestOrders(connectionId, { cursorKey, limit: 10 })
          ).rejects.toThrow(OrderSyncStartUnavailableError);

          expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
          expect(syncCursors.deleteCursor).not.toHaveBeenCalled();
          expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        });

        it('should propagate a failed date lookup without committing', async () => {
          withIntent('{"mode":"from","from":"2026-10-01"}');
          cursorForDate.mockRejectedValue(new Error('no date'));

          await expect(
            service.ingestOrders(connectionId, { cursorKey, limit: 10 })
          ).rejects.toThrow('no date');

          expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
        });

        it('should start from now when the stored intent is unreadable', async () => {
          withIntent('garbage');

          await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

          expect(headCursor).toHaveBeenCalled();
          expect(orderSource.listOrderFeed).not.toHaveBeenCalled();
        });

        it('should ignore the intent once the seeded marker exists', async () => {
          syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
            Promise.resolve(
              key === seededKey ? '2026-01-01T00:00:00.000Z' : key === intentKey ? '{"mode":"all"}' : null
            )
          );

          await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

          expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
          expect(orderSource.listOrderFeed).toHaveBeenCalled();
        });
      });
    });

    it('does not commit cursor when enqueueBulk fails', async () => {
      lock.acquire.mockResolvedValueOnce('token-1');
      lock.release.mockResolvedValueOnce(true);

      syncCursors.getCursor.mockResolvedValueOnce('event-100');
      orderSource.listOrderFeed.mockResolvedValueOnce({
        items: [
          {
            externalOrderId: 'checkout-1',
            eventType: 'updated',
            occurredAt: '2024-01-01T00:00:00Z',
            eventKey: 'event-101',
          },
        ],
        nextCursor: 'event-101',
      });

      jobQueue.enqueueBulk.mockRejectedValueOnce(new Error('enqueue failed'));

      await expect(service.ingestOrders(connectionId, { cursorKey, limit: 10 })).rejects.toThrow(
        'enqueue failed'
      );

      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('does not commit cursor when adapter returns a regressing cursor', async () => {
      lock.acquire.mockResolvedValueOnce('token-1');
      lock.release.mockResolvedValueOnce(true);

      syncCursors.getCursor.mockResolvedValueOnce('200');
      orderSource.listOrderFeed.mockResolvedValueOnce({
        items: [
          {
            externalOrderId: 'checkout-1',
            eventType: 'updated',
            occurredAt: '2024-01-01T00:00:00Z',
            eventKey: '201',
          },
        ],
        nextCursor: '100',
      });

      jobQueue.enqueueBulk.mockResolvedValueOnce([]);

      const result = await service.ingestOrders(connectionId, { cursorKey, limit: 10 });

      expect(result.committed).toBe(false);
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    const feedWithCursor = (nextCursor: string) => ({
      items: [
        {
          externalOrderId: 'order-1',
          eventType: 'updated' as const,
          occurredAt: '2026-01-15T10:30:00Z',
          eventKey: 'event-1',
        },
      ],
      nextCursor,
    });

    const ingestWithCursors = async (fromCursor: string, nextCursor: string) => {
      lock.acquire.mockResolvedValueOnce('token-1');
      lock.release.mockResolvedValueOnce(true);
      syncCursors.getCursor.mockResolvedValueOnce(fromCursor);
      orderSource.listOrderFeed.mockResolvedValueOnce(feedWithCursor(nextCursor));
      jobQueue.enqueueBulk.mockResolvedValueOnce([]);
      return service.ingestOrders(connectionId, { cursorKey, limit: 10 });
    };

    it('does not commit when a timestamp watermark cursor moves backwards', async () => {
      const result = await ingestWithCursors('2026-01-15T10:30:00Z', '2026-01-15T09:30:00Z');

      expect(result.committed).toBe(false);
      expect(syncCursors.advanceCursor).not.toHaveBeenCalled();
    });

    it('commits when a timestamp watermark cursor moves forward', async () => {
      const result = await ingestWithCursors('2026-01-15T09:30:00Z', '2026-01-15T10:30:00Z');

      expect(result.committed).toBe(true);
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        connectionId,
        cursorKey,
        '2026-01-15T10:30:00Z'
      );
    });

    it('commits when a naive wall-clock watermark cursor moves forward', async () => {
      const result = await ingestWithCursors('2026-01-15 09:30:00', '2026-01-15 10:30:00');

      expect(result.committed).toBe(true);
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        connectionId,
        cursorKey,
        '2026-01-15 10:30:00'
      );
    });

    it('commits an opaque cursor core cannot order rather than wedging ingestion', async () => {
      // A base64 event id that sorts backwards as text. Blocking here would halt
      // this connection permanently on a legitimate forward move.
      const result = await ingestWithCursors('ZXZlbnQtMjAw', 'ZXZlbnQtMTAw');

      expect(result.committed).toBe(true);
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(
        connectionId,
        cursorKey,
        'ZXZlbnQtMTAw'
      );
    });

    it('commits a shorter numeric cursor that is lexicographically larger', async () => {
      const result = await ingestWithCursors('99', '100');

      expect(result.committed).toBe(true);
      expect(syncCursors.advanceCursor).toHaveBeenCalledWith(connectionId, cursorKey, '100');
    });

    it('warns once per connection and cursor key about an unorderable cursor shape', async () => {
      const warn = jest.spyOn(service['logger'], 'warn');

      await ingestWithCursors('ZXZlbnQtMjAw', 'ZXZlbnQtMTAw');
      await ingestWithCursors('ZXZlbnQtMTAw', 'ZXZlbnQtMzAw');

      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });

  describe('syncOrderFromMarketplace – order record persistence', () => {
    const externalOrderId = 'checkout-1';

    const baseIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_test');
      orderSource.getOrder.mockResolvedValue(baseIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
    });

    it('should call persistIncomingSnapshot before item resolution, then persistOrder before syncOrder', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        baseIncoming,
        'ol_order_test',
        null,
        connectionId,
        null
      );
      expect(orderRecordService.persistOrder).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ol_order_test' }),
        connectionId,
        null,
        // sourceExternalUrl (#1713) — the test fixture's incoming order carries none.
        null,
        // lineCostCandidates (#3588) — no costed variant in the default fixture.
        new Map()
      );
      expect(orderRecordService.persistIncomingSnapshot.mock.invocationCallOrder[0]).toBeLessThan(
        orderRecordService.persistOrder.mock.invocationCallOrder[0]
      );
      expect(orderRecordService.persistOrder.mock.invocationCallOrder[0]).toBeLessThan(
        orderSyncService.syncOrder.mock.invocationCallOrder[0]
      );
    });

    describe('line cost snapshot candidates (#3588, D27)', () => {
      const variantWithCost = (costUpdatedAt: Date | null, netUnitCost: string | null = '4.5000') =>
        ({
          id: 'ol_variant_1',
          netUnitCost,
          costCurrency: netUnitCost === null ? null : 'PLN',
          costUpdatedAt,
        }) as unknown as Awaited<ReturnType<IProductsService['getVariantsByIds']>>[number];

      beforeEach(() => {
        orderSyncService.syncOrder.mockResolvedValue([]);
        orderItemRefResolver.tryResolve.mockResolvedValue({
          resolved: true,
          internalProductId: 'ol_product_1',
          internalVariantId: 'ol_variant_1',
        } as never);
        orderSource.getOrder.mockResolvedValue({
          ...baseIncoming,
          // Two lines on one variant: the lookup must still be de-duplicated.
          items: [
            {
              id: 'line-1',
              productRef: { type: 'variant' as const, externalId: 'ext-v1' },
              quantity: 1,
              price: 10,
            },
            {
              id: 'line-2',
              productRef: { type: 'variant' as const, externalId: 'ext-v1' },
              quantity: 1,
              price: 10,
            },
          ],
          placedAt: '2026-05-31T16:00:00.000Z',
        });
      });

      it('should look variants up once, de-duplicated, and pass the candidate map to persistOrder', async () => {
        productsService.getVariantsByIds.mockResolvedValue([
          variantWithCost(new Date('2026-05-01T00:00:00.000Z')),
        ]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(productsService.getVariantsByIds).toHaveBeenCalledTimes(1);
        const ids = productsService.getVariantsByIds.mock.calls[0][0];
        expect(new Set(ids).size).toBe(ids.length);
        const candidates = orderRecordService.persistOrder.mock.calls[0][4] as Map<string, unknown>;
        expect(candidates.get('ol_variant_1')).toEqual({ unitCostNet: '4.5000', currency: 'PLN' });
      });

      it('should exclude a cost entered after the order was placed (G11-G)', async () => {
        productsService.getVariantsByIds.mockResolvedValue([
          variantWithCost(new Date('2026-06-15T00:00:00.000Z')),
        ]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const candidates = orderRecordService.persistOrder.mock.calls[0][4] as Map<string, unknown>;
        expect(candidates.size).toBe(0);
      });

      it('should compare at second granularity: a cost saved within the order second is recorded', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...baseIncoming,
          items: [
            {
              id: 'line-1',
              productRef: { type: 'variant' as const, externalId: 'ext-v1' },
              quantity: 1,
              price: 10,
            },
          ],
          placedAt: '2026-05-31T10:00:00.000Z',
        });
        productsService.getVariantsByIds.mockResolvedValue([
          variantWithCost(new Date('2026-05-31T10:00:00.700Z')),
        ]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const candidates = orderRecordService.persistOrder.mock.calls[0][4] as Map<string, unknown>;
        expect(candidates.has('ol_variant_1')).toBe(true);
      });

      it('should not record a cost saved in the second after the order', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...baseIncoming,
          items: [
            {
              id: 'line-1',
              productRef: { type: 'variant' as const, externalId: 'ext-v1' },
              quantity: 1,
              price: 10,
            },
          ],
          placedAt: '2026-05-31T10:00:00.000Z',
        });
        productsService.getVariantsByIds.mockResolvedValue([
          variantWithCost(new Date('2026-05-31T10:00:01.000Z')),
        ]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const candidates = orderRecordService.persistOrder.mock.calls[0][4] as Map<string, unknown>;
        expect(candidates.size).toBe(0);
      });

      it('should exclude a variant without a cost', async () => {
        productsService.getVariantsByIds.mockResolvedValue([variantWithCost(null, null)]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const candidates = orderRecordService.persistOrder.mock.calls[0][4] as Map<string, unknown>;
        expect(candidates.size).toBe(0);
      });

      it('should propagate a lookup failure instead of freezing not-recorded', async () => {
        productsService.getVariantsByIds.mockRejectedValue(new Error('db down'));

        await expect(service.syncOrderFromSource(connectionId, externalOrderId)).rejects.toThrow(
          'db down'
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });
    });

    it('should carry incoming.placedAt onto the unified Order as a Date (#926)', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        placedAt: '2026-05-31T16:00:00.000Z',
      });
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const order = orderRecordService.persistOrder.mock.calls[0][0];
      expect(order.placedAt).toEqual(new Date('2026-05-31T16:00:00.000Z'));
    });

    it('should leave Order.placedAt undefined when the incoming order omits it (#926)', async () => {
      // baseIncoming carries no placedAt.
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const order = orderRecordService.persistOrder.mock.calls[0][0];
      expect(order.placedAt).toBeUndefined();
    });

    it('should carry incoming.customerEmail onto the unified Order (#948)', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerEmail: 'buyer@example.com',
      });
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const order = orderRecordService.persistOrder.mock.calls[0][0];
      expect(order.customerEmail).toBe('buyer@example.com');
    });

    it('should leave Order.customerEmail undefined when the incoming order omits it (#948)', async () => {
      // baseIncoming carries no customerEmail.
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const order = orderRecordService.persistOrder.mock.calls[0][0];
      expect(order.customerEmail).toBeUndefined();
    });

    it('should carry incoming.shipping and pickupPoint onto the unified Order (#952)', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        shipping: { methodId: 'allegro-courier-1', methodName: 'Kurier DPD' },
        pickupPoint: { id: 'POZ08A', name: 'Paczkomat POZ08A' },
      });
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const order = orderRecordService.persistOrder.mock.calls[0][0];
      expect(order.shipping).toEqual({ methodId: 'allegro-courier-1', methodName: 'Kurier DPD' });
      expect(order.pickupPoint).toEqual({ id: 'POZ08A', name: 'Paczkomat POZ08A' });
    });

    it('should call updateSyncStatus with synced when syncOrder succeeds', async () => {
      orderSyncService.syncOrder.mockResolvedValue([
        {
          status: 'success',
          destinationConnectionId: 'dest-conn-1',
          orderRef: { orderId: 'ext-order-1', orderNumber: 'ORD-001' },
        },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({ status: 'synced', externalOrderId: 'ext-order-1' })
      );
    });

    it('should store the delivery fingerprint and relay report on the synced row (#4195)', async () => {
      const at = new Date('2026-11-17T10:00:00Z');
      orderSyncService.syncOrder.mockResolvedValue([
        {
          status: 'success',
          destinationConnectionId: 'dest-conn-1',
          orderRef: { orderId: 'ext-order-1' },
          deliveryFingerprint: 'fp-1',
          deliveryUpdate: { outcome: 'refused', reason: 'fulfilled', at },
        },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({
          status: 'synced',
          deliveryFingerprint: 'fp-1',
          deliveryUpdate: { outcome: 'refused', reason: 'fulfilled', at },
        })
      );
    });

    // #2397 — the consumer half of "a deliberate empty routing decision returns
    // []". `OrderSyncService` refuses to throw for that case precisely so this
    // is a no-op; asserted HERE, at the caller, because the claim is about what
    // ingestion does with an empty array, not about what the service returns.
    it('should write no sync-status row when the routing decision named no destination', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('should still run the downstream sales-document gate on an empty routing decision', async () => {
      // The empty array must be a no-op for sync status WITHOUT short-circuiting
      // the rest of ingestion — an order that was routed nowhere is still an
      // order, and its document gate must still decide.
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
    });

    it('should call updateSyncStatus with failed when syncOrder returns a failure result', async () => {
      orderSyncService.syncOrder.mockResolvedValue([
        {
          status: 'failed',
          destinationConnectionId: 'dest-conn-1',
          error: { message: 'destination unavailable' },
        },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({ status: 'failed', error: 'destination unavailable' })
      );
    });

    it('should call updateSyncStatus with skipped_cancelled when the order was cancelled at source', async () => {
      orderSyncService.syncOrder.mockResolvedValue([
        {
          status: 'skipped_cancelled',
          destinationConnectionId: 'dest-conn-1',
          cancelledAt: new Date('2026-08-01T10:00:00.000Z'),
        },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({
          status: 'skipped_cancelled',
          error: 'Order cancelled at source before destination create',
        })
      );
    });

    it('should call updateSyncStatus with skipped_unmapped when the destination knows none of the lines (#4455)', async () => {
      orderSyncService.syncOrder.mockResolvedValue([
        { status: 'skipped_unmapped', destinationConnectionId: 'dest-conn-1', unmappedLineCount: 2 },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({
          status: 'skipped_unmapped',
          error: 'No product of this order exists in this destination',
        })
      );
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalledWith(
        'ol_order_test',
        'dest-conn-1',
        expect.objectContaining({ status: 'failed' })
      );
    });

    // #2588 review I-1. The withheld row is written by DROP-then-append
    // (`OrderRecordRepository.updateSyncStatus`), so writing it over an
    // already-provisioned destination destroys that destination's
    // `externalOrderId` / `externalOrderNumber` — the shop's own order number,
    // which is exactly what the operator needs while the hold is on.
    describe('a withheld destination that is already synced (#2588 I-1)', () => {
      const heldResult = {
        status: 'skipped_held' as const,
        destinationConnectionId: 'dest-conn-1',
        holdId: 'hold-1',
        holdReason: 'fraud-review' as const,
      };

      it('does NOT overwrite the row of a destination already synced', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue({
          sourceConnectionId: connectionId,
          syncStatus: [
            {
              destinationConnectionId: 'dest-conn-1',
              status: 'synced',
              externalOrderId: '12345',
              externalOrderNumber: 'PS-9981',
            },
          ],
        } as unknown as OrderRecord);
        orderSyncService.syncOrder.mockResolvedValue([heldResult]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
      });

      it('still writes the withheld row on a FIRST ingestion, where nothing is provisioned yet', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue(null);
        orderSyncService.syncOrder.mockResolvedValue([heldResult]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
          'ol_order_test',
          'dest-conn-1',
          expect.objectContaining({
            status: 'pending',
            error: 'Withheld: order is on hold (fraud-review)',
          })
        );
      });

      it('still writes the withheld row for a destination whose existing row is not synced', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue({
          sourceConnectionId: connectionId,
          syncStatus: [{ destinationConnectionId: 'dest-conn-1', status: 'failed', error: 'boom' }],
        } as unknown as OrderRecord);
        orderSyncService.syncOrder.mockResolvedValue([heldResult]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
          'ol_order_test',
          'dest-conn-1',
          expect.objectContaining({ status: 'pending' })
        );
      });
    });

    it('should persist snapshot and order even when syncOrder throws', async () => {
      orderSyncService.syncOrder.mockRejectedValue(new Error('no destinations'));

      await expect(service.syncOrderFromSource(connectionId, externalOrderId)).rejects.toThrow(
        'no destinations'
      );

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalled();
      expect(orderRecordService.persistOrder).toHaveBeenCalled();
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('should not decide the sales document when syncOrder fails for another reason', async () => {
      orderSyncService.syncOrder.mockRejectedValue(new Error('db down'));

      await expect(service.syncOrderFromSource(connectionId, externalOrderId)).rejects.toThrow(
        'db down'
      );

      expect(autoIssueTrigger.onOrderTransition).not.toHaveBeenCalled();
    });

    // #3959 - a missing or inactive destination says nothing about whether the
    // buyer is owed a document, so the document is decided before the throw
    // takes the job onto its retry ladder.
    it('should decide and persist the sales document before rethrowing when no destination is reachable', async () => {
      const noDestinations = new NoOrderDestinationsAvailableException(
        'ol_order_test',
        connectionId
      );
      // The rethrow path must hand the trigger the JUST-PERSISTED buyer tax id,
      // exactly as the success path does (#3187), so it is stubbed here and
      // asserted below rather than left to whatever the default mock returns.
      orderRecordService.persistOrder.mockResolvedValueOnce({
        buyerTaxId: '5213796333',
      } as never);
      orderSyncService.syncOrder.mockRejectedValue(noDestinations);
      autoIssueTrigger.onOrderTransition.mockResolvedValueOnce({ kind: 'none' });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-3959')
      ).rejects.toBe(noDestinations);

      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ol_order_test' }),
        connectionId,
        'evt-3959',
        null,
        '5213796333',
        undefined
      );
      expect(orderRecordService.markSalesDocumentBlock).toHaveBeenCalledWith(
        'ol_order_test',
        null,
        {
          action: 'set',
          matchedRuleId: null,
        }
      );
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('should still rethrow the destination failure when the sales-document step itself fails', async () => {
      const noDestinations = new NoOrderDestinationsAvailableException(
        'ol_order_test',
        connectionId
      );
      orderSyncService.syncOrder.mockRejectedValue(noDestinations);
      autoIssueTrigger.onOrderTransition.mockRejectedValueOnce(new Error('enqueue failed'));

      await expect(service.syncOrderFromSource(connectionId, externalOrderId)).rejects.toBe(
        noDestinations
      );
    });

    it('should decide the sales document once when syncOrder returns no destinations (#3959)', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
    });

    it('should log warning and continue when updateSyncStatus rejects for one destination', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn');
      orderSyncService.syncOrder.mockResolvedValue([
        {
          status: 'success',
          destinationConnectionId: 'dest-conn-1',
          orderRef: { orderId: 'ext-order-1' },
        },
        {
          status: 'success',
          destinationConnectionId: 'dest-conn-2',
          orderRef: { orderId: 'ext-order-2' },
        },
      ]);
      orderRecordService.updateSyncStatus
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('db write failed'));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.not.toThrow();

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        'Failed to update order record sync status',
        expect.any(Error)
      );
    });

    it('should call customerProjectionUpdater after persistOrder and before syncOrder when internalCustomerId is resolved', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerExternalId: 'buyer-ext-1',
        customerEmail: 'buyer@example.com',
      });
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_test');

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerProjectionUpdater.updateProjectionsForOrder).toHaveBeenCalledTimes(1);
      expect(customerProjectionUpdater.updateProjectionsForOrder).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'ol_order_test' }),
        'ol_customer_test',
        connectionId
      );
      // Order: persistOrder → updateProjectionsForOrder → syncOrder
      expect(orderRecordService.persistOrder.mock.invocationCallOrder[0]).toBeLessThan(
        customerProjectionUpdater.updateProjectionsForOrder.mock.invocationCallOrder[0]
      );
      expect(
        customerProjectionUpdater.updateProjectionsForOrder.mock.invocationCallOrder[0]
      ).toBeLessThan(orderSyncService.syncOrder.mock.invocationCallOrder[0]);
    });

    it('should swallow errors from customerProjectionUpdater and still call syncOrder', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn');
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerExternalId: 'buyer-ext-1',
        customerEmail: 'buyer@example.com',
      });
      customerProjectionUpdater.updateProjectionsForOrder.mockRejectedValueOnce(
        new Error('projection write failed')
      );

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.not.toThrow();

      expect(orderSyncService.syncOrder).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to update customer projections'),
        expect.any(Error)
      );
    });

    it('should skip customerProjectionUpdater when internalCustomerId is not resolved', async () => {
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderSource.getOrder.mockResolvedValueOnce(baseIncoming); // no buyer info → no resolution call

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerProjectionUpdater.updateProjectionsForOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – the floor "orders placed from" (#4776)', () => {
    const externalOrderId = 'allegro-order-1';
    const floor = '2026-12-31T09:00:00.000Z';
    const baseIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2026-12-31T10:00:00Z',
      updatedAt: '2026-12-31T10:00:00Z',
    };

    const withFloor = (value: string | null): void => {
      syncCursors.getCursor.mockImplementation((_c: string, key: string) =>
        Promise.resolve(key === 'orders.placedFrom' ? value : null)
      );
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_new');
      identifierMapping.getInternalId.mockResolvedValue(null);
      orderRecordService.getOrderRecord.mockResolvedValue(null);
      orderSyncService.syncOrder.mockResolvedValue([]);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
    });

    it('should skip an order placed before the floor that OpenLinker does not hold, minting no id', async () => {
      withFloor(floor);
      orderSource.getOrder.mockResolvedValue({ ...baseIncoming, placedAt: '2026-12-30T22:00:00Z' });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'updated')
      ).rejects.toBeInstanceOf(OrderPlacedBeforeSyncStartError);

      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('should keep syncing an order placed before the floor that OpenLinker already holds', async () => {
      withFloor(floor);
      identifierMapping.getInternalId.mockResolvedValue('ol_order_known');
      orderSource.getOrder.mockResolvedValue({ ...baseIncoming, placedAt: '2026-12-30T22:00:00Z' });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });

    it('should ingest an order placed on or after the floor', async () => {
      withFloor(floor);
      orderSource.getOrder.mockResolvedValue({ ...baseIncoming, placedAt: floor });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(identifierMapping.getInternalId).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });

    it('should ingest an order whose placed time the source did not report', async () => {
      withFloor(floor);
      orderSource.getOrder.mockResolvedValue(baseIncoming);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });

    it('should ingest every order when the connection has no floor', async () => {
      withFloor(null);
      orderSource.getOrder.mockResolvedValue({ ...baseIncoming, placedAt: '2020-01-01T00:00:00Z' });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(identifierMapping.getInternalId).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });

    it('should keep only the cancellation signal for a cancelled order placed before the floor', async () => {
      withFloor(floor);
      orderSource.getOrder.mockResolvedValue({
        ...baseIncoming,
        status: 'cancelled',
        placedAt: '2026-12-30T22:00:00Z',
      });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-2', 'cancelled')
      ).rejects.toBeInstanceOf(OrderPlacedBeforeSyncStartError);

      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalled();
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – destination-echo guard (#940)', () => {
    const externalOrderId = 'ps-order-7';

    const baseIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_echo');
      orderSource.getOrder.mockResolvedValue(baseIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
    });

    it('should skip re-ingestion and return [] when the resolved order originated from a different connection', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'allegro-connection',
      } as unknown as OrderRecord);

      const result = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(result).toEqual([]);
      // Source attribution, snapshot and sync history must be left untouched.
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      expect(orderItemRefResolver.tryResolve).not.toHaveBeenCalled();
    });

    it('should not resolve the buyer again for an order whose buyer data is already gone (#4178)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        isBuyerDataGone: true,
        customerId: 'ol_customer_kept',
        syncStatus: [],
      } as unknown as OrderRecord);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerIdentityResolver.resolveCustomerIdentity).not.toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        expect.anything(),
        'ol_order_echo',
        'ol_customer_kept',
        connectionId,
        null
      );
    });

    it('should skip an order the source says OpenLinker created, before any id is minted (echo race)', async () => {
      orderSource.getOrder.mockResolvedValue({ ...baseIncoming, createdFromInternalOrderId: 'ol_order_original' });

      const result = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(result).toEqual([]);
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('should proceed with ingestion when no existing order record is found (genuinely new order)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalled();
      expect(orderRecordService.persistOrder).toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });

    it('should fire order.received when the order is ingested for the first time (#3554)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.notifyOrderReceived).toHaveBeenCalledTimes(1);
    });

    it('should not fire order.received when the order is re-ingested (#3554)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.notifyOrderReceived).not.toHaveBeenCalled();
    });

    it('should proceed with ingestion when the existing order shares the same source connection (genuine same-source reconcile)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderSyncService.syncOrder.mockResolvedValue([]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalled();
      expect(orderRecordService.persistOrder).toHaveBeenCalled();
      expect(orderSyncService.syncOrder).toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – buyer blocklist (#3597)', () => {
    const hit = {
      entryId: 'e1',
      type: 'phone',
      valueHash: 'abc',
      connectionId: null,
      addedByUsername: 'anna',
      addedAt: '2026-01-01T00:00:00.000Z',
    };
    const address = {
      address1: 'Polna 4',
      city: 'Warszawa',
      postalCode: '00-625',
      country: 'PL',
      phone: '600100222',
    };
    const incoming = {
      externalOrderId: 'order-1',
      orderNumber: 'order-1',
      status: 'processing',
      customerEmail: 'jan@example.com',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      shippingAddress: address,
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_1');
      customerIdentityResolver.resolveCustomerIdentity.mockResolvedValue({
        internalCustomerId: 'ol_customer_1',
      } as never);
      orderSource.getOrder.mockResolvedValue(incoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderRecordService.getOrderRecord.mockResolvedValue(null);
      orderSyncService.syncOrder.mockResolvedValue([]);
    });

    it('should hold a matching new order before anything else acts on it', async () => {
      buyerBlocklist.match.mockResolvedValue([hit]);

      await service.syncOrderFromSource(connectionId, 'order-1');

      expect(orderHolds.place).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_1',
        reason: 'fraud-review',
        placedBy: { kind: 'service', service: 'buyer-blocklist' },
        blocklistHits: [hit],
      });
      const placed = orderHolds.place.mock.invocationCallOrder[0];
      expect(placed).toBeLessThan(
        orderRecordService.notifyOrderReceived.mock.invocationCallOrder[0]
      );
      expect(placed).toBeLessThan(orderSyncService.syncOrder.mock.invocationCallOrder[0]);
    });

    it('should not hold an order that matches nothing', async () => {
      await service.syncOrderFromSource(connectionId, 'order-1');
      expect(buyerBlocklist.match).toHaveBeenCalledWith(
        expect.objectContaining({ deliveryAddress: expect.objectContaining({ postcode: '00-625' }) })
      );
      expect(orderHolds.place).not.toHaveBeenCalled();
    });

    it('should not compare the address of a pickup-point order', async () => {
      orderSource.getOrder.mockResolvedValue({ ...incoming, pickupPoint: { id: 'WAW01A' } });
      await service.syncOrderFromSource(connectionId, 'order-1');
      expect(buyerBlocklist.match).toHaveBeenCalledWith(
        expect.objectContaining({ deliveryAddress: null })
      );
    });

    it('should not check an order that already got past the check', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        lineExpansion: { v: 1, definitions: [] },
      } as unknown as OrderRecord);
      await service.syncOrderFromSource(connectionId, 'order-1');
      expect(buyerBlocklist.match).not.toHaveBeenCalled();
    });

    it('should not place the hold again when a person already released it', async () => {
      buyerBlocklist.match.mockResolvedValue([hit]);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        createdAt: new Date('2026-02-01T00:00:00Z'),
      } as unknown as OrderRecord);
      orderHolds.listHolds.mockResolvedValue([{ blocklistHits: [hit] }]);

      await service.syncOrderFromSource(connectionId, 'order-1');

      expect(orderHolds.place).not.toHaveBeenCalled();
    });

    it('should put the match on a hold that is already open, so releasing it is the review', async () => {
      buyerBlocklist.match.mockResolvedValue([hit]);
      orderHolds.place.mockRejectedValue(new OrderAlreadyOnHoldError('ol_order_1', 'hold-1'));

      await service.syncOrderFromSource(connectionId, 'order-1');

      expect(orderHolds.attachBlocklistHits).toHaveBeenCalledWith('ol_order_1', [hit]);
    });

    it('should fail and retry when that other hold was released in the meantime', async () => {
      buyerBlocklist.match.mockResolvedValue([hit]);
      orderHolds.place.mockRejectedValue(new OrderAlreadyOnHoldError('ol_order_1', 'hold-1'));
      orderHolds.attachBlocklistHits.mockResolvedValue(false);

      await expect(service.syncOrderFromSource(connectionId, 'order-1')).rejects.toBeInstanceOf(
        OrderAlreadyOnHoldError
      );
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('should fail the ingestion when the blocklist cannot be read', async () => {
      buyerBlocklist.match.mockRejectedValue(new Error('db down'));
      await expect(service.syncOrderFromSource(connectionId, 'order-1')).rejects.toThrow('db down');
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – cancellation-observe hook (#1146)', () => {
    const externalOrderId = 'checkout-cancel';
    const internalOrderId = 'ol_order_cancel';
    const dedupeKey = `marketplace:${connectionId}:stockRestore:${internalOrderId}`;

    const cancelledIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'cancelled',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-02T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue(internalOrderId);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
    });

    it('should enqueue a stockRestore job when an order transitions to cancelled', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      // Prior record has a non-cancelled status → transition fires.
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      // Both the early-fire hook (before item resolution) and the post-persistOrder
      // hook fire — both carry the same dedupeKey, so the job queue deduplicates
      // them to a single job in production.
      expect(jobQueue.enqueue).toHaveBeenCalledTimes(2);
      expect(jobQueue.enqueue).toHaveBeenCalledWith({
        type: 'marketplace.offer.stockRestore',
        connectionId,
        payload: { schemaVersion: 1, internalOrderId },
        options: { dedupeKey },
      });
    });

    it('should relay the cancellation to destinations when an update moves an order to cancelled', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      // The record carries `cancelledAt` only when this call's markCancelled made the transition.
      orderRecordService.persistIncomingSnapshot.mockResolvedValue({ cancelledAt: new Date() } as never);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
        isCancelled: false,
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({ targets: [] } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderLifecycleRelay.relay).toHaveBeenCalledWith({
        internalOrderId,
        originConnectionId: connectionId,
        event: { type: 'cancelled' },
      });
    });

    it('should NOT relay when a concurrent cancel event stamped first and this update made no transition', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
        isCancelled: false,
      } as unknown as OrderRecord);
      orderRecordService.persistIncomingSnapshot.mockResolvedValue({ cancelledAt: null } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('should NOT relay again when the record was already stamped cancelled by the event path', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
        isCancelled: true,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('should keep a destination that already holds the order as synced when the order is cancelled', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
        isCancelled: false,
        syncStatus: [{ destinationConnectionId: 'dest-1', status: 'synced', externalOrderId: 'ext-1' }],
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({ targets: [] } as never);
      orderSyncService.syncOrder.mockResolvedValue([
        { destinationConnectionId: 'dest-1', status: 'skipped_cancelled', cancelledAt: new Date() },
      ] as never);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalledWith(
        internalOrderId,
        'dest-1',
        expect.objectContaining({ status: 'skipped_cancelled' })
      );
    });

    it('should enqueue when a first-seen order is already cancelled (no prior record)', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      // Early-fire + post-persistOrder, same dedupeKey → one actual job in production.
      expect(jobQueue.enqueue).toHaveBeenCalledTimes(2);
      expect(jobQueue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'marketplace.offer.stockRestore' })
      );
    });

    it('should NOT enqueue on a re-poll of an already-cancelled order', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'cancelled' },
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('should NOT enqueue when the order status is not cancelled', async () => {
      orderSource.getOrder.mockResolvedValue({ ...cancelledIncoming, status: 'BOUGHT' });
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('should not fail order sync when the stockRestore enqueue fails (loss is logged, not thrown)', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
      } as unknown as OrderRecord);
      // The early-fire enqueue attempt fails; the second (post-persistOrder) succeeds.
      jobQueue.enqueue.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.not.toThrow();

      // 2 calls: early-fire (fails, swallowed) + post-persistOrder (succeeds).
      expect(jobQueue.enqueue).toHaveBeenCalledTimes(2);
      // Order is still persisted regardless of the early-fire failure.
      expect(orderRecordService.persistOrder).toHaveBeenCalled();
    });

    it('should NOT enqueue on a destination-echo order (cross-origin early-return)', async () => {
      orderSource.getOrder.mockResolvedValue(cancelledIncoming);
      // Existing record originated from a DIFFERENT connection → early-return.
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'other-connection',
        orderSnapshot: { status: 'BOUGHT' },
      } as unknown as OrderRecord);

      const result = await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(result).toEqual([]);
      expect(jobQueue.enqueue).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
    });

    it('should enqueue stockRestore even when item resolution fails (early-fire, #1146)', async () => {
      // Cancelled order with an unresolvable item — MissingOrderItemMappingError is
      // thrown at Step 4 before persistOrder can run, which would have preempted the
      // original post-persistOrder hook. The early-fire hook must still enqueue.
      const cancelledWithItems = {
        ...cancelledIncoming,
        items: [
          {
            id: 'item-x',
            productRef: { type: 'offer' as const, externalId: 'unmapped-offer' },
            quantity: 1,
            price: 9.99,
          },
        ],
      };
      orderSource.getOrder.mockResolvedValue(cancelledWithItems);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT' },
      } as unknown as OrderRecord);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: false,
        productRef: { type: 'offer', externalId: 'unmapped-offer' },
        reason: 'no mapping',
        kind: 'missing_mapping' as const,
      });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.toEqual([]);

      expect(jobQueue.enqueue).toHaveBeenCalledTimes(1);
      expect(jobQueue.enqueue).toHaveBeenCalledWith({
        type: 'marketplace.offer.stockRestore',
        connectionId,
        payload: { schemaVersion: 1, internalOrderId },
        options: { dedupeKey },
      });
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
    });
  });

  describe('syncOrderFromMarketplace – customer resolution', () => {
    const externalOrderId = 'checkout-1';

    const baseIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [],
      totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_test');
      orderSyncService.syncOrder.mockResolvedValue([]);
    });

    it('should call resolveCustomerIdentity when customerExternalId and customerEmail are present', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerExternalId: 'buyer-ext-1',
        customerEmail: 'buyer@example.com',
      });
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerIdentityResolver.resolveCustomerIdentity).toHaveBeenCalledWith(
        expect.objectContaining({
          externalBuyerId: 'buyer-ext-1',
          email: 'buyer@example.com',
          sourceConnectionId: connectionId,
        })
      );
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalledWith(
        'Customer',
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
    });

    it('should fall back to identifierMapping when customerExternalId is present but email is absent', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerExternalId: 'buyer-ext-2',
      });
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerIdentityResolver.resolveCustomerIdentity).not.toHaveBeenCalled();
      expect(identifierMapping.getOrCreateInternalId).toHaveBeenCalledWith(
        'Customer',
        'buyer-ext-2',
        connectionId,
        expect.objectContaining({ parentEntityType: 'Order' })
      );
    });

    it('should resolve customer via email when customerEmail is present but customerExternalId is absent (#1208/#995)', async () => {
      orderSource.getOrder.mockResolvedValueOnce({
        ...baseIncoming,
        customerEmail: 'erli-buyer@example.com',
      });
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      // Email-only source: the email is the connection-scoped buyer-identity key.
      expect(customerIdentityResolver.resolveCustomerIdentity).toHaveBeenCalledWith({
        externalBuyerId: 'erli-buyer@example.com',
        email: 'erli-buyer@example.com',
        sourceConnectionId: connectionId,
      });
      // The Customer mapping is NOT created directly — resolution goes through
      // the identity resolver, which owns the Customer-mapping write.
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalledWith(
        'Customer',
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
      // The resolved internal customer id flows onto the persisted snapshot, so
      // the destination order-create has a customerId (the bug fix).
      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'ol_customer_test',
        connectionId,
        null
      );
    });

    it('should return undefined customer when neither customerExternalId nor customerEmail is present', async () => {
      orderSource.getOrder.mockResolvedValueOnce({ ...baseIncoming });
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(customerIdentityResolver.resolveCustomerIdentity).not.toHaveBeenCalled();
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalledWith(
        'Customer',
        expect.anything(),
        expect.anything(),
        expect.anything()
      );
      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        null,
        connectionId,
        null
      );
    });
  });

  describe('syncOrderFromMarketplace – item resolution', () => {
    const externalOrderId = 'checkout-item-test';

    const incomingWithItems = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [
        {
          id: 'item-1',
          productRef: { type: 'offer' as const, externalId: 'offer-a' },
          quantity: 1,
          price: 9.99,
          name: 'Offer A',
          imageUrl: 'https://cdn.example/a.jpg',
        },
        {
          id: 'item-2',
          productRef: { type: 'offer' as const, externalId: 'offer-b' },
          quantity: 2,
          price: 4.99,
        },
      ],
      totals: { subtotal: 19.97, tax: 0, shipping: 0, total: 19.97, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_item_test');
      orderSource.getOrder.mockResolvedValue(incomingWithItems);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
    });

    it('happy path: all items resolve — persistIncomingSnapshot then persistOrder called', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledTimes(1);
      expect(orderRecordService.persistOrder).toHaveBeenCalledTimes(1);
      expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);

      // buildUnifiedOrder must propagate IncomingOrderItem.name / imageUrl
      // onto the resolved OrderItem so persistOrder can persist them. This
      // is the only test that exercises the IncomingOrderItem → OrderItem
      // conversion; the persistOrder spec works with Order directly.
      const persistedOrder = orderRecordService.persistOrder.mock.calls[0][0];
      expect(persistedOrder.items).toHaveLength(2);
      expect(persistedOrder.items[0]).toMatchObject({
        id: 'item-1',
        name: 'Offer A',
        imageUrl: 'https://cdn.example/a.jpg',
      });
      expect(persistedOrder.items[1].name).toBeUndefined();
      expect(persistedOrder.items[1].imageUrl).toBeUndefined();
    });

    it('holds a multipack line without a bundle as awaiting_mapping, before any reservation (#3929)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incomingWithItems,
        items: [{ ...incomingWithItems.items[0], packQuantity: 3 }, incomingWithItems.items[1]],
      });
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).rejects.toBeInstanceOf(MissingOrderItemMappingError);

      expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
        'ol_order_item_test',
        {
          status: 'awaiting_mapping',
          reason: expect.stringContaining('[multipack-without-bundle]'),
        }
      );
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
    });

    it('does not re-hold a ready order whose expansion is frozen when the confirmation is retired (#3520)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incomingWithItems,
        items: [{ ...incomingWithItems.items[0], packQuantity: 3 }, incomingWithItems.items[1]],
      });
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        recordStatus: 'ready',
        lineExpansion: { v: 1, definitions: [] },
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.markItemResolutionFailure).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).toHaveBeenCalled();
      expect(bundleDefinitions.findCurrentByVariantIds).not.toHaveBeenCalled();
      expect(orderRecordService.freezeLineExpansion).not.toHaveBeenCalled();
    });

    it('freezes a ready order that has no expansion yet: a crash between persist and freeze is not pre-feature (#3520)', async () => {
      orderSource.getOrder.mockResolvedValue({ ...incomingWithItems });
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        recordStatus: 'ready',
        lineExpansion: null,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.freezeLineExpansion).toHaveBeenCalledTimes(1);
    });

    it('lets a confirmed multipack through and freezes it as N units of its own variant (#3624)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incomingWithItems,
        items: [{ ...incomingWithItems.items[0], packQuantity: 3 }, incomingWithItems.items[1]],
      });
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });
      bundleDefinitions.findConfirmedMultipacks.mockResolvedValue([
        { variantId: 'v-1', packQuantity: 3 },
      ]);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.markItemResolutionFailure).not.toHaveBeenCalled();
      const frozen = orderRecordService.freezeLineExpansion.mock.calls[0][1];
      expect(frozen.definitions).toEqual([
        expect.objectContaining({
          lineId: 'item-1',
          variantId: 'v-1',
          components: [{ variantId: 'v-1', productId: 'p-1', quantity: 3 }],
        }),
      ]);
    });

    it('carries gift and packQuantity onto the resolved line when not held (#3929)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incomingWithItems,
        items: [
          { ...incomingWithItems.items[0], gift: { source: 'cart-rule' as const } },
          incomingWithItems.items[1],
        ],
      });
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-2',
          internalVariantId: 'v-2',
        });

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const items = orderRecordService.persistOrder.mock.calls[0][0].items;
      expect(items[0].gift).toEqual({ source: 'cart-rule' });
      expect('packQuantity' in items[0]).toBe(false);
      expect('gift' in items[1]).toBe(false);
    });

    it('partial unresolved (unlisted offer): persistIncomingSnapshot called, no retry, persistOrder NOT called (#4040)', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-b' },
          reason: 'no mapping',
          kind: 'missing_mapping' as const,
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.toEqual([]);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledTimes(1);
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('stale item ref: marks the record source_deleted with the stale reason, then still throws (#1689)', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: true,
          internalProductId: 'p-1',
          internalVariantId: 'v-1',
        })
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-b' },
          reason: 'variant ol_variant_b deleted at the master',
          kind: 'source_deleted' as const,
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).rejects.toBeInstanceOf(MissingOrderItemMappingError);

      expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
        'ol_order_item_test',
        {
          status: 'source_deleted',
          reason: 'variant ol_variant_b deleted at the master',
        }
      );
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
    });

    it('a mix of missing-mapping + stale refs marks the record source_deleted (higher precedence)', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-a' },
          reason: 'no mapping a',
          kind: 'missing_mapping' as const,
        })
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-b' },
          reason: 'variant ol_variant_b deleted at the master',
          kind: 'source_deleted' as const,
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).rejects.toBeInstanceOf(MissingOrderItemMappingError);

      expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
        'ol_order_item_test',
        {
          status: 'source_deleted',
          reason: 'variant ol_variant_b deleted at the master',
        }
      );
    });

    it('all missing-mapping (no stale refs) marks the record awaiting_mapping', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-a' },
          reason: 'no mapping a',
          kind: 'missing_mapping' as const,
        })
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-b' },
          reason: 'no mapping b',
          kind: 'missing_mapping' as const,
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.toEqual([]);

      expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
        'ol_order_item_test',
        {
          status: 'awaiting_mapping',
          reason: 'no mapping a',
        }
      );
    });

    describe('catalogueMode none (#4280)', () => {
      const missing = (externalId: string): ItemResolutionResult => ({
        resolved: false,
        productRef: { type: 'offer', externalId },
        reason: `no mapping ${externalId}`,
        kind: 'missing_mapping' as const,
      });
      const sourceWith = (config: Record<string, unknown>): void => {
        connections.get.mockResolvedValue({ id: connectionId, config } as never);
      };

      it('accepts every unmapped line as an unmatched one, so the order is persisted ready', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.markItemResolutionFailure).not.toHaveBeenCalled();
        expect(orderRecordService.persistOrder).toHaveBeenCalledTimes(1);
        const persisted = orderRecordService.persistOrder.mock.calls[0][0];
        expect(persisted.items).toEqual([
          expect.objectContaining({
            id: 'item-1',
            productId: `unmatched:${connectionId}:offer-a`,
            quantity: 1,
            name: 'Offer A',
          }),
          expect.objectContaining({
            id: 'item-2',
            productId: `unmatched:${connectionId}:offer-b`,
            quantity: 2,
          }),
        ]);
        expect('variantId' in persisted.items[0]).toBe(false);
      });

      it('falls back to the line id when the adapter reports a blank external id', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderSource.getOrder.mockResolvedValue({
          ...incomingWithItems,
          items: [
            { ...incomingWithItems.items[0], productRef: { type: 'offer' as const, externalId: '  ' } },
            incomingWithItems.items[1],
          ],
        });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('  '))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const items = orderRecordService.persistOrder.mock.calls[0][0].items;
        expect(items[0].productId).toBe(`unmatched:${connectionId}:item-1`);
      });

      it('keeps the channel tax rate and never reads or journals the catalogue rate', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderSource.getOrder.mockResolvedValue({
          ...incomingWithItems,
          items: [{ ...incomingWithItems.items[0], taxRate: '23', taxRateCountry: 'PL' }],
        });
        orderItemRefResolver.tryResolve.mockResolvedValueOnce(missing('offer-a'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const line = orderRecordService.persistOrder.mock.calls[0][0].items[0];
        expect(line).toEqual(
          expect.objectContaining({ taxRate: '23', taxRateCountry: 'PL', taxSource: 'channel' })
        );
        expect(productsService.getEffectiveTaxRate).not.toHaveBeenCalled();
        expect(taxRateJournal.record).not.toHaveBeenCalled();
      });

      it('mixes a resolved line with an unmatched one', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce({
            resolved: true,
            internalProductId: 'p-1',
            internalVariantId: 'v-1',
          })
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const items = orderRecordService.persistOrder.mock.calls[0][0].items;
        expect(items[0]).toEqual(expect.objectContaining({ productId: 'p-1', variantId: 'v-1' }));
        expect(items[1]).toEqual(
          expect.objectContaining({ productId: `unmatched:${connectionId}:offer-b` })
        );
      });

      it('keeps an unmatched line out of physicalProductIds and physicalItems beside an expanded bundle (#4283)', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce({
            resolved: true,
            internalProductId: 'p-1',
            internalVariantId: 'ol_variant_1',
          })
          .mockResolvedValueOnce(missing('offer-b'));
        bundleDefinitions.findCurrentByVariantIds.mockResolvedValue([
          {
            variantId: 'ol_variant_1',
            version: 1,
            components: [
              { variantId: 'ol_variant_a', productId: 'ol_product_a', quantity: 1 },
              { variantId: 'ol_variant_b', productId: 'ol_product_b', quantity: 1 },
            ],
          },
        ]);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        const request = orderSyncService.syncOrder.mock.calls[0][0];
        expect(request.physicalProductIds).toEqual(['ol_product_a', 'ol_product_b']);
        expect(request.physicalItems?.map((item) => item.productId)).toEqual([
          'ol_product_a',
          'ol_product_b',
        ]);
        expect(
          request.physicalItems?.some((item) => item.productId.startsWith('unmatched:'))
        ).toBe(false);
      });

      it('reads the connection once however many lines are unmatched', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(connections.get).toHaveBeenCalledTimes(1);
      });

      it('does not read the connection at all when every line resolves (no cost on a default install)', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce({ resolved: true, internalProductId: 'p-1', internalVariantId: 'v-1' })
          .mockResolvedValueOnce({ resolved: true, internalProductId: 'p-2', internalVariantId: 'v-2' });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(connections.get).not.toHaveBeenCalled();
      });

      it('still holds a source-deleted line: a variant removed at its master is not a catalogue gap', async () => {
        sourceWith({ catalogueMode: 'none' });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce({
            resolved: false,
            productRef: { type: 'offer', externalId: 'offer-a' },
            reason: 'variant deleted at the master',
            kind: 'source_deleted' as const,
          })
          .mockResolvedValueOnce({
            resolved: true,
            internalProductId: 'p-2',
            internalVariantId: 'v-2',
          });

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).rejects.toBeInstanceOf(MissingOrderItemMappingError);
        expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
          'ol_order_item_test',
          { status: 'source_deleted', reason: 'variant deleted at the master' }
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });

      it.each([
        ['absent', {}],
        ['linked', { catalogueMode: 'linked' }],
        ['a cleared null', { catalogueMode: null }],
        ['an unrecognised value', { catalogueMode: 'None' }],
      ])('keeps today\'s awaiting_mapping behaviour when the mode is %s', async (_label, config) => {
        sourceWith(config);
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).resolves.toEqual([]);

        expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
          'ol_order_item_test',
          { status: 'awaiting_mapping', reason: 'no mapping offer-a' }
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });

      it('fails safe to awaiting_mapping when the connection cannot be read', async () => {
        connections.get.mockRejectedValue(new Error('connection gone'));
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).resolves.toEqual([]);

        expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
          'ol_order_item_test',
          { status: 'awaiting_mapping', reason: 'no mapping offer-a' }
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });
    });

    describe('operator accepts a line without a product (#4461)', () => {
      const missing = (externalId: string): ItemResolutionResult => ({
        resolved: false,
        productRef: { type: 'offer', externalId },
        reason: `no mapping ${externalId}`,
        kind: 'missing_mapping' as const,
      });
      const accepted = (lineId: string, taxRate: string | null): unknown => ({
        internalOrderId: 'ol_order_item_test',
        lineId,
        taxRate,
        acceptedByUserId: null,
        acceptedAt: new Date(),
      });

      beforeEach(() => {
        connections.get.mockResolvedValue({ id: connectionId, config: {} } as never);
        // Same source connection, or the destination-echo guard skips the order.
        orderRecordService.getOrderRecord.mockResolvedValue({
          internalOrderId: 'ol_order_item_test',
          sourceConnectionId: connectionId,
          recordStatus: 'awaiting_mapping',
          syncStatus: [],
        } as never);
      });

      it('accepts only the line the operator accepted, with the operator rate when the channel has none', async () => {
        lineAcceptances.findByOrderId.mockResolvedValue([accepted('item-1', '8'), accepted('item-2', null)]);
        orderSource.getOrder.mockResolvedValue({
          ...incomingWithItems,
          items: [
            { ...incomingWithItems.items[0], taxRate: undefined },
            { ...incomingWithItems.items[1], taxRate: '23' },
          ],
        });
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.markItemResolutionFailure).not.toHaveBeenCalled();
        const items = orderRecordService.persistOrder.mock.calls[0][0].items;
        expect(items[0]).toEqual(
          expect.objectContaining({
            productId: `unmatched:${connectionId}:offer-a`,
            taxRate: '8',
            taxSource: 'operator',
          })
        );
        expect(items[1]).toEqual(
          expect.objectContaining({
            productId: `unmatched:${connectionId}:offer-b`,
            taxRate: '23',
            taxSource: 'channel',
          })
        );
      });

      it('keeps the order awaiting_mapping when another unmatched line was not accepted', async () => {
        lineAcceptances.findByOrderId.mockResolvedValue([accepted('item-1', '23')]);
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
          'ol_order_item_test',
          { status: 'awaiting_mapping', reason: 'no mapping offer-b' }
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });

      it('treats a failed acceptance read as nothing accepted', async () => {
        lineAcceptances.findByOrderId.mockRejectedValue(new Error('db down'));
        orderItemRefResolver.tryResolve
          .mockResolvedValueOnce(missing('offer-a'))
          .mockResolvedValueOnce(missing('offer-b'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(lineAcceptances.findByOrderId).toHaveBeenCalledWith('ol_order_item_test');
        expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
          'ol_order_item_test',
          { status: 'awaiting_mapping', reason: 'no mapping offer-a' }
        );
        expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      });
    });

    it('should still throw for a missing mapping on a non-offer ref so the job retries (#4040)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incomingWithItems,
        items: [
          {
            id: 'item-1',
            productRef: { type: 'product' as const, externalId: 'p-1' },
            quantity: 1,
            price: 9.99,
          },
        ],
      });
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: false,
        productRef: { type: 'product', externalId: 'p-1' },
        reason: 'no mapping',
        kind: 'missing_mapping' as const,
      });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).rejects.toBeInstanceOf(MissingOrderItemMappingError);
      expect(orderRecordService.markItemResolutionFailure).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ status: 'awaiting_mapping' })
      );
    });

    it('all unresolved (unlisted offers): persistIncomingSnapshot called, no retry, persistOrder NOT called (#4040)', async () => {
      orderItemRefResolver.tryResolve
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-a' },
          reason: 'no mapping a',
          kind: 'missing_mapping' as const,
        })
        .mockResolvedValueOnce({
          resolved: false,
          productRef: { type: 'offer', externalId: 'offer-b' },
          reason: 'no mapping b',
          kind: 'missing_mapping' as const,
        });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.toEqual([]);

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledTimes(1);
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – inbound cancellation (#1158 / #1132)', () => {
    const externalOrderId = 'checkout-cancel-1';

    it('relays a cancel to the order destinations and does NOT re-run the create path', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({
        targets: [{ connectionId: 'dest-conn-1', outcome: 'applied' }],
      });

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderLifecycleRelay.relay).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_cancel',
        originConnectionId: connectionId,
        event: { type: 'cancelled' },
      });
      // Must NOT hydrate or re-create the order (the #1132 bug was re-creating it).
      expect(orderSource.getOrder).not.toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('does nothing when the cancelled order was never ingested (no internal mapping)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('skips the relay for a destination-echo cancel (order originates from another connection)', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'allegro-connection',
      } as unknown as OrderRecord);

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('logs at warn when a destination rejects the cancel (e.g. already shipped)', async () => {
      const warnSpy = jest.spyOn(service['logger'], 'warn');
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({
        targets: [
          { connectionId: 'dest-conn-1', outcome: 'rejected', detail: 'order already shipped' },
        ],
      });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('dest-conn-1=rejected'));
    });
  });

  describe('syncOrderFromSource – inbound cancel confirms an open operator request (#3540)', () => {
    const externalOrderId = 'checkout-cancel-3540';
    const openRequest = { id: 'change-1', kind: 'order.cancel_request' };

    beforeEach(() => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({ targets: [] });
    });

    it('confirms and claims an open cancel request, attributing it to the source', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([openRequest] as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderRecordService.markCancelled).toHaveBeenCalled();
      expect(orderChanges.confirm).toHaveBeenCalledWith('change-1', `source:${connectionId}`);
      expect(orderChanges.claimApplied).toHaveBeenCalledWith('change-1');
    });

    it('should not relay the channel echo of an operator cancel to the destinations again (C-40)', async () => {
      orderChanges.findLatestByTarget.mockResolvedValue({
        status: 'confirmed',
        confirmedBy: 'user-9',
      } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('should still relay a cancel the channel started itself (C-40)', async () => {
      orderChanges.findLatestByTarget.mockResolvedValue({
        status: 'confirmed',
        confirmedBy: `source:${connectionId}`,
      } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderLifecycleRelay.relay).toHaveBeenCalledTimes(1);
    });

    it('runs the same cancellation cleanup the operator path runs, as the requesting operator (B-18)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([
        { ...openRequest, requestedBy: 'user-9', payload: { reason: 'fraud' } },
      ] as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(cancellationEffects.applyEffects).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_cancel',
        cancelledAt: expect.any(Date),
        reason: 'fraud',
        actorUserId: 'user-9',
      });
    });

    it('does not run the cleanup when a peer won the confirm (B-18)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([openRequest] as never);
      orderChanges.confirm.mockResolvedValue(false);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(cancellationEffects.applyEffects).not.toHaveBeenCalled();
    });

    it('never fails ingestion when the cleanup throws (B-18)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([openRequest] as never);
      cancellationEffects.applyEffects.mockRejectedValue(new Error('boom'));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled')
      ).resolves.toEqual([]);
      expect(orderLifecycleRelay.relay).toHaveBeenCalled();
    });

    it('should run the cancellation cleanup once for a channel cancel with no operator request (C-30)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([] as never);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        cancelledAt: null,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(cancellationEffects.applyEffects).toHaveBeenCalledTimes(1);
      expect(cancellationEffects.applyEffects).toHaveBeenCalledWith(
        expect.objectContaining({ internalOrderId: 'ol_order_cancel', actorUserId: null })
      );
    });

    it('should not repeat the cancellation cleanup when the cancel was already recorded (C-30)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([] as never);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        cancelledAt: new Date('2026-08-01T10:00:00.000Z'),
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(cancellationEffects.applyEffects).not.toHaveBeenCalled();
    });

    it('should run the cleanup only once when an open request is also confirmed in the same pass (C-30)', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([
        { ...openRequest, requestedBy: 'user-9', payload: {} },
      ] as never);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        cancelledAt: null,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(cancellationEffects.applyEffects).toHaveBeenCalledTimes(1);
    });

    it('should confirm an open cancel request and run the cleanup when the cancel arrives as a plain update (C-4)', async () => {
      const incoming = {
        externalOrderId: 'checkout-update-cancel',
        orderNumber: 'checkout-update-cancel',
        status: 'cancelled',
        items: [],
        totals: { subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'PLN' },
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-02T00:00:00Z',
      };
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_cancel');
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSource.getOrder.mockResolvedValue(incoming);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        cancelledAt: null,
      } as unknown as OrderRecord);
      orderChanges.findOpenByOrder.mockResolvedValue([
        { ...openRequest, requestedBy: 'user-9', payload: {} },
      ] as never);

      await service.syncOrderFromSource(connectionId, 'checkout-update-cancel');

      expect(orderChanges.confirm).toHaveBeenCalledWith('change-1', `source:${connectionId}`);
      expect(cancellationEffects.applyEffects).toHaveBeenCalledTimes(1);
    });

    it('leaves every other open change alone', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([
        { id: 'c2', kind: 'order.cancel_correction' },
        { id: 'c3', kind: 'return.decline' },
      ] as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderChanges.confirm).not.toHaveBeenCalled();
    });

    it('does not claim application when a peer already confirmed the row', async () => {
      orderChanges.findOpenByOrder.mockResolvedValue([openRequest] as never);
      orderChanges.confirm.mockResolvedValue(false);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderChanges.claimApplied).not.toHaveBeenCalled();
    });

    it('never fails ingestion, and still relays, when confirming throws', async () => {
      orderChanges.findOpenByOrder.mockRejectedValue(new Error('db down'));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled')
      ).resolves.toEqual([]);
      expect(orderLifecycleRelay.relay).toHaveBeenCalled();
    });

    it('does not look for a request on a destination-echo cancel', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'other-source',
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderChanges.findOpenByOrder).not.toHaveBeenCalled();
    });
  });

  describe('syncOrderFromSource – inbound cancellation durably recorded on the record (#1984)', () => {
    const externalOrderId = 'checkout-cancel-1984';

    it('marks the order record cancelled BEFORE relaying to destinations', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderLifecycleRelay.relay.mockResolvedValue({
        targets: [{ connectionId: 'dest-conn-1', outcome: 'applied' }],
      });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderRecordService.markCancelled).toHaveBeenCalledWith(
        'ol_order_cancel',
        expect.any(Date)
      );
      const markCancelledOrder = orderRecordService.markCancelled.mock.invocationCallOrder[0];
      const relayOrder = orderLifecycleRelay.relay.mock.invocationCallOrder[0];
      expect(markCancelledOrder).toBeLessThan(relayOrder);
    });

    it('should enqueue the stock-restore job that releases the holds when a cancel event arrives (E2E-23)', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(jobQueue.enqueue).toHaveBeenCalledWith({
        type: 'marketplace.offer.stockRestore',
        connectionId,
        payload: { schemaVersion: 1, internalOrderId: 'ol_order_cancel' },
        options: { dedupeKey: `marketplace:${connectionId}:stockRestore:ol_order_cancel` },
      });
    });

    it('should still relay the cancel when the stock-restore enqueue fails (E2E-23)', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      jobQueue.enqueue.mockRejectedValueOnce(new Error('queue down'));

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderLifecycleRelay.relay).toHaveBeenCalled();
    });

    it('does NOT mark the record cancelled when the order was never ingested (no internal mapping) — instead records a durable early-cancellation signal (#2069)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderRecordService.markCancelled).not.toHaveBeenCalled();
      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalledWith(
        connectionId,
        externalOrderId,
        expect.any(Date)
      );
      expect(orderLifecycleRelay.relay).not.toHaveBeenCalled();
    });

    it('hydrates and persists an order whose only event was its cancellation, with no routing or mirror (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_cancelled_only');
      const hydrated = { externalOrderId, status: 'cancelled', items: [] } as unknown as Awaited<
        ReturnType<OrderSourcePort['getOrder']>
      >;
      orderSource.getOrder.mockResolvedValue(hydrated);

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        hydrated,
        'ol_order_cancelled_only',
        null,
        connectionId,
        'evt-1'
      );
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      expect(orderRecordService.persistOrder).not.toHaveBeenCalled();
      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('keeps only the cancellation signal when the source reports the unknown order as not found (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      orderSource.getOrder.mockRejectedValue(
        Object.assign(new Error('not found'), { statusCode: 404 })
      );

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
      expect(identifierMapping.getOrCreateInternalId).not.toHaveBeenCalled();
    });

    it('rethrows a transient hydrate failure so the job retries, keeping the signal (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      orderSource.getOrder.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 503 }));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled')
      ).rejects.toThrow('boom');

      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
    });

    it('rethrows a persist failure for a hydrated cancelled order (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_cancelled_only');
      orderSource.getOrder.mockResolvedValue({
        externalOrderId,
        status: 'cancelled',
        items: [],
      } as unknown as Awaited<ReturnType<OrderSourcePort['getOrder']>>);
      orderRecordService.persistIncomingSnapshot.mockRejectedValueOnce(new Error('db down'));

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled')
      ).rejects.toThrow('db down');
    });

    it('keeps only the signal when the connection is not an order source (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      integrationsService.getCapabilityAdapter.mockRejectedValueOnce(
        new CapabilityNotSupportedException('some.adapter', 'OrderSource')
      );

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderRecordService.recordEarlyCancellationSignal).toHaveBeenCalled();
      expect(orderRecordService.persistIncomingSnapshot).not.toHaveBeenCalled();
    });

    it('resolves the buyer for a hydrated cancelled order like ordinary ingestion (#4032)', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_cancelled_only');
      const hydrated = {
        externalOrderId,
        status: 'cancelled',
        items: [],
        customerExternalId: 'buyer-1',
        customerEmail: 'b@example.com',
      } as unknown as Awaited<ReturnType<OrderSourcePort['getOrder']>>;
      orderSource.getOrder.mockResolvedValue(hydrated);
      customerIdentityResolver.resolveCustomerIdentity.mockResolvedValue({
        internalCustomerId: 'ol_customer_1',
      } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderRecordService.persistIncomingSnapshot).toHaveBeenCalledWith(
        hydrated,
        'ol_order_cancelled_only',
        'ol_customer_1',
        connectionId,
        'evt-1'
      );
    });

    it('propagates a failure recording the early-cancellation signal (#2069) — unlike the known-order branch, there is no relay to protect', async () => {
      identifierMapping.getInternalId.mockResolvedValue(null);
      orderRecordService.recordEarlyCancellationSignal.mockRejectedValueOnce(
        new Error('db unavailable')
      );

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled')
      ).rejects.toThrow('db unavailable');
    });

    it('does NOT mark the record cancelled on a destination-echo cancel', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'allegro-connection',
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1', 'cancelled');

      expect(orderRecordService.markCancelled).not.toHaveBeenCalled();
    });

    it('still relays to destinations when markCancelled throws (the write is best-effort, never blocking)', async () => {
      identifierMapping.getInternalId.mockResolvedValue('ol_order_cancel');
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
      } as unknown as OrderRecord);
      orderRecordService.markCancelled.mockRejectedValueOnce(new Error('db unavailable'));
      orderLifecycleRelay.relay.mockResolvedValue({
        targets: [{ connectionId: 'dest-conn-1', outcome: 'applied' }],
      });
      const errorSpy = jest.spyOn(service['logger'], 'error').mockImplementation();

      const result = await service.syncOrderFromSource(
        connectionId,
        externalOrderId,
        'evt-1',
        'cancelled'
      );

      expect(result).toEqual([]);
      expect(orderLifecycleRelay.relay).toHaveBeenCalledWith({
        internalOrderId: 'ol_order_cancel',
        originConnectionId: connectionId,
        event: { type: 'cancelled' },
      });
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to record cancellation'),
        expect.anything()
      );
    });
  });

  describe('source-amendment fact (#2283)', () => {
    const externalOrderId = 'amend-1';
    const internalOrderId = 'ol_order_amend';

    const incoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [
        {
          id: 'l1',
          productRef: { type: 'offer' as const, externalId: 'offer-l1' },
          quantity: 1,
          price: 10,
          sku: 'SKU-l1',
        },
      ],
      totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
      createdAt: '2026-08-01T00:00:00Z',
      updatedAt: '2026-08-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue(internalOrderId);
      orderSource.getOrder.mockResolvedValue(incoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: true,
        internalProductId: 'ol_product_1',
        internalVariantId: 'ol_variant_1',
      });
    });

    const priorWithQuantity = (quantity: number): OrderRecord => {
      const snapshot = { status: 'BOUGHT', items: [{ id: 'l1', quantity, sku: 'SKU-l1' }] };
      return {
        sourceConnectionId: connectionId,
        orderSnapshot: snapshot,
        channelSnapshot: snapshot,
      } as unknown as OrderRecord;
    };

    it('should record the fact once with the observed changes when the source amended the order', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment).toHaveBeenCalledTimes(1);
      expect(orderRecordService.recordAmendment).toHaveBeenCalledWith(
        internalOrderId,
        expect.any(Date),
        [
          {
            kind: 'line-quantity-changed',
            lineId: 'l1',
            sku: 'SKU-l1',
            fromQuantity: 3,
            toQuantity: 1,
          },
        ]
      );
    });

    it('should record the fact BEFORE the snapshot write that would destroy the evidence', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment.mock.invocationCallOrder[0]).toBeLessThan(
        orderRecordService.persistIncomingSnapshot.mock.invocationCallOrder[0]
      );
    });

    it('should not record anything on an identical re-poll', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(1));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment).not.toHaveBeenCalled();
    });

    it('should reconcile the packing work on a re-ingest after the snapshot is persisted (#3961)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(sourceAmendmentEffects.reconcile).toHaveBeenCalledWith({ internalOrderId });
      expect(sourceAmendmentEffects.reconcile.mock.invocationCallOrder[0]).toBeGreaterThan(
        orderRecordService.persistOrder.mock.invocationCallOrder[0]
      );
    });

    it('should still reconcile on an identical re-poll, so a failed earlier attempt is finished (#3961)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(1));

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(sourceAmendmentEffects.reconcile).toHaveBeenCalledTimes(1);
    });

    it('should not reconcile on the first ingestion of an order (#3961)', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(sourceAmendmentEffects.reconcile).not.toHaveBeenCalled();
    });

    describe('the label of a box the source change closed (#4657)', () => {
      const HOLDER = 'conn-holder';
      const labelJobs = () =>
        jobQueue.enqueue.mock.calls
          .map(([job]) => job)
          .filter((job) => job.type === 'fulfillment.work.autoDispatch');
      const closing = (...parcels: { workId: string; connectionId: string | null }[]) =>
        sourceAmendmentEffects.reconcile.mockResolvedValue({
          outcome: 'applied',
          lines: [],
          cause: null,
          closedParcels: parcels.map((parcel) => ({ ...parcel, closedAt: new Date() })),
        });
      const holderConfig = (config: Record<string, unknown>) =>
        connections.get.mockResolvedValue({ id: HOLDER, config } as never);

      beforeEach(() => {
        orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));
      });

      it('should enqueue the label job when the holder buys labels on parcel close', async () => {
        closing({ workId: 'w1', connectionId: HOLDER });
        holderConfig({ autoDispatch: { enabled: true, trigger: 'on-parcel-closed' } });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(connections.get).toHaveBeenCalledWith(HOLDER);
        expect(labelJobs()).toEqual([
          {
            type: 'fulfillment.work.autoDispatch',
            connectionId: HOLDER,
            payload: { schemaVersion: 1, workId: 'w1', orderId: internalOrderId },
            options: { dedupeKey: 'fulfillment:autoDispatch:w1' },
          },
        ]);
      });

      it.each([
        ['on-accept', { autoDispatch: { enabled: true, trigger: 'on-accept' } }],
        ['automatic labels off', { autoDispatch: { enabled: false, trigger: 'on-parcel-closed' } }],
        ['no automatic label settings', {}],
      ])('should enqueue no label job when the holder has %s', async (_label, config) => {
        closing({ workId: 'w1', connectionId: HOLDER });
        holderConfig(config);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(labelJobs()).toEqual([]);
      });

      it('should skip a box with no holder, because a job needs a connection', async () => {
        closing({ workId: 'w1', connectionId: null });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(connections.get).not.toHaveBeenCalled();
        expect(labelJobs()).toEqual([]);
      });

      it('should finish the ingestion and still try the next box when one box fails', async () => {
        closing(
          { workId: 'w1', connectionId: 'conn-gone' },
          { workId: 'w2', connectionId: HOLDER }
        );
        connections.get.mockImplementation((id: string) =>
          id === HOLDER
            ? Promise.resolve({
                id: HOLDER,
                config: { autoDispatch: { enabled: true, trigger: 'on-parcel-closed' } },
              } as never)
            : Promise.reject(new Error('connection gone'))
        );

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).resolves.toBeDefined();

        expect(labelJobs().map((job) => job.options?.dedupeKey)).toEqual([
          'fulfillment:autoDispatch:w2',
        ]);
      });
    });

    it('should diff against the CHANNEL snapshot so an operator edit is never reported as a source amendment (#3542)', async () => {
      // The effective view says 1 (the operator lowered it); the channel still says 1
      // and the source re-reports 1. Diffing the effective view against an incoming 3
      // would be the false positive; here the channel original is what is compared.
      orderSource.getOrder.mockResolvedValue({
        ...incoming,
        items: [{ ...incoming.items[0], quantity: 3 }],
        totals: { ...incoming.totals, total: 30 },
      });
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: connectionId,
        orderSnapshot: { status: 'BOUGHT', items: [{ id: 'l1', quantity: 1, sku: 'SKU-l1' }] },
        channelSnapshot: { status: 'BOUGHT', items: [{ id: 'l1', quantity: 3, sku: 'SKU-l1' }] },
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment).not.toHaveBeenCalled();
    });

    it('should persist the channel order but hand everything after it the order as edited (#3542)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...incoming,
        items: [{ ...incoming.items[0], quantity: 3 }],
        totals: { ...incoming.totals, subtotal: 30, total: 30 },
      });
      orderRecordService.getOrderRecord.mockResolvedValue(null);
      orderRecordService.persistOrder.mockResolvedValueOnce({
        shippingAddressHash: null,
        orderEdits: {
          v: 1,
          rev: 1,
          lines: {
            l1: {
              changeId: 'chg-1',
              editedAt: '2026-10-26T10:00:00.000Z',
              editedBy: null,
              quantity: 1,
            },
          },
        },
      } as never);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      const persisted = orderRecordService.persistOrder.mock.calls[0][0];
      expect(persisted.items[0].quantity).toBe(3);
      expect(persisted.totals.total).toBe(30);

      const request = orderSyncService.syncOrder.mock.calls[0][0];
      expect(request.order.items[0].quantity).toBe(1);
      expect(request.order.totals.total).toBe(10);
    });

    it('should not record anything on a first ingestion', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment).not.toHaveBeenCalled();
    });

    it('should not record anything on the destination-echo skip', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue({
        sourceConnectionId: 'some-other-connection',
        orderSnapshot: { items: [{ id: 'l1', quantity: 99 }] },
      } as unknown as OrderRecord);

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(orderRecordService.recordAmendment).not.toHaveBeenCalled();
    });

    it('should still record the fact when item resolution later throws', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: false,
        productRef: { type: 'offer', externalId: 'unmapped' },
        reason: 'no mapping',
        kind: 'missing_mapping' as const,
      });

      await expect(
        service.syncOrderFromSource(connectionId, externalOrderId)
      ).resolves.toEqual([]);

      expect(orderRecordService.recordAmendment).toHaveBeenCalledTimes(1);
    });

    it('should not fail the ingestion when recording the fact throws', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(priorWithQuantity(3));
      orderRecordService.recordAmendment.mockRejectedValueOnce(new Error('db down'));
      const errorSpy = jest
        .spyOn((service as unknown as { logger: { error: jest.Mock } }).logger, 'error')
        .mockImplementation(() => undefined);

      await expect(service.syncOrderFromSource(connectionId, externalOrderId)).resolves.toEqual([]);

      expect(orderRecordService.persistOrder).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to record source amendment'),
        expect.anything()
      );
    });
  });

  describe('tax-rate journal - channel observations (#2250, ADR-063 § 4)', () => {
    const externalOrderId = 'checkout-journal';

    const incomingWith = (
      items: Array<{ id: string; externalId: string; taxRate?: string }>
    ): IncomingOrder => ({
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: items.map((i) => ({
        id: i.id,
        productRef: { type: 'offer' as const, externalId: i.externalId },
        quantity: 1,
        price: 9.99,
        ...(i.taxRate === undefined ? {} : { taxRate: i.taxRate }),
      })),
      totals: { subtotal: 9.99, tax: 0, shipping: 0, total: 9.99, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    });

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_journal');
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: true,
        internalProductId: 'p-1',
        internalVariantId: 'v-1',
      });
    });

    it('records a channel entry for a line whose source reported its own rate', async () => {
      orderSource.getOrder.mockResolvedValue(
        incomingWith([{ id: 'item-1', externalId: 'offer-a', taxRate: '8' }])
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(taxRateJournal.record).toHaveBeenCalledTimes(1);
      expect(taxRateJournal.record).toHaveBeenCalledWith({
        productId: 'p-1',
        variantId: 'v-1',
        connectionId,
        origin: 'channel',
        taxRate: '8',
      });
    });

    it('records nothing when the channel reported no rate', async () => {
      orderSource.getOrder.mockResolvedValue(
        incomingWith([{ id: 'item-1', externalId: 'offer-a' }])
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(taxRateJournal.record).not.toHaveBeenCalled();
    });

    it('records nothing for a blank channel rate', async () => {
      orderSource.getOrder.mockResolvedValue(
        incomingWith([{ id: 'item-1', externalId: 'offer-a', taxRate: '   ' }])
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(taxRateJournal.record).not.toHaveBeenCalled();
    });

    it('records the CHANNEL value even when the shop rate wins the line', async () => {
      // The line settles on the shop's 23, but the journal must still record
      // that the channel said 8 - otherwise the disagreement is unattributable.
      productsService.getEffectiveTaxRate = jest.fn().mockResolvedValue({
        code: '23',
        countryIso2: 'PL',
        readAt: new Date('2026-02-01T00:00:00Z'),
      });
      orderSource.getOrder.mockResolvedValue(
        incomingWith([{ id: 'item-1', externalId: 'offer-a', taxRate: '8' }])
      );

      await service.syncOrderFromSource(connectionId, externalOrderId);

      expect(taxRateJournal.record).toHaveBeenCalledWith(
        expect.objectContaining({ origin: 'channel', taxRate: '8' })
      );
      const persistedOrder = orderRecordService.persistOrder.mock.calls[0][0];
      expect(persistedOrder.items[0]).toMatchObject({ taxRate: '23', taxSource: 'shop' });
    });

    it('never fails the ingestion when the journal write throws', async () => {
      taxRateJournal.record.mockRejectedValue(new Error('journal down'));
      orderSource.getOrder.mockResolvedValue(
        incomingWith([{ id: 'item-1', externalId: 'offer-a', taxRate: '8' }])
      );

      await expect(service.syncOrderFromSource(connectionId, externalOrderId)).resolves.toEqual([]);
      expect(orderRecordService.persistOrder).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * #2396 — the fulfilment ingestion intercept, characterisation half.
   *
   * DESIGN §5.1's survival property: **a router-less install runs
   * byte-identically to today**. This block is written to pass on UNMODIFIED
   * code and to keep passing after the intercept lands — if it ever fails, the
   * intercept has changed the pass-through, which is the one thing it may not
   * do.
   *
   * The `syncOrder` argument is asserted as a WHOLE OBJECT rather than
   * field-by-field, because the defect being guarded against is an EXTRA key
   * (`destinationConnectionIds`) appearing on the pass-through arm. A
   * `objectContaining` / per-field assertion cannot see an added key, so it
   * would pass through exactly the regression this exists to catch.
   */
  describe('fulfilment ingestion intercept — characterisation (#2396)', () => {
    const externalOrderId = 'checkout-char';
    const charIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [
        {
          id: 'line-1',
          productRef: { type: 'variant' as const, externalId: 'ext-v1' },
          quantity: 1,
          price: 10,
        },
      ],
      totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_char');
      orderSource.getOrder.mockResolvedValue(charIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: true,
        internalProductId: 'ol_product_1',
        internalVariantId: 'ol_variant_1',
      });
    });

    it('passes syncOrder a byte-identical request on a router-less install', async () => {
      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1');

      expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);

      const request = orderSyncService.syncOrder.mock.calls[0][0];

      // Whole-object equality: the key set is the assertion. An intercept that
      // starts passing `destinationConnectionIds: undefined` EXPLICITLY would
      // still satisfy this (the key is absent from neither side under
      // `toEqual`'s undefined-insensitivity), but one that passes `[]` — the
      // "router selected nobody" value — fails loudly. That is the intended
      // sensitivity: `[]` on a router-less install stops all provisioning.
      expect(request).toEqual({
        order: expect.objectContaining({ id: 'ol_order_char' }),
        sourceConnectionId: connectionId,
        sourceEventId: 'evt-1',
      });
      expect(request.destinationConnectionIds).toBeUndefined();
    });

    it("hands the source's payment method to the sync as the payment-mapping key (#3474)", async () => {
      orderSource.getOrder.mockResolvedValue({
        ...charIncoming,
        sourcePaymentMethod: 'CASH_ON_DELIVERY',
      });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1');

      const request = orderSyncService.syncOrder.mock.calls[0][0];
      expect(request.order.sourcePaymentMethod).toBe('CASH_ON_DELIVERY');
    });

    it('hands the neutral payment method to the sync, as reported (#3294)', async () => {
      orderSource.getOrder.mockResolvedValue({
        ...charIncoming,
        paymentMethod: 'bank_transfer',
      });

      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1');

      const request = orderSyncService.syncOrder.mock.calls[0][0];
      expect(request.order.paymentMethod).toBe('bank_transfer');
    });

    it('never writes a fulfilment block reason on a router-less install', async () => {
      await service.syncOrderFromSource(connectionId, externalOrderId, 'evt-1');

      // `markFulfillmentBlock` does not exist on the service before #2396; the
      // mock carries it from the outset so this assertion is meaningful both
      // before and after. A non-null write here would mean the pass-through arm
      // is reporting a block that no operator can act on.
      // Read through a structural cast rather than the interface: this test is
      // written to run BEFORE `markFulfillmentBlock` exists on
      // `IOrderRecordService`, which is what makes it a characterisation of
      // today's behaviour rather than a test of the change.
      const writer = orderRecordService as unknown as {
        markFulfillmentBlock?: jest.Mock;
      };
      const calls = writer.markFulfillmentBlock?.mock.calls ?? [];
      for (const [, block] of calls) {
        expect(block).toBeNull();
      }
    });
  });

  /**
   * #2396 — the fulfilment ingestion intercept, behaviour half.
   *
   * The characterisation block above pins that a router-less install is
   * unchanged. This one pins what the intercept does once a router IS in play,
   * and — just as importantly — what it must NOT persist.
   */
  describe('fulfilment ingestion intercept — behaviour (#2396)', () => {
    const externalOrderId = 'checkout-int';
    const interceptIncoming = {
      externalOrderId,
      orderNumber: externalOrderId,
      status: 'BOUGHT',
      items: [
        {
          id: 'line-1',
          productRef: { type: 'variant' as const, externalId: 'ext-v1' },
          quantity: 1,
          price: 10,
        },
      ],
      totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
      shippingAddress: {
        firstName: 'A',
        lastName: 'B',
        address1: 'x',
        city: 'Warsaw',
        postalCode: '00-001',
        country: 'PL',
      },
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    };

    /** A connection claiming A2 (`config-only`, so capability lists are irrelevant). */
    const routerConnection = (id: string) => ({
      id,
      status: 'active',
      enabledCapabilities: [],
      config: { sourcingAuthority: { enabled: true } },
    });

    const markBlock = () =>
      orderRecordService.markFulfillmentBlock as jest.MockedFunction<
        IOrderRecordService['markFulfillmentBlock']
      >;

    beforeEach(() => {
      identifierMapping.getOrCreateInternalId.mockResolvedValue('ol_order_int');
      orderSource.getOrder.mockResolvedValue(interceptIncoming);
      integrationsService.getCapabilityAdapter.mockResolvedValue(orderSource);
      orderSyncService.syncOrder.mockResolvedValue([]);
      orderItemRefResolver.tryResolve.mockResolvedValue({
        resolved: true,
        internalProductId: 'ol_product_1',
        internalVariantId: 'ol_variant_1',
      });
      resolveRouterMock.mockResolvedValue(null);
    });

    describe('the ambiguous arm', () => {
      beforeEach(() => {
        // Two connections both claiming A2 — `multiple-scoped-holders`, which
        // `isFulfillmentRouterUnroutable` reports as uncommittable.
        connections.list.mockResolvedValue([
          routerConnection('conn-a'),
          routerConnection('conn-b'),
        ] as never);
      });

      it("follows today's path — the order still reaches its destinations", async () => {
        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        expect(
          orderSyncService.syncOrder.mock.calls[0][0].destinationConnectionIds
        ).toBeUndefined();
      });

      // #3480: an order that will not be routed keeps the dispatch-routing stamp.
      it('should stamp the hold from the dispatch routing, not as published', async () => {
        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
      });

      it('persists NOTHING — #2352 already reports A2-A at order grain', async () => {
        // THE assertion this arm exists for. `'sourcing-ambiguous'` (spec row
        // A2-A) is derived on every read by `resolveAuthorities` with
        // `counted: true` and `surfaces: ['order','connection']`. Persisting a
        // reason here too would double-count `Needs attention (N)` — the one
        // number an operator acts on — and a double-counted badge teaches them
        // the count is noise.
        //
        // Written as "never called with a non-null reason" rather than "never
        // called": the level-triggered clear legitimately writes `null` here.
        await service.syncOrderFromSource(connectionId, externalOrderId);

        for (const [, block] of markBlock().mock.calls) {
          expect(block).toBeNull();
        }
      });
    });

    // #3487 — an order from the operator's own shop (a product master) is not
    // routed: it stays in the shop and is packed there. Otherwise the same
    // parcel would be on the pack bench AND in the shop's back office.
    describe("an order from the operator's own shop (#3487, #4452)", () => {
      const router = { route: jest.fn() };

      /**
       * The connection the order was ingested through. Marked as packed in the
       * shop by default (#4452): without that answer a catalogue shop routes.
       */
      const sourceConnection = (
        enabledCapabilities: string[],
        config: Record<string, unknown> = { ownShopOrdersBypassRouting: true }
      ) => ({
        id: connectionId,
        status: 'active',
        enabledCapabilities,
        config,
      });

      beforeEach(() => {
        resolveRouterMock.mockResolvedValue(router as never);
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });
      });

      it("should not route the order and should follow today's path when its source is a catalogue shop marked as packed in the shop", async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['ProductMaster', 'InventoryMaster', 'OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(resolveRouterMock).not.toHaveBeenCalled();
        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        expect(
          jobQueue.enqueue.mock.calls.filter(
            ([request]) => request.type === 'fulfillment.work.dispatch'
          )
        ).toEqual([]);
      });

      // #3480 x #3487 — the own-shop rule is part of the ONE routing answer the
      // hold's insert-only `atpEffect` is decided from. Checked only in the
      // intercept, the hold would be stamped `published` for an order that is
      // never routed, while the shop has already lowered its own stock.
      it('should not hold the own-shop order as published', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['ProductMaster', 'OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
        expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
        expect(connections.list).toHaveBeenCalledTimes(1);
      });

      it('should persist no fulfilment block when the own-shop order is not routed', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['ProductMaster', 'OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        for (const [, block] of markBlock().mock.calls) {
          expect(block).toBeNull();
        }
      });

      // Checked BEFORE router selection, so an A2 ambiguity is not even
      // consulted for an order that is never routed.
      it("should follow today's path for an own-shop order even when the A2 claim is ambiguous", async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-a'),
          routerConnection('conn-b'),
          sourceConnection(['ProductMaster', 'OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      // #4452 — the bug: a sales channel that is also the catalogue used to be
      // skipped on ProductMaster alone. No answer (every pre-#4452 connection)
      // now routes, which is the safe direction for an un-migrated install.
      it('should route an order from a catalogue shop the operator never marked as packed in the shop', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['ProductMaster', 'OrderSource'], {}),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });

      it('should route an order from a catalogue shop marked as packed in OpenLinker', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['ProductMaster', 'OrderSource'], { ownShopOrdersBypassRouting: false }),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
      });

      it('should still route a marketplace order whose source has no ProductMaster', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          sourceConnection(['OrderSource', 'OfferManager']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });
    });

    // #3488 — an order whose delivery method an ADR-012 rule routes to
    // `omp_fulfilled` is shipped by that system, so it is not routed too.
    describe('an order another system ships (#3488)', () => {
      const router = { route: jest.fn() };

      /** A marketplace source connection — not a product master. */
      const marketplaceSource = {
        id: connectionId,
        status: 'active',
        enabledCapabilities: ['OrderSource', 'OfferManager'],
        config: {},
      };

      const resolveTo = (processorKind: string, source: 'rule' | 'default') =>
        fulfillmentRouting.resolve.mockResolvedValue({
          processorKind,
          processorConnectionId: source === 'rule' ? 'processor-1' : null,
          source,
          processorAvailable: true,
        } as never);

      beforeEach(() => {
        resolveRouterMock.mockResolvedValue(router as never);
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          marketplaceSource,
        ] as never);
      });

      it("should not route the order and should follow today's path when a rule resolves omp_fulfilled", async () => {
        resolveTo('omp_fulfilled', 'rule');

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(resolveRouterMock).not.toHaveBeenCalled();
        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        for (const [, block] of markBlock().mock.calls) {
          expect(block).toBeNull();
        }
      });

      // #3480 x #3488 — the rule is part of the ONE routing answer the hold's
      // insert-only `atpEffect` is decided from, so an order another system
      // ships is never held `published` by OpenLinker.
      it('should not hold the order as published when a rule resolves omp_fulfilled', async () => {
        resolveTo('omp_fulfilled', 'rule');

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
        expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
        expect(fulfillmentRouting.resolve).toHaveBeenCalledTimes(1);
      });

      it('should still route an order whose delivery method resolves to an OL-managed carrier', async () => {
        resolveTo('ol_managed_carrier', 'rule');

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });

      // The default is omp_fulfilled too; only a matched rule is a positive answer.
      it('should still route an order no fulfilment routing rule covers', async () => {
        resolveTo('omp_fulfilled', 'default');

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });

      // Unknown is not an answer: routing on it could ship a parcel twice.
      it('should NOT route an order whose fulfilment routing cannot be resolved', async () => {
        fulfillmentRouting.resolve.mockRejectedValue(new Error('routing store unreachable'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      // The reservation's atpEffect and the routing skip share one resolution.
      it('should resolve the fulfilment routing only once per ingestion', async () => {
        resolveTo('ol_managed_carrier', 'rule');

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
        expect(fulfillmentRouting.resolve).toHaveBeenCalledTimes(1);
      });
    });

    // #3455 — an order the product master already received (a `synced`
    // destination row) before routing was switched on is not routed again on
    // re-ingest: it would be packed twice and its stock lowered twice (#3453).
    describe('an order the source ships itself (#3636)', () => {
      const router = { route: jest.fn() };

      const marketplaceSource = {
        id: connectionId,
        status: 'active',
        enabledCapabilities: ['OrderSource', 'OfferManager'],
        config: {},
      };

      beforeEach(() => {
        resolveRouterMock.mockResolvedValue(router as never);
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          marketplaceSource,
        ] as never);
      });

      it("should not route the order and should follow today's path when the source asserts it ships it", async () => {
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          fulfilledBySource: true,
        } as never);
        // No `omp_fulfilled` rule exists: the source's own statement is enough.
        fulfillmentRouting.resolve.mockResolvedValue({
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'processor-1',
          source: 'rule',
          processorAvailable: true,
        } as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        expect(
          (
            orderRecordService.markFulfillmentRoutingSkip as jest.MockedFunction<
              IOrderRecordService['markFulfillmentRoutingSkip']
            >
          ).mock.calls.at(-1)
        ).toEqual(['ol_order_int', 'source-fulfilled']);
      });

      // First match wins: the cheaper, more specific sentences outrank this one.
      it('should record own-shop-order when an own-shop order is also source-fulfilled', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          {
            ...marketplaceSource,
            enabledCapabilities: ['ProductMaster', 'OrderSource'],
            config: { ownShopOrdersBypassRouting: true },
          },
        ] as never);
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          fulfilledBySource: true,
        } as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(
          (
            orderRecordService.markFulfillmentRoutingSkip as jest.MockedFunction<
              IOrderRecordService['markFulfillmentRoutingSkip']
            >
          ).mock.calls.at(-1)
        ).toEqual(['ol_order_int', 'own-shop-order']);
      });

      it('should record mirrored-before-routing when a mirrored order is also source-fulfilled', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          fulfilledBySource: true,
        } as never);
        orderRecordService.getOrderRecord.mockResolvedValue({
          sourceConnectionId: connectionId,
          syncStatus: [{ destinationConnectionId: 'shop-1', status: 'synced' }],
        } as unknown as OrderRecord);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(
          (
            orderRecordService.markFulfillmentRoutingSkip as jest.MockedFunction<
              IOrderRecordService['markFulfillmentRoutingSkip']
            >
          ).mock.calls.at(-1)
        ).toEqual(['ol_order_int', 'mirrored-before-routing']);
      });

      // The hold must not subtract stock for a parcel OpenLinker will not pick,
      // even when a rule says OpenLinker would ship that delivery method.
      it('should hold a source-fulfilled order as diagnostic even when a rule names ol_managed_carrier', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          fulfilledBySource: true,
        } as never);
        fulfillmentRouting.resolve.mockResolvedValue({
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'processor-1',
          source: 'rule',
          processorAvailable: true,
        } as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
        expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
      });

      it('should still route an order whose source asserts nothing', async () => {
        orderSource.getOrder.mockResolvedValue(interceptIncoming as never);
        fulfillmentRouting.resolve.mockResolvedValue({
          processorKind: 'ol_managed_carrier',
          processorConnectionId: 'processor-1',
          source: 'rule',
          processorAvailable: true,
        } as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
      });
    });

    describe('an order mirrored before routing was switched on (#3455)', () => {
      const router = { route: jest.fn() };

      const marketplaceSource = {
        id: connectionId,
        status: 'active',
        enabledCapabilities: ['OrderSource', 'OfferManager'],
        config: {},
      };

      const existingWith = (syncStatus: Array<Record<string, unknown>>) =>
        ({ sourceConnectionId: connectionId, syncStatus }) as unknown as OrderRecord;

      beforeEach(() => {
        resolveRouterMock.mockResolvedValue(router as never);
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          marketplaceSource,
        ] as never);
      });

      it("should not route the order and should follow today's path when a destination already has it", async () => {
        orderRecordService.getOrderRecord.mockResolvedValue(
          existingWith([
            { destinationConnectionId: 'shop-1', status: 'synced', externalOrderId: '42' },
          ])
        );

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(resolveRouterMock).not.toHaveBeenCalled();
        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        expect(
          jobQueue.enqueue.mock.calls.filter(
            ([request]) => request.type === 'fulfillment.work.dispatch'
          )
        ).toEqual([]);
      });

      // #3480 x #3455 — the rule is part of the ONE routing answer the hold's
      // insert-only `atpEffect` is decided from: the product master already has
      // this order and lowers its own stock, so OpenLinker must not hold it
      // `published` as well.
      it('should not hold the order as published when a destination already has it', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue(
          existingWith([
            { destinationConnectionId: 'shop-1', status: 'synced', externalOrderId: '42' },
          ])
        );

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
        expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('diagnostic');
      });

      it('should still route a new order ingested for the first time', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue(null);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });

      // A failed or withheld row means the destination does NOT have the order.
      it('should still route an order whose destination rows are only failed or pending', async () => {
        orderRecordService.getOrderRecord.mockResolvedValue(
          existingWith([
            { destinationConnectionId: 'shop-1', status: 'failed', error: 'boom' },
            { destinationConnectionId: 'shop-2', status: 'pending' },
          ])
        );

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
      });
    });

    // #3455 — why an order was deliberately not routed is persisted on the order,
    // one field for all four rules, and only while a connection claims A2.
    describe('the persisted routing skip reason (#3455)', () => {
      const router = { route: jest.fn() };

      // Marked as packed in the shop, so a ProductMaster source is an own shop (#4452).
      const source = (enabledCapabilities: string[]) => ({
        id: connectionId,
        status: 'active',
        enabledCapabilities,
        config: { ownShopOrdersBypassRouting: true },
      });

      const markSkip = () =>
        orderRecordService.markFulfillmentRoutingSkip as jest.MockedFunction<
          IOrderRecordService['markFulfillmentRoutingSkip']
        >;

      beforeEach(() => {
        resolveRouterMock.mockResolvedValue(router as never);
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });
      });

      it("should record own-shop-order for an order from the operator's own shop", async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['ProductMaster', 'OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', 'own-shop-order');
      });

      it('should record mirrored-before-routing for an order a destination already has', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['OrderSource']),
        ] as never);
        orderRecordService.getOrderRecord.mockResolvedValue({
          sourceConnectionId: connectionId,
          syncStatus: [{ destinationConnectionId: 'shop-1', status: 'synced' }],
        } as unknown as OrderRecord);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', 'mirrored-before-routing');
      });

      it('should record shipped-by-other-system for an order a rule routes to omp_fulfilled', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['OrderSource']),
        ] as never);
        fulfillmentRouting.resolve.mockResolvedValue({
          processorKind: 'omp_fulfilled',
          processorConnectionId: 'shop-1',
          source: 'rule',
          processorAvailable: true,
          parcelProfile: null,
          providerServiceId: null,
        });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', 'shipped-by-other-system');
      });

      // First match wins: "it is from your shop" is the most useful sentence.
      it('should record own-shop-order when an own-shop order was also mirrored before routing', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['ProductMaster', 'OrderSource']),
        ] as never);
        orderRecordService.getOrderRecord.mockResolvedValue({
          sourceConnectionId: connectionId,
          syncStatus: [{ destinationConnectionId: 'shop-1', status: 'synced' }],
        } as unknown as OrderRecord);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', 'own-shop-order');
      });

      it('should clear the reason when the order is routed', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['OrderSource']),
        ] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', null);
      });

      // With the OMS off nothing is routed, so there is nothing to explain -
      // a shop order must NOT be labelled "pack it in your shop".
      it('should record no reason for an own-shop order when no connection claims A2', async () => {
        connections.list.mockResolvedValue([source(['ProductMaster', 'OrderSource'])] as never);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).toHaveBeenCalledWith('ol_order_int', null);
      });

      // Fail-open intercept: a transient failure must not erase a true reason.
      it('should leave the stored reason untouched when the intercept fails', async () => {
        connections.list.mockRejectedValue(new Error('connections unreachable'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markSkip()).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      it('should not fail ingestion when persisting the reason throws', async () => {
        connections.list.mockResolvedValue([
          routerConnection('conn-oms'),
          source(['ProductMaster', 'OrderSource']),
        ] as never);
        markSkip().mockRejectedValue(new Error('db down'));

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).resolves.toBeDefined();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });
    });

    describe('the selected arm', () => {
      const router = { route: jest.fn() };

      beforeEach(() => {
        connections.list.mockResolvedValue([routerConnection('conn-a')] as never);
        resolveRouterMock.mockResolvedValue(router as never);
      });

      it('HOLDS a routed order — no destination mirror, no syncStatus row', async () => {
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });

        const results = await service.syncOrderFromSource(connectionId, externalOrderId);

        // A hold that still mirrors the order into the shop is not a hold.
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
        expect(results).toEqual([]);
      });

      it('should route nothing and send the order nowhere while it waits for a fraud review (#3597)', async () => {
        orderHolds.getOpenHold.mockResolvedValue({ needsFraudReview: true });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(
          jobQueue.enqueue.mock.calls.filter(([r]) => r.type.startsWith('fulfillment.work.'))
        ).toHaveLength(0);
      });

      it('should route an order held for another reason', async () => {
        orderHolds.getOpenHold.mockResolvedValue({ needsFraudReview: false });
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
      });

      it('persists nothing for a routed order — the work object is the explanation', async () => {
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        for (const [, block] of markBlock().mock.calls) {
          expect(block).toBeNull();
        }
      });

      // #3480 — the routed order's hold counts the sold units from the moment it
      // is routed; the sale decrement then consumes it.
      describe("stamping the routed order's hold (#3480)", () => {
        beforeEach(() => {
          routingCommit.route.mockResolvedValue({
            status: 'routed',
            decisionId: 'dec-1',
            works: [{ workId: 'w-1', assignedConnectionId: 'holder-1' }],
          });
        });

        it('should hold the units as published, whatever the dispatch routing says', async () => {
          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(reservationService.reserveForOrder).toHaveBeenCalledTimes(1);
          expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('published');
          // The ADR-012 dispatch routing (default `omp_fulfilled` -> diagnostic)
          // does not decide the stamp of an order OpenLinker routes. It IS read
          // once — #3488's "another system ships it" rule needs it — and that one
          // resolution is shared, never repeated.
          expect(fulfillmentRouting.resolve).toHaveBeenCalledTimes(1);
        });

        // The intercept enqueues the sale decrement, which consumes the hold — so
        // the hold must already exist when that job can run.
        it('should record the hold before the order is routed', async () => {
          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(reservationService.reserveForOrder.mock.invocationCallOrder[0]).toBeLessThan(
            routingCommit.route.mock.invocationCallOrder[0]
          );
        });

        it('should resolve the router once for both the hold and the intercept', async () => {
          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(resolveRouterMock).toHaveBeenCalledTimes(1);
          expect(connections.list).toHaveBeenCalledTimes(1);
        });

        // #3485: an address-less order is HELD in OpenLinker rather than mirrored
        // to a product master, so its units are OpenLinker's to promise from the
        // start. The stamp is insert-only, so the later route keeps it and the
        // sale decrement consumes it — the units are still counted once.
        it('should hold the units as published when the order carries no shipping address', async () => {
          orderSource.getOrder.mockResolvedValue({
            ...interceptIncoming,
            shippingAddress: undefined,
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(reservationService.reserveForOrder.mock.calls[0][0].atpEffect).toBe('published');
          expect(routingCommit.route).not.toHaveBeenCalled();
        });
      });

      // #3453 — a routed order is never created in the product master, so its
      // stock is lowered there by an `inventory.saleDecrement` job per work.
      describe('lowering product-master stock for the routed work (#3453)', () => {
        const saleDecrementRequests = () =>
          jobQueue.enqueue.mock.calls
            .map(([request]) => request)
            .filter((request) => request.type === 'inventory.saleDecrement');

        it('should enqueue one sale decrement per routed work, scoped to the order source', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'routed',
            decisionId: 'dec-1',
            works: [
              { workId: 'w-1', assignedConnectionId: 'holder-1' },
              // A work with no holder was still SOLD — it is decremented too.
              { workId: 'w-2', assignedConnectionId: null },
            ],
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(saleDecrementRequests()).toEqual([
            {
              type: 'inventory.saleDecrement',
              // The connection the order came through — never the holder, which
              // every OMS-packed work shares (#2609).
              connectionId,
              payload: { schemaVersion: 1, workId: 'w-1', orderId: 'ol_order_int' },
              options: { dedupeKey: 'inventory:sale-decrement:w-1' },
            },
            {
              type: 'inventory.saleDecrement',
              connectionId,
              payload: { schemaVersion: 1, workId: 'w-2', orderId: 'ol_order_int' },
              options: { dedupeKey: 'inventory:sale-decrement:w-2' },
            },
          ]);
        });

        // The regression AC: a routed order is NOT created in the product master.
        it('should not create the order in any destination when it is routed', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'routed',
            decisionId: 'dec-1',
            works: [{ workId: 'w-1', assignedConnectionId: 'holder-1' }],
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
          expect(saleDecrementRequests()).toHaveLength(1);
        });

        it('should enqueue no sale decrement when routing did not route the order', async () => {
          routingCommit.route.mockResolvedValue({ status: 'contended' });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(saleDecrementRequests()).toEqual([]);
        });

        // Same fail-open guard as the dispatch producer: an escaping throw would
        // turn a routed order into "not held" and mirror it everywhere.
        it('should still hold the order when every sale decrement enqueue fails', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'routed',
            decisionId: 'dec-1',
            works: [{ workId: 'w-1', assignedConnectionId: 'holder-1' }],
          });
          jobQueue.enqueue.mockImplementation((request) =>
            request.type === 'inventory.saleDecrement'
              ? Promise.reject(new Error('redis blip'))
              : Promise.resolve(undefined as never)
          );

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        });
      });

      // #2955 — the FIRST producer of `fulfillment.work.dispatch`.
      describe('dispatching the routed work (#2955)', () => {
        const routed = (works: { workId: string; assignedConnectionId: string | null }[]) => {
          routingCommit.route.mockResolvedValue({ status: 'routed', decisionId: 'dec-1', works });
        };

        // One enqueue PER WORK, so a mid-fan-out failure is reported against
        // the single work it happened to.
        const dispatchRequests = () =>
          jobQueue.enqueue.mock.calls
            .map(([request]) => request)
            .filter((request) => request.type === 'fulfillment.work.dispatch');

        it('should enqueue one dispatch job per assigned work when the order is routed', async () => {
          routed([
            { workId: 'w-1', assignedConnectionId: 'holder-1' },
            { workId: 'w-2', assignedConnectionId: 'holder-2' },
          ]);

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(dispatchRequests()).toEqual([
            {
              type: 'fulfillment.work.dispatch',
              // The work's OWN holder, never a synthetic id (#2609).
              connectionId: 'holder-1',
              // The fixture's REAL internal order id: `expect.any(String)` would
              // pass if the implementation put the connection id here, and
              // `orderId` is what the dispatch handler loads the snapshot by.
              payload: { workId: 'w-1', orderId: 'ol_order_int', expectedAssignmentAttempt: null },
              options: { dedupeKey: 'fulfillment:dispatch:w-1' },
            },
            {
              type: 'fulfillment.work.dispatch',
              connectionId: 'holder-2',
              payload: { workId: 'w-2', orderId: 'ol_order_int', expectedAssignmentAttempt: null },
              options: { dedupeKey: 'fulfillment:dispatch:w-2' },
            },
          ]);
        });

        it('should skip the work when it carries no holder', async () => {
          routed([{ workId: 'w-1', assignedConnectionId: null }]);

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(dispatchRequests()).toEqual([]);
        });

        // The per-intent catch: one failed enqueue must not cost its siblings
        // their dispatch.
        it('should keep dispatching the remaining works when one enqueue fails', async () => {
          routed([
            { workId: 'w-1', assignedConnectionId: 'holder-1' },
            { workId: 'w-2', assignedConnectionId: 'holder-2' },
          ]);
          jobQueue.enqueue.mockRejectedValueOnce(new Error('redis blip'));

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(dispatchRequests().map((request) => request.payload)).toEqual([
            { workId: 'w-1', orderId: 'ol_order_int', expectedAssignmentAttempt: null },
            { workId: 'w-2', orderId: 'ol_order_int', expectedAssignmentAttempt: null },
          ]);
        });

        // THE guard. `enqueueRoutedDispatchJobs` runs inside
        // `interceptFulfillmentRouting`'s fail-open try, whose catch returns
        // `{held: false}` — so an unguarded throw would mirror to every
        // destination an order whose work rows are already committed, i.e.
        // fulfil it twice.
        it('should still HOLD the order when the dispatch enqueue fails', async () => {
          routed([{ workId: 'w-1', assignedConnectionId: 'holder-1' }]);
          jobQueue.enqueue.mockRejectedValue(new Error('redis is down'));

          const results = await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
          expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
          expect(results).toEqual([]);
        });

        it('should enqueue no dispatch job when routing did not produce work', async () => {
          routingCommit.route.mockResolvedValue({ status: 'contended' });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(dispatchRequests()).toEqual([]);
        });
      });

      // Typed as the real union, NOT `as never`: an `as never` table would
      // defeat the exact typing the exhaustive switch exists to give, so a
      // required field added to an outcome arm would compile here and fail only
      // in production.
      const heldOutcomes: [RoutingCommitOutcome, FulfillmentBlockReason][] = [
        [{ status: 'in-doubt', decisionId: 'dec-1', cause: 'timeout' }, 'routing-in-doubt'],
        [{ status: 'contended' }, 'routing-contended'],
        [{ status: 'skipped', reason: 'already-live-elsewhere' }, 'routing-already-live-elsewhere'],
        // #3485 — a refused plan is held too: with the OMS as the router the
        // order stays in OpenLinker instead of being created in every master.
        [
          {
            status: 'refused',
            decisionId: 'dec-1',
            reason: 'plan-not-conserving',
            unfulfillableReasons: [],
          },
          'routing-refused',
        ],
        [
          {
            status: 'refused',
            decisionId: 'dec-1',
            reason: 'plan-carries-unfulfillable',
            unfulfillableReasons: [],
          },
          'routing-refused',
        ],
      ];

      it.each(heldOutcomes)('holds and reports %j as %s', async (outcome, reason) => {
        routingCommit.route.mockResolvedValue(outcome);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(markBlock()).toHaveBeenCalledWith(
          'ol_order_int',
          expect.objectContaining({ reason })
        );
        // #2703 - `syncOrder` is never called on this branch, so the routing
        // reason an earlier run wrote is cleared HERE. Without it a stale
        // "the router sent this nowhere" would stand beside the fresh hold.
        expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenCalledWith(
          'ol_order_int',
          null
        );
      });

      const passThroughOutcomes: [RoutingCommitOutcome][] = [
        [{ status: 'skipped', reason: 'order-cancelled' }],
      ];

      it.each(passThroughOutcomes)('does NOT hold on %j', async (outcome) => {
        routingCommit.route.mockResolvedValue(outcome);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        // A cancelled order needs no hold; today's path already handles it.
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
        for (const [, block] of markBlock().mock.calls) {
          expect(block).toBeNull();
        }
      });

      it('clears a stale reason on the next transition (level-triggered)', async () => {
        // The #2100 lesson: a sticky reason outlives the condition. The
        // intercept re-decides on every transition and writes the answer
        // INCLUDING null, which is the only thing that clears it.
        routingCommit.route.mockResolvedValue({ status: 'contended' });
        await service.syncOrderFromSource(connectionId, externalOrderId);
        expect(markBlock()).toHaveBeenLastCalledWith(
          'ol_order_int',
          expect.objectContaining({ reason: 'routing-contended' })
        );

        // The operator fixes it / the peer finishes: the next transition routes.
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-9',
          works: [{ workId: 'w-9', assignedConnectionId: 'dest-1' }],
        });
        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(markBlock()).toHaveBeenLastCalledWith('ol_order_int', null);
      });

      it('clears the block of a re-ingested order whose routing answers already-routed (#4034)', async () => {
        routingCommit.route.mockResolvedValue({ status: 'contended' });
        await service.syncOrderFromSource(connectionId, externalOrderId);

        routingCommit.route.mockResolvedValue({ status: 'skipped', reason: 'already-routed' });
        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(markBlock()).toHaveBeenLastCalledWith('ol_order_int', null);
      });

      it("follows today's path when no router is wired (every install today)", async () => {
        resolveRouterMock.mockResolvedValue(null);

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      // #3485 — the router was already selected, so the claim is known to be
      // on: following today's path would create the order in every master.
      it('holds the order as routing-failed when routing throws after the router was selected', async () => {
        routingCommit.route.mockRejectedValue(new Error('routing store unreachable'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(markBlock()).toHaveBeenCalledWith('ol_order_int', {
          reason: 'routing-failed',
          detail: 'Error',
        });
      });

      // Before a router is selected OpenLinker cannot tell whether the claim is
      // on, so the old fail-open stands.
      it("degrades to today's path when the routing target cannot be resolved", async () => {
        connections.list.mockRejectedValue(new Error('connections unreachable'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      // #4033 — an order nobody has paid for yet is not routed: it is held in
      // OpenLinker, it is not mirrored, and no sale decrement or dispatch job
      // is enqueued.
      it('holds an order the routing commit skipped as awaiting payment, without lowering master stock', async () => {
        routingCommit.route.mockResolvedValue({ status: 'skipped', reason: 'awaiting-payment' });

        const results = await service.syncOrderFromSource(connectionId, externalOrderId);

        // The outcome is mocked; this proves what the intercept does with it.
        // The callback itself re-reads the stored record under the routing lock
        // (the real-DB path is in fulfillment-router-wiring.int-spec.ts).
        const input = routingCommit.route.mock.calls[0][0];
        orderRecordService.getOrderRecord.mockResolvedValue({ paymentStatus: 'awaiting' } as never);
        await expect(input.isAwaitingPayment()).resolves.toBe(true);
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(results).toEqual([]);
        expect(markBlock()).toHaveBeenCalledWith('ol_order_int', {
          reason: 'routing-awaiting-payment',
          detail: null,
        });
        const enqueuedTypes = jobQueue.enqueue.mock.calls.map(([request]) => request.type);
        expect(enqueuedTypes).not.toContain('inventory.saleDecrement');
        expect(enqueuedTypes).not.toContain('fulfillment.work.dispatch');
      });

      it('lets a cash on delivery order route before it is paid', async () => {
        await service.syncOrderFromSource(connectionId, externalOrderId);

        const input = routingCommit.route.mock.calls[0][0];
        orderRecordService.getOrderRecord.mockResolvedValue({ paymentStatus: 'cod' } as never);
        await expect(input.isAwaitingPayment()).resolves.toBe(false);
      });

      // #3485 — no shipping address: nothing to route to, and mirroring would
      // put the order in every product master.
      it('holds an order with no shipping address instead of mirroring it', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          shippingAddress: undefined,
        });

        const results = await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).not.toHaveBeenCalled();
        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        expect(orderRecordService.updateSyncStatus).not.toHaveBeenCalled();
        expect(results).toEqual([]);
        expect(markBlock()).toHaveBeenCalledWith('ol_order_int', {
          reason: 'routing-no-shipping-address',
          detail: null,
        });
      });

      it('routes a cash-on-delivery order even though nothing is paid yet', async () => {
        orderSource.getOrder.mockResolvedValue({
          ...interceptIncoming,
          paymentStatus: 'cod',
        });
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-cod',
          works: [{ workId: 'w-cod', assignedConnectionId: 'dest-1' }],
        });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(routingCommit.route).toHaveBeenCalledTimes(1);
      });

      describe('the line-unfulfillable attention (#3485)', () => {
        const markAttention = () => orderRecordService.markOmsAttention as unknown as jest.Mock;

        it('raises line-unfulfillable when the plan carried unfulfillable lines', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'refused',
            decisionId: 'dec-1',
            reason: 'plan-carries-unfulfillable',
            unfulfillableReasons: [],
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(markAttention()).toHaveBeenCalledWith('ol_order_int', 'routing', {
            kind: 'blocked',
            reason: 'line-unfulfillable',
          });
        });

        it('clears the attention once the order is routed', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'routed',
            decisionId: 'dec-2',
            works: [{ workId: 'w-2', assignedConnectionId: 'dest-1' }],
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(markAttention()).toHaveBeenCalledWith('ol_order_int', 'routing', {
            kind: 'none',
          });
        });

        it('leaves the attention untouched when routing is in doubt', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'in-doubt',
            decisionId: 'dec-3',
            cause: 'timeout',
          });

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(markAttention()).not.toHaveBeenCalled();
        });

        // An install that routes nothing pays no extra statement.
        it('writes no attention when no router is wired', async () => {
          resolveRouterMock.mockResolvedValue(null);

          await service.syncOrderFromSource(connectionId, externalOrderId);

          expect(markAttention()).not.toHaveBeenCalled();
        });

        it('does not fail ingestion or drop the hold when writing the attention throws', async () => {
          routingCommit.route.mockResolvedValue({
            status: 'refused',
            decisionId: 'dec-1',
            reason: 'plan-carries-unfulfillable',
            unfulfillableReasons: [],
          });
          markAttention().mockRejectedValue(new Error('order_records unreachable'));

          await expect(service.syncOrderFromSource(connectionId, externalOrderId)).resolves.toEqual(
            []
          );
          expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
        });
      });

      it('does not fail ingestion when persisting the block reason throws', async () => {
        // A SEPARATE catch from the intercept's own, and separately
        // load-bearing: `persistFulfillmentOutcome` is awaited BEFORE the
        // held/pass-through branch, on every ingestion on every install — where
        // it is writing `null` over `null`. If its catch ever went missing, a
        // transient DB blip while recording a routing reason would fail the
        // whole order sync. The outcome is re-decided next transition, so a
        // lost write self-heals; a lost ORDER does not.
        routingCommit.route.mockResolvedValue({ status: 'skipped', reason: 'order-cancelled' });
        markBlock().mockRejectedValue(new Error('order_records unreachable'));

        await expect(
          service.syncOrderFromSource(connectionId, externalOrderId)
        ).resolves.toBeDefined();

        expect(orderSyncService.syncOrder).toHaveBeenCalledTimes(1);
      });

      it('still holds a routed order when persisting the block reason throws', async () => {
        // The hold must not depend on the write succeeding — a swallowed
        // persistence failure that also dropped the hold would mirror an order
        // the router already committed, which is the double-shipment this
        // whole intercept exists to prevent.
        routingCommit.route.mockResolvedValue({
          status: 'in-doubt',
          decisionId: 'dec-1',
          cause: 'timeout',
        });
        markBlock().mockRejectedValue(new Error('order_records unreachable'));

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
      });

      it('still runs the invoicing gate for a HELD order', async () => {
        // Issuance (A7) is a separate authority from sourcing (A2): the buyer
        // has paid and the document is owed whether the parcel leaves from a
        // destination shop or from a routed holder.
        routingCommit.route.mockResolvedValue({
          status: 'routed',
          decisionId: 'dec-1',
          works: [{ workId: 'w-1', assignedConnectionId: 'dest-1' }],
        });

        await service.syncOrderFromSource(connectionId, externalOrderId);

        expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('sendOrderToPacking (#4463)', () => {
    const item = {
      id: 'line-1',
      productId: 'ol_product_1',
      variantId: 'ol_variant_1',
      quantity: 1,
      price: 10,
    };
    const readyRecord = (overrides: Record<string, unknown> = {}) => ({
      internalOrderId: 'ol_order_74',
      sourceConnectionId: connectionId,
      recordStatus: 'ready',
      isCancelled: false,
      fulfillmentState: null,
      syncStatus: [],
      shippingAddressHash: 'hash-1',
      paymentStatus: 'paid',
      createdAt: new Date('2024-01-01T00:00:00Z'),
      updatedAt: new Date('2024-01-01T00:00:00Z'),
      orderSnapshot: {
        id: 'ol_order_74',
        status: 'processing',
        items: [item],
        totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
        shippingAddress: {
          firstName: 'A',
          lastName: 'B',
          address1: 'x',
          city: 'Warsaw',
          postalCode: '00-001',
          country: 'PL',
        },
      },
      physicalItems: [item],
      ...overrides,
    });
    const routerConnection = {
      id: 'conn-oms',
      status: 'active',
      enabledCapabilities: [],
      config: { sourcingAuthority: { enabled: true } },
    };
    const router = { route: jest.fn() };

    beforeEach(() => {
      connections.list.mockResolvedValue([routerConnection] as never);
      resolveRouterMock.mockResolvedValue(router as never);
      orderRecordService.getOrderRecord.mockResolvedValue(readyRecord() as never);
      (reservationService as unknown as { promoteToPublishedForOrder: jest.Mock })
        .promoteToPublishedForOrder = jest
        .fn()
        .mockResolvedValue({ promoted: 0, heldOrderLineIds: [] });
    });

    const promote = (): jest.Mock =>
      (reservationService as unknown as { promoteToPublishedForOrder: jest.Mock })
        .promoteToPublishedForOrder;

    it('should route an order that was never routed through the same commit ingestion uses', async () => {
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'routed',
        workIds: ['w-1'],
      });
      expect(routingCommit.route).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'ol_order_74', routerConnectionId: 'conn-oms' })
      );
      // The routed work is offered to its holder, exactly as on ingestion.
      expect(
        jobQueue.enqueue.mock.calls.filter(([r]) => r.type === 'fulfillment.work.dispatch')
      ).toHaveLength(1);
      expect(orderRecordService.markFulfillmentBlock).toHaveBeenCalledWith('ol_order_74', null);
      expect(orderRecordService.markFulfillmentRoutingSkip).toHaveBeenCalledWith(
        'ol_order_74',
        null
      );
      // Never mirrored: a send-to-packing is not an ingestion.
      expect(orderSyncService.syncOrder).not.toHaveBeenCalled();
    });

    it('should hold the order\'s stock as promised before routing it', async () => {
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await service.sendOrderToPacking('ol_order_74');

      expect(reservationService.reserveForOrder).toHaveBeenCalledWith(
        expect.objectContaining({ atpEffect: 'published' })
      );
      expect(promote()).toHaveBeenCalledWith('ol_order_74');
      expect(reservationService.reserveForOrder.mock.invocationCallOrder[0]).toBeLessThan(
        routingCommit.route.mock.invocationCallOrder[0]
      );
    });

    it('should not hold a line twice when it already holds, even on another position', async () => {
      promote().mockResolvedValue({ promoted: 1, heldOrderLineIds: ['line-1'] });
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await service.sendOrderToPacking('ol_order_74');

      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
    });

    it('should still route, and reserve nothing, when promoting the holds fails', async () => {
      promote().mockRejectedValue(new Error('db down'));
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'routed',
        workIds: ['w-1'],
      });
      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
    });

    it('should route an order the shop already has only when the operator takes it over', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(
        readyRecord({
          syncStatus: [{ connectionId: 'dest-1', status: 'synced', externalOrderId: '9' }],
        }) as never
      );
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await expect(
        service.sendOrderToPacking('ol_order_74', { takeOverFromShop: true })
      ).resolves.toEqual({ status: 'routed', workIds: ['w-1'] });
      expect(routingCommit.route).toHaveBeenCalledTimes(1);
    });

    it('should still enqueue the sale decrement when the operator takes the order over', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(
        readyRecord({
          syncStatus: [{ connectionId: 'dest-1', status: 'synced', externalOrderId: '9' }],
        }) as never
      );
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await service.sendOrderToPacking('ol_order_74', {
        takeOverFromShop: true,
        actorUserId: 'user-7',
      });

      // The decrement job still runs: it skips the lines of the shop the order
      // was created in, and lowers any other master's (#4540 review).
      const enqueuedTypes = jobQueue.enqueue.mock.calls.map(([r]) => r.type);
      expect(enqueuedTypes).toContain('inventory.saleDecrement');
      expect(enqueuedTypes).toContain('fulfillment.work.dispatch');
      expect(promote()).not.toHaveBeenCalled();
      expect(reservationService.reserveForOrder).not.toHaveBeenCalled();
    });

    it('should lower the product master\'s stock for an order no shop has yet', async () => {
      routingCommit.route.mockResolvedValue({
        status: 'routed',
        decisionId: 'dec-1',
        works: [{ workId: 'w-1', assignedConnectionId: 'conn-oms' }],
      });

      await service.sendOrderToPacking('ol_order_74', { takeOverFromShop: true });

      // Nothing to take over: the flag is a no-op and the decrement still runs.
      expect(jobQueue.enqueue.mock.calls.map(([r]) => r.type)).toContain(
        'inventory.saleDecrement'
      );
    });

    it('should report already-routed and create nothing when the order already has work', async () => {
      routingCommit.route.mockResolvedValue({ status: 'skipped', reason: 'already-routed' });

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'already-routed',
      });
      expect(
        jobQueue.enqueue.mock.calls.filter(([r]) => r.type === 'fulfillment.work.dispatch')
      ).toEqual([]);
    });

    it('should report the persisted block when the plan carries an unfulfillable line', async () => {
      routingCommit.route.mockResolvedValue({
        status: 'refused',
        decisionId: 'dec-1',
        reason: 'plan-carries-unfulfillable',
        unfulfillableReasons: ['no stock'],
      });

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'held',
        block: { reason: 'routing-refused', detail: 'plan-carries-unfulfillable: no stock' },
      });
      expect(orderRecordService.markFulfillmentBlock).toHaveBeenCalledWith('ol_order_74', {
        reason: 'routing-refused',
        detail: 'plan-carries-unfulfillable: no stock',
      });
    });

    it('should skip an order a destination already has and persist that reason', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(
        readyRecord({
          syncStatus: [{ connectionId: 'dest-1', status: 'synced', externalOrderId: '9' }],
        }) as never
      );

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'skipped',
        reason: 'mirrored-before-routing',
      });
      expect(routingCommit.route).not.toHaveBeenCalled();
      expect(promote()).not.toHaveBeenCalled();
      expect(orderRecordService.markFulfillmentRoutingSkip).toHaveBeenCalledWith(
        'ol_order_74',
        'mirrored-before-routing'
      );
    });

    it.each([
      ['order-cancelled', { isCancelled: true }],
      ['order-shipped', { fulfillmentState: 'dispatched' }],
      ['order-shipped', { fulfillmentState: 'delivered' }],
      ['order-not-ready', { recordStatus: 'awaiting_mapping' }],
    ])('should refuse with %s and write nothing', async (reason, overrides) => {
      orderRecordService.getOrderRecord.mockResolvedValue(readyRecord(overrides) as never);

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'refused',
        reason,
      });
      expect(routingCommit.route).not.toHaveBeenCalled();
      expect(orderRecordService.markFulfillmentBlock).not.toHaveBeenCalled();
    });

    it('should refuse an order waiting for a fraud review and route nothing (#3597)', async () => {
      orderHolds.getOpenHold.mockResolvedValue({ needsFraudReview: true });

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'refused',
        reason: 'order-in-fraud-review',
      });
      expect(routingCommit.route).not.toHaveBeenCalled();
      expect(jobQueue.enqueue).not.toHaveBeenCalled();
    });

    it('should refuse with no-router when nobody routes orders', async () => {
      connections.list.mockResolvedValue([]);

      await expect(service.sendOrderToPacking('ol_order_74')).resolves.toEqual({
        status: 'refused',
        reason: 'no-router',
      });
      expect(orderRecordService.markFulfillmentRoutingSkip).not.toHaveBeenCalled();
    });

    it('should report an unknown order', async () => {
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      await expect(service.sendOrderToPacking('ol_order_x')).resolves.toEqual({
        status: 'order-not-found',
      });
    });
  });
});
