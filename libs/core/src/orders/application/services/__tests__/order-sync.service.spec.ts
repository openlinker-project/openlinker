/**
 * Order Sync Service Tests
 *
 * Unit tests for OrderSyncService. Covers single-destination, multi-destination,
 * partial-failure, and self-route exclusion behavior.
 *
 * @module libs/core/src/orders/application/services/__tests__
 */
import { SalesSpaceScope } from '@openlinker/core/sales-spaces';
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import type {
  IInventorySaleDecrementService,
  IMasterAbsorbedReservationService,
  PostSaleInventoryRefreshService,
} from '@openlinker/core/inventory';
import { OrderSyncService } from '../order-sync.service';
import { AdapterNotFoundException, type IIntegrationsService } from '@openlinker/core/integrations';
import type { OrderProcessorManagerPort } from '../../../domain/ports/order-processor-manager.port';
import type { OrderSyncRequest } from '../../interfaces/order-sync.service.interface';
import type { Order, OrderItem } from '../../../domain/types/order.types';
import type { OrderRef } from '../../../domain/types/order-processor.types';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import { NoOrderDestinationsAvailableException } from '../../../domain/exceptions/no-order-destinations-available.exception';
import { OrderCreateContendedException } from '../../../domain/exceptions/order-create-contended.exception';
import type { SyncLockPort } from '@openlinker/core/sync';
import { UNMATCHED_PRODUCT_ID_PREFIX, type Connection, type ExternalIdMapping, type IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IOrderRecordService } from '../../interfaces/order-record.service.interface';
import type { IOrderHoldService } from '../../interfaces/order-hold.service.interface';
import type { OrderRecord } from '../../../domain/entities/order-record.entity';
import type { OrderHold } from '../../../domain/entities/order-hold.entity';
import type { IRetryClassifierRegistry } from '@openlinker/core/sync';
import { RetryClassifierRegistryService } from '@openlinker/core/sync';
import { RateLimitAbortedError } from '@openlinker/shared/rate-limit';
import { ORDER_CREATE_LOCK_TTL_MS } from '../order-create-lock';
import {
  DuplicateIdentifierMappingError,
  MappingAlreadyExistsError,
} from '@openlinker/core/identifier-mapping';
import { computeDeliveryFingerprint } from '../../../domain/types/order-delivery-update.types';

describe('OrderSyncService', () => {
  let service: OrderSyncService;
  let integrationsService: jest.Mocked<IIntegrationsService>;
  let mappingConfigService: jest.Mocked<IMappingConfigService>;
  let syncLock: jest.Mocked<SyncLockPort>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let orderRecordService: jest.Mocked<IOrderRecordService>;
  let orderHoldService: jest.Mocked<IOrderHoldService>;
  let postSaleInventoryRefresh: jest.Mocked<PostSaleInventoryRefreshService>;
  let masterAbsorbedReservations: jest.Mocked<IMasterAbsorbedReservationService>;
  let saleDecrements: { decrementForWork: jest.Mock };
  let retryClassifierRegistry: jest.Mocked<IRetryClassifierRegistry>;

  const makeAdapter = (orderRef: OrderRef = { orderId: 'dest_order' }) =>
    ({
      createOrder: jest.fn().mockResolvedValue(orderRef),
    }) as unknown as jest.Mocked<OrderProcessorManagerPort>;

  /** A destination declaring that an order create lowers its own stock. */
  const makeStockLoweringAdapter = (orderRef: OrderRef = { orderId: 'dest_order' }) =>
    ({
      createOrder: jest.fn().mockResolvedValue(orderRef),
      lowersStockOnOrderCreate: () => Promise.resolve(true),
    }) as unknown as jest.Mocked<OrderProcessorManagerPort>;

  /**
   * #4455 - the catalogue-coverage gate reads product mappings before any
   * create. Unless a test says otherwise, every registered destination knows
   * every product, so the gate dispatches exactly as before it existed. An
   * order-mapping list a test passes is returned for every OTHER entity type.
   */
  let catalogueConnectionIds: string[] = [];
  const COVERAGE_TYPES = new Set(['Product', 'ProductVariant', 'ShopProduct', 'ShopProductVariant']);
  const withCatalogue =
    (otherMappings: ExternalIdMapping[] = []) =>
    (entityType: string): Promise<ExternalIdMapping[]> =>
      Promise.resolve(
        COVERAGE_TYPES.has(entityType)
          ? catalogueConnectionIds.map((connectionId) => ({
              entityType,
              externalId: `ext-${connectionId}`,
              connectionId,
              platformType: 'test',
            }))
          : otherMappings
      );

  const registerDestinations = (
    destinations: Array<{ connectionId: string; adapter: OrderProcessorManagerPort }>
  ): void => {
    catalogueConnectionIds = destinations.map(({ connectionId }) => connectionId);
    integrationsService.listCapabilityAdapters.mockResolvedValue(
      destinations.map(({ connectionId, adapter }) => ({
        connectionId,
        connection: { id: connectionId } as never,
        adapter,
        metadata: {} as never,
      }))
    );
  };

  /**
   * #3959 - `active` is what the destination listing returns; the counting
   * read (`includeAllStatuses`) additionally sees `inactiveIds`, i.e.
   * destinations that exist but are disabled or broken.
   */
  const registerTopology = (
    active: Array<{ connectionId: string; adapter: OrderProcessorManagerPort }>,
    inactiveIds: string[]
  ): void => {
    catalogueConnectionIds = active.map(({ connectionId }) => connectionId);
    const entry = (connectionId: string, adapter?: OrderProcessorManagerPort) => ({
      connectionId,
      connection: { id: connectionId } as never,
      adapter: adapter as never,
      metadata: {} as never,
    });
    integrationsService.listCapabilityAdapters.mockImplementation(((filters: {
      includeAllStatuses?: boolean;
    }) =>
      Promise.resolve([
        ...active.map(({ connectionId, adapter }) => entry(connectionId, adapter)),
        ...(filters.includeAllStatuses ? inactiveIds.map((id) => entry(id)) : []),
      ])) as never);
  };

  const createOrder = (): Order => ({
    id: 'ol_order_123',
    orderNumber: 'ORDER-001',
    status: 'processing',
    customerId: 'ol_customer_456',
    items: [
      {
        id: 'item-1',
        productId: 'ol_product_789',
        quantity: 2,
        price: 29.99,
        sku: 'SKU-001',
      },
    ],
    totals: {
      subtotal: 59.98,
      tax: 0,
      shipping: 5.0,
      total: 64.98,
      currency: 'PLN',
    },
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  beforeEach(() => {
    integrationsService = {
      getCapabilityAdapter: jest.fn(),
      getAdapter: jest.fn(),
      listCapabilityAdapters: jest.fn().mockResolvedValue([]),
      resolveAdapterMetadata: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    mappingConfigService = {
      getStatusMappings: jest.fn().mockResolvedValue([]),
      upsertStatusMappings: jest.fn().mockResolvedValue([]),
      getCarrierMappings: jest.fn().mockResolvedValue([]),
      upsertCarrierMappings: jest.fn().mockResolvedValue([]),
      getPaymentMappings: jest.fn().mockResolvedValue([]),
      upsertPaymentMappings: jest.fn().mockResolvedValue([]),
      resolveStatusMapping: jest.fn().mockResolvedValue(null),
      resolveCarrierMapping: jest.fn().mockResolvedValue(null),
      resolvePaymentMapping: jest.fn().mockResolvedValue(null),
      getOrderStateMappings: jest.fn().mockResolvedValue([]),
      upsertOrderStateMappings: jest.fn().mockResolvedValue([]),
      resolveOrderStateMapping: jest.fn().mockResolvedValue(null),
      getCategoryMappings: jest.fn(),
      upsertCategoryMapping: jest.fn(),
      deleteCategoryMapping: jest.fn(),
      reassignCategoryMappings: jest.fn(),
      resolveDestinationCategory: jest.fn(),
      getAttributeMappings: jest.fn(),
      getAttributeMappingsByProvenance: jest.fn(),
      upsertAttributeMapping: jest.fn(),
      deleteAttributeMapping: jest.fn(),
      getAttributeMappingRules: jest.fn(),
      upsertAttributeMappingRule: jest.fn(),
      deleteAttributeMappingRule: jest.fn(),
    } as jest.Mocked<IMappingConfigService>;

    syncLock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
      extend: jest.fn().mockResolvedValue(true),
    } as jest.Mocked<SyncLockPort>;

    identifierMapping = {
      getOrCreateInternalId: jest.fn(),
      getInternalId: jest.fn(),
      getExternalIds: jest.fn().mockImplementation(withCatalogue()),
      createMapping: jest.fn(),
      batchGetOrCreateInternalIds: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    orderRecordService = {
      getOrderRecord: jest.fn().mockResolvedValue(null),
      // #2703 — `syncOrder` persists the destination-routing block on every
      // path. The `as unknown as` cast below means a missing method is NOT a
      // compile error, so omitting this made the call throw `TypeError` into
      // the service's best-effort catch and inflated the `warn` count that the
      // #2397 tests assert on: three failures that named the warn count and
      // said nothing about the real cause.
      markDestinationRoutingBlock: jest.fn().mockResolvedValue(undefined),
      markSentToChosenShop: jest.fn().mockResolvedValue(undefined),
      wasSentToChosenShop: jest.fn().mockResolvedValue(false),
      updateSyncStatus: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<IOrderRecordService>;

    orderHoldService = {
      getOpenHold: jest.fn().mockResolvedValue(null),
      place: jest.fn(),
      release: jest.fn(),
      listHolds: jest.fn(),
    } as unknown as jest.Mocked<IOrderHoldService>;

    postSaleInventoryRefresh = {
      enqueue: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<PostSaleInventoryRefreshService>;

    masterAbsorbedReservations = {
      consumeAbsorbedHolds: jest.fn().mockResolvedValue({
        closed: 0,
        alreadyTerminal: 0,
        failed: 0,
        keptUnattributed: 0,
        keptOtherOwner: 0,
        keptUnknownPosition: 0,
        keptDiagnostic: 0,
        keptSharedLine: 0,
        propagationsEnqueued: 0,
      }),
    };

    saleDecrements = {
      decrementForWork: jest.fn().mockResolvedValue({
        lines: [{ orderLineId: 'item-1~c:v-mug', status: 'applied', reason: null, ownerConnectionId: 'dest-a', attempted: true }],
        retryableLineIds: [],
        holdCloseFailedLineIds: [],
        attention: { kind: 'none' },
      }),
    };

    retryClassifierRegistry = {
      isNonRetryable: jest.fn().mockReturnValue(false),
      resolveRetryDeferral: jest.fn().mockReturnValue(null),
    };

    service = new OrderSyncService(
      integrationsService,
      mappingConfigService,
      syncLock,
      identifierMapping,
      orderRecordService,
      orderHoldService,
      postSaleInventoryRefresh,
      masterAbsorbedReservations,
      retryClassifierRegistry,
      saleDecrements as unknown as IInventorySaleDecrementService,
      singleSalesSpaceScopeService()
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('syncOrder', () => {
    // #3365. This projection is the THIRD allowlist an `OrderItem` field has to
    // be named in, after the snapshot writer and the snapshot reader, and it is
    // the one that feeds the destination adapter. A field missing here is
    // invisible to every destination while being visibly present on the order -
    // which is exactly how it was found: a PrestaShop order carried
    // `unitPriceGross` in its persisted snapshot and the Subiekt adapter still
    // refused it for not reporting one.
    it('carries the source-reported gross figures onto the destination command', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.items[0].unitPriceGross = 36.89;
      order.totals.taxTreatment = 'exclusive';
      order.totals.shippingGross = 6.15;

      await service.syncOrder({
        order,
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect(command.items[0].unitPriceGross).toBe(36.89);
      expect(command.totals.shippingGross).toBe(6.15);
      // `price` and `shipping` are untouched - the gross figures are carried
      // beside them, never in place of them.
      expect(command.items[0].price).toBe(29.99);
      expect(command.totals.shipping).toBe(5.0);
    });

    it('should carry the resolved line tax rate onto the destination command when the order has one', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.items[0].taxRate = '23';

      await service.syncOrder({
        order,
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect(command.items[0].taxRate).toBe('23');
    });

    it('should leave taxRate absent on the destination command when the order line has none', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect('taxRate' in command.items[0]).toBe(false);
    });

    it('carries gift and packQuantity onto the destination command, absent when unset (#3929)', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      const order = createOrder();
      order.items[0].gift = { source: 'ol-rule' };
      order.items[0].packQuantity = 2;

      await service.syncOrder({ order, sourceConnectionId: 'source-1', sourceEventId: 'e-1' });
      const [command] = adapter.createOrder.mock.calls[0];
      expect(command.items[0].gift).toEqual({ source: 'ol-rule' });
      expect(command.items[0].packQuantity).toBe(2);

      const plainAdapter = makeAdapter({ orderId: 'dest_order_790', orderNumber: 'DEST-002' });
      registerDestinations([{ connectionId: 'dest-b', adapter: plainAdapter }]);
      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'e-2',
      });
      const [plain] = plainAdapter.createOrder.mock.calls[0];
      expect('gift' in plain.items[0]).toBe(false);
      expect('packQuantity' in plain.items[0]).toBe(false);
    });

    it('leaves the gross keys absent when the source reported none', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect('unitPriceGross' in command.items[0]).toBe(false);
      expect('shippingGross' in command.totals).toBe(false);
    });

    // #3710. `name` was on `OrderItem` and populated by every source, yet this
    // allowlist dropped it - so WooCommerce created every line unnamed and
    // Shoper named lines after the SKU or the raw internal line id.
    it('carries the source-reported line name onto the destination command', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.items[0].name = 'Blue T-shirt';

      await service.syncOrder({
        order,
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect(command.items[0].name).toBe('Blue T-shirt');
    });

    it('leaves the name key absent when the source reported none', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect('name' in command.items[0]).toBe(false);
    });

    // The projection is an allowlist, so the next `OrderItem` field is silently
    // dropped unless someone remembers to name it here. `Record<keyof
    // OrderItem, ...>` makes a new field a COMPILE error until it is classified
    // as projected or withheld-with-a-reason, and the runtime assertion keeps
    // the table honest against what the service actually emits.
    describe('destination line allowlist', () => {
      type Disposition = { projected: true } | { withheld: string };
      const DESTINATION_ITEM_FIELDS: Record<keyof OrderItem, Disposition> = {
        id: { projected: true },
        productId: { projected: true },
        variantId: { projected: true },
        quantity: { projected: true },
        price: { projected: true },
        sku: { projected: true },
        name: { projected: true },
        unitPriceGross: { projected: true },
        taxRate: { projected: true },
        taxRateCountry: { projected: true },
        gift: { projected: true },
        packQuantity: { projected: true },
        imageUrl: {
          withheld:
            'reserved for future enrichment - no adapter sets it on ingestion and no destination reads it',
        },
        taxSource: {
          withheld:
            'provenance for the operator-facing caption (ADR-063); a destination needs the rate, not who stated it',
        },
        taxRateReadAt: {
          withheld: 'provenance only - shown to the operator, never enforced, never sent',
        },
        taxRateChannel: {
          withheld:
            'the channel rate recorded only on a shop/channel conflict; the shop rate won and is the one sent',
        },
      };

      it('should project exactly the fields classified as projected, and nothing else', async () => {
        const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
        registerDestinations([{ connectionId: 'dest-a', adapter }]);

        const fullItem: Required<OrderItem> = {
          id: 'item-1',
          productId: 'ol_product_789',
          variantId: 'ol_variant_1',
          quantity: 2,
          price: 29.99,
          sku: 'SKU-001',
          name: 'Blue T-shirt',
          unitPriceGross: 36.89,
          imageUrl: 'https://example.test/a.png',
          taxRate: '23',
          taxRateCountry: 'PL',
          taxSource: 'shop',
          taxRateReadAt: '2026-10-01T00:00:00.000Z',
          taxRateChannel: '8',
          gift: { source: 'channel' },
          packQuantity: 3,
        };
        const order = createOrder();
        order.items = [fullItem];

        await service.syncOrder({
          order,
          sourceConnectionId: 'source-1',
          sourceEventId: 'event-456',
        });

        const [command] = adapter.createOrder.mock.calls[0];
        const projected = Object.entries(DESTINATION_ITEM_FIELDS)
          .filter(([, d]) => 'projected' in d)
          .map(([key]) => key)
          .sort();
        expect(Object.keys(command.items[0]).sort()).toEqual(projected);
        for (const d of Object.values(DESTINATION_ITEM_FIELDS)) {
          if ('withheld' in d) expect(d.withheld.length).toBeGreaterThan(0);
        }
      });
    });

    it('should forward the physical components of a bundle through the same item allowlist, keeping the share core assigned', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      const order = createOrder();
      const component = {
        ...order.items[0],
        id: 'item-1~c:v-mug',
        parentLineId: 'item-1',
        giftSlot: true,
        shareGross: 12.5,
        imageUrl: 'https://example.test/not-for-destinations.png',
      };

      await service.syncOrder({
        order,
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
        physicalItems: [component],
      });

      const [command] = adapter.createOrder.mock.calls[0];
      expect(command.physicalItems).toHaveLength(1);
      expect(command.physicalItems?.[0]).toEqual(
        expect.objectContaining({ parentLineId: 'item-1', giftSlot: true, shareGross: 12.5 })
      );
      expect(command.physicalItems?.[0]).not.toHaveProperty('imageUrl');
    });

    it('should send no physical items when nothing expanded', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      });

      expect(adapter.createOrder.mock.calls[0][0]).not.toHaveProperty('physicalItems');
    });

    it('should sync to a single destination and return a success result', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_789', orderNumber: 'DEST-001' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const request: OrderSyncRequest = {
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'event-456',
      };

      const results = await service.syncOrder(request);

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          orderNumber: 'ORDER-001',
          source: { connectionId: 'source-1', eventId: 'event-456' },
        })
      );
      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'success',
          orderRef: { orderId: 'dest_order_789', orderNumber: 'DEST-001' },
          created: true,
          deliveryFingerprint: expect.any(String),
        },
      ]);
    });

    it('should not re-create the destination order when a prior trigger already ingested it (webhook/poll convergence, #904)', async () => {
      // Both the low-latency webhook (#902/#903) and the reconciliation poll
      // (#904) reach syncOrder. When a prior trigger already created + mapped
      // the order, the second trigger must skip create — exactly one ingest.
      const adapter = makeAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Order',
          externalId: 'PS-EXISTING-1',
          connectionId: 'dest-a',
          platformType: 'prestashop',
        },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        sourceEventId: 'poll-event-1',
      });

      expect(adapter.createOrder).not.toHaveBeenCalled();
      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'success',
          orderRef: { orderId: 'PS-EXISTING-1' },
          created: false,
          deliveryFingerprint: expect.any(String),
        },
      ]);
    });

    it('should fan out to every destination processor', async () => {
      const a = makeAdapter({ orderId: 'a-1' });
      const b = makeAdapter({ orderId: 'b-1' });
      registerDestinations([
        { connectionId: 'dest-a', adapter: a },
        { connectionId: 'dest-b', adapter: b },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(a.createOrder).toHaveBeenCalledTimes(1);
      expect(b.createOrder).toHaveBeenCalledTimes(1);
      expect(results).toHaveLength(2);
      expect(results.every((r) => r.status === 'success')).toBe(true);
    });

    it('should persist the destination external↔internal mapping for every destination', async () => {
      const a = makeAdapter({ orderId: 'a-1' });
      const b = makeAdapter({ orderId: 'b-1' });
      registerDestinations([
        { connectionId: 'dest-a', adapter: a },
        { connectionId: 'dest-b', adapter: b },
      ]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      // Core owns the mapping write (#909): one per destination, keyed by the
      // adapter-returned external id → the internal order id.
      expect(identifierMapping.createMapping).toHaveBeenCalledWith(
        'Order',
        'a-1',
        'dest-a',
        'ol_order_123',
        expect.any(Object)
      );
      expect(identifierMapping.createMapping).toHaveBeenCalledWith(
        'Order',
        'b-1',
        'dest-b',
        'ol_order_123',
        expect.any(Object)
      );
    });

    it('should isolate partial failures and still report successful destinations', async () => {
      const ok = makeAdapter({ orderId: 'ok-1' });
      const failing = {
        createOrder: jest.fn().mockRejectedValue(new Error('destination down')),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([
        { connectionId: 'dest-ok', adapter: ok },
        { connectionId: 'dest-bad', adapter: failing },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toHaveLength(2);
      const okResult = results.find((r) => r.destinationConnectionId === 'dest-ok');
      const badResult = results.find((r) => r.destinationConnectionId === 'dest-bad');
      expect(okResult).toEqual({
        destinationConnectionId: 'dest-ok',
        status: 'success',
        orderRef: { orderId: 'ok-1' },
        created: true,
        deliveryFingerprint: expect.any(String),
      });
      expect(badResult).toEqual({
        destinationConnectionId: 'dest-bad',
        status: 'failed',
        error: { message: 'destination down' },
      });
    });

    it('should rethrow when a destination failure is classified deferrable, after siblings finish (#3984)', async () => {
      const ok = makeAdapter({ orderId: 'ok-1' });
      const throttled = new Error('Too many attempts');
      const failing = {
        createOrder: jest.fn().mockRejectedValue(throttled),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([
        { connectionId: 'dest-ok', adapter: ok },
        { connectionId: 'dest-bad', adapter: failing },
      ]);
      retryClassifierRegistry.resolveRetryDeferral.mockImplementation((cause) =>
        cause === throttled ? { delaySeconds: 60, reason: 'throttled' } : null
      );

      await expect(
        service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          deferralBudget: { spentMs: 0, maxMs: 86_400_000 },
        })
      ).rejects.toBe(throttled);
      expect(ok.createOrder).toHaveBeenCalledTimes(1);
    });

    describe('when the destination create never left the rate-limit queue (#4608)', () => {
      const notSent = new RateLimitAbortedError();
      const deferralBudget = { spentMs: 0, maxMs: 86_400_000 };

      function useRealRegistry(): RetryClassifierRegistryService {
        const registry = new RetryClassifierRegistryService();
        retryClassifierRegistry.isNonRetryable.mockImplementation((cause) =>
          registry.isNonRetryable(cause)
        );
        retryClassifierRegistry.resolveRetryDeferral.mockImplementation((cause) =>
          registry.resolveRetryDeferral(cause)
        );
        const adapter = {
          createOrder: jest.fn().mockRejectedValue(notSent),
        } as unknown as jest.Mocked<OrderProcessorManagerPort>;
        registerDestinations([{ connectionId: 'dest-bad', adapter }]);
        return registry;
      }

      it('should rethrow so the job is deferred', async () => {
        useRealRegistry();

        await expect(
          service.syncOrder({
            order: createOrder(),
            sourceConnectionId: 'source-1',
            deferralBudget,
          })
        ).rejects.toBe(notSent);
      });

      it('should settle as failed when a classifier calls the failure non-retryable', async () => {
        useRealRegistry().register('terminal', { isNonRetryable: () => true });

        const results = await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          deferralBudget,
        });

        expect(results[0].status).toBe('failed');
      });
    });

    it('should settle a deferrable failure as failed when the caller passes no budget (#3984)', async () => {
      const throttled = new Error('Too many attempts');
      const failing = {
        createOrder: jest.fn().mockRejectedValue(throttled),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([{ connectionId: 'dest-bad', adapter: failing }]);
      retryClassifierRegistry.resolveRetryDeferral.mockReturnValue({
        delaySeconds: 60,
        reason: 'throttled',
      });

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0].status).toBe('failed');
    });

    it('should settle as failed instead of rethrowing once the deferral budget is spent (#3984)', async () => {
      const throttled = new Error('Too many attempts');
      const failing = {
        createOrder: jest.fn().mockRejectedValue(throttled),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([{ connectionId: 'dest-bad', adapter: failing }]);
      retryClassifierRegistry.resolveRetryDeferral.mockReturnValue({
        delaySeconds: 60,
        reason: 'throttled',
      });

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        // 86_400_000 - 59_000 + 60_000 overruns by one second.
        deferralBudget: { spentMs: 86_341_000, maxMs: 86_400_000 },
      });

      expect(results[0]).toMatchObject({ destinationConnectionId: 'dest-bad', status: 'failed' });
    });

    it('should persist the permanent failure before rethrowing for a transient sibling (#3984)', async () => {
      const throttled = new Error('Too many attempts');
      const permanent = new Error('validation failed');
      const transientAdapter = {
        createOrder: jest.fn().mockRejectedValue(throttled),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      const permanentAdapter = {
        createOrder: jest.fn().mockRejectedValue(permanent),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([
        { connectionId: 'dest-transient', adapter: transientAdapter },
        { connectionId: 'dest-permanent', adapter: permanentAdapter },
      ]);
      retryClassifierRegistry.resolveRetryDeferral.mockImplementation((cause) =>
        cause === throttled ? { delaySeconds: 60, reason: 'throttled' } : null
      );

      await expect(
        service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          deferralBudget: { spentMs: 0, maxMs: 86_400_000 },
        })
      ).rejects.toBe(throttled);

      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledTimes(1);
      expect(orderRecordService.updateSyncStatus).toHaveBeenCalledWith(
        'ol_order_123',
        'dest-permanent',
        {
          destinationConnectionId: 'dest-permanent',
          status: 'failed',
          error: 'validation failed',
        }
      );
    });

    it('should keep a non-retryable failure as failed even if also deferrable (#3984)', async () => {
      const boom = new Error('validation');
      const failing = {
        createOrder: jest.fn().mockRejectedValue(boom),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      registerDestinations([{ connectionId: 'dest-bad', adapter: failing }]);
      retryClassifierRegistry.isNonRetryable.mockReturnValue(true);
      retryClassifierRegistry.resolveRetryDeferral.mockReturnValue({
        delaySeconds: 60,
        reason: 'x',
      });

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0].status).toBe('failed');
    });

    it('should exclude the source connection from destinations', async () => {
      const selfAdapter = makeAdapter();
      const otherAdapter = makeAdapter({ orderId: 'other-1' });
      registerDestinations([
        { connectionId: 'source-1', adapter: selfAdapter },
        { connectionId: 'dest-other', adapter: otherAdapter },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(selfAdapter.createOrder).not.toHaveBeenCalled();
      expect(otherAdapter.createOrder).toHaveBeenCalledTimes(1);
      expect(results).toHaveLength(1);
      expect(results[0].destinationConnectionId).toBe('dest-other');
    });

    it('should return no results, without throwing, when no other destination exists (#3959)', async () => {
      registerDestinations([]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toEqual([]);
      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenLastCalledWith(
        createOrder().id,
        { reason: 'no-destination-configured', detail: null }
      );
    });

    it('should throw when destinations exist but none is active (#3959)', async () => {
      registerTopology([], ['dest-disabled']);

      await expect(
        service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
        })
      ).rejects.toThrow(NoOrderDestinationsAvailableException);
      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenLastCalledWith(
        createOrder().id,
        { reason: 'no-active-destination', detail: null }
      );
    });

    it('should count other destinations lazily, across every status', async () => {
      registerDestinations([]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(integrationsService.listCapabilityAdapters).toHaveBeenCalledWith({
        capability: 'OrderProcessorManager',
        includeAllStatuses: true,
        lazy: true,
      });
    });

    it('should not run the counting read when a destination resolved', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(integrationsService.listCapabilityAdapters).not.toHaveBeenCalledWith(
        expect.objectContaining({ includeAllStatuses: true })
      );
    });

    it('should attach internalOrderId and sourceConnectionId to the thrown exception', async () => {
      registerTopology([], ['dest-disabled']);
      const order = createOrder();

      let caught: unknown;
      try {
        await service.syncOrder({ order, sourceConnectionId: 'source-1' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(NoOrderDestinationsAvailableException);
      const exception = caught as NoOrderDestinationsAvailableException;
      expect(exception.internalOrderId).toBe(order.id);
      expect(exception.sourceConnectionId).toBe('source-1');
    });

    it('should treat a source that is its own only destination as nothing to mirror (#3959)', async () => {
      const sourceAdapter = makeAdapter();
      registerDestinations([{ connectionId: 'source-1', adapter: sourceAdapter }]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toEqual([]);
      expect(sourceAdapter.createOrder).not.toHaveBeenCalled();
      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenLastCalledWith(
        createOrder().id,
        { reason: 'no-destination-configured', detail: null }
      );
    });

    it('should use resolved status from mapping config when a mapping exists', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mappingConfigService.resolveStatusMapping.mockResolvedValue('processing');

      const order = createOrder();
      order.status = 'READY_FOR_PROCESSING';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(mappingConfigService.resolveStatusMapping).toHaveBeenCalledWith(
        'source-1',
        'READY_FOR_PROCESSING'
      );
      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'processing' })
      );
    });

    it('should fall back to order status when no mapping is configured', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.status = 'shipped';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'shipped' })
      );
    });

    it('should default to pending for unknown order status', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.status = 'unknown_status';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'pending' })
      );
    });

    it('should thread each line tax rate into OrderCreate when the snapshot carries mixed rates', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.items = [
        { ...order.items[0], id: 'item-1', taxRate: '23', taxRateCountry: 'PL' },
        { ...order.items[0], id: 'item-2', taxRate: '8' },
      ];

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      const sent = adapter.createOrder.mock.calls[0][0];
      expect(sent.items.map((i) => i.taxRate)).toEqual(['23', '8']);
      expect(sent.items[0].taxRateCountry).toBe('PL');
    });

    it('should leave taxRate absent on OrderCreate items when the snapshot line has none', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      const sent = adapter.createOrder.mock.calls[0][0];
      expect('taxRate' in sent.items[0]).toBe(false);
    });

    it('should pass the source payment status through to the destination (#2600)', async () => {
      // A destination cannot tell a cash-on-delivery order from a prepaid one
      // without this, and there is nothing else on the contract that says so.
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.paymentStatus = 'cod';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ paymentStatus: 'cod' })
      );
    });

    it('should pass the neutral payment method through to the destination (#3294)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.paymentMethod = 'cash_on_delivery';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'cash_on_delivery' })
      );
    });

    it('should leave the neutral payment method absent when the source reported none (#3294)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder.mock.calls[0][0].paymentMethod).toBeUndefined();
    });

    it('should pass the source payment method through as the payment-mapping key (#3474)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      order.sourcePaymentMethod = 'CASH_ON_DELIVERY';

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          sourcePaymentMethod: 'CASH_ON_DELIVERY',
          source: expect.objectContaining({ connectionId: 'source-1' }),
        })
      );
    });

    it('should leave the source payment method absent when the source reported none (#3474)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder.mock.calls[0][0].sourcePaymentMethod).toBeUndefined();
    });

    it('should leave the payment status absent when the source reported none (#2600)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const order = createOrder();
      expect(order.paymentStatus).toBeUndefined();

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      const created = adapter.createOrder.mock.calls[0][0];
      expect(created.paymentStatus).toBeUndefined();
    });

    it('should propagate mapping service errors', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);
      mappingConfigService.resolveStatusMapping.mockRejectedValue(
        new Error('Mapping service unavailable')
      );

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toThrow('Mapping service unavailable');
    });
  });

  describe('createOrder idempotency (lock)', () => {
    it('should acquire the per-(order, destination) lock and release it after create', async () => {
      const adapter = makeAdapter({ orderId: 'dest-1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      // Reads the constant rather than restating it. The literal was 120000 and
      // had to move to 180000 when Subiekt's client timeout became 150s - a TTL
      // below the slowest destination's worst case inverts the lock's own
      // stated precondition, and a test pinned to the number would have made
      // that a two-file edit with no reason recorded in either.
      expect(syncLock.acquire).toHaveBeenCalledWith(
        'order:create:dest-a:ol_order_123',
        ORDER_CREATE_LOCK_TTL_MS
      );
      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
      expect(syncLock.release).toHaveBeenCalledWith(
        'order:create:dest-a:ol_order_123',
        'lock-token'
      );
    });

    it('should skip create and synthesize the ref from the mapping when the lock is held but the order already exists', async () => {
      const adapter = makeAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      syncLock.acquire.mockResolvedValue(null);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'PS-EXISTING-42',
          connectionId: 'dest-a',
          platformType: 'prestashop',
          entityType: 'Order',
        },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.createOrder).not.toHaveBeenCalled();
      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'success',
          orderRef: { orderId: 'PS-EXISTING-42' },
          created: false,
          deliveryFingerprint: expect.any(String),
        },
      ]);
    });

    it('should throw OrderCreateContendedException (retryable) when the lock is held and no mapping exists yet', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      syncLock.acquire.mockResolvedValue(null);
      identifierMapping.getExternalIds.mockImplementation(withCatalogue());

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toBeInstanceOf(OrderCreateContendedException);
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });

    it('should not mask a successful create when releasing the lock fails', async () => {
      const adapter = makeAdapter({ orderId: 'dest-1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      syncLock.release.mockRejectedValue(new Error('redis down'));

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'success',
          orderRef: { orderId: 'dest-1' },
          created: true,
          deliveryFingerprint: expect.any(String),
        },
      ]);
    });

    it('should rethrow contention (aborting the whole job) even when another destination succeeds', async () => {
      const ok = makeAdapter({ orderId: 'ok-1' });
      const contended = makeAdapter({ orderId: 'never' });
      registerDestinations([
        { connectionId: 'dest-ok', adapter: ok },
        { connectionId: 'dest-contended', adapter: contended },
      ]);
      // dest-contended cannot acquire the lock and no mapping exists yet → contended
      syncLock.acquire.mockImplementation((key: string) =>
        Promise.resolve(key.includes('dest-contended') ? null : 'lock-token')
      );
      identifierMapping.getExternalIds.mockImplementation(withCatalogue());

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toBeInstanceOf(OrderCreateContendedException);
      // the uncontended destination still attempted its create under its own lock
      expect(ok.createOrder).toHaveBeenCalledTimes(1);
      expect(contended.createOrder).not.toHaveBeenCalled();
    });

    it('should rethrow contention rather than a sibling genuine failure', async () => {
      const failing = {
        createOrder: jest.fn().mockRejectedValue(new Error('destination down')),
      } as unknown as jest.Mocked<OrderProcessorManagerPort>;
      const contended = makeAdapter({ orderId: 'never' });
      registerDestinations([
        { connectionId: 'dest-fail', adapter: failing },
        { connectionId: 'dest-contended', adapter: contended },
      ]);
      syncLock.acquire.mockImplementation((key: string) =>
        Promise.resolve(key.includes('dest-contended') ? null : 'lock-token')
      );
      identifierMapping.getExternalIds.mockImplementation(withCatalogue());

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toBeInstanceOf(OrderCreateContendedException);
    });

    it('should create then persist the mapping with the external id when the lock is acquired and no prior mapping exists', async () => {
      const adapter = makeAdapter({ orderId: 'PS-999', orderNumber: 'DEST-1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(withCatalogue());

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
      expect(identifierMapping.createMapping).toHaveBeenCalledWith(
        'Order',
        'PS-999',
        'dest-a',
        'ol_order_123',
        expect.any(Object)
      );
      expect(results[0]).toMatchObject({
        status: 'success',
        orderRef: { orderId: 'PS-999', orderNumber: 'DEST-1' },
      });
    });

    it('should skip create when the lock is acquired but a prior run already mapped the order', async () => {
      const adapter = makeAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      // Lock acquired (default 'lock-token'), but the destination mapping
      // already exists from a prior completed run.
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'PS-EXISTING-7',
          connectionId: 'dest-a',
          platformType: 'prestashop',
          entityType: 'Order',
        },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.createOrder).not.toHaveBeenCalled();
      expect(identifierMapping.createMapping).not.toHaveBeenCalled();
      expect(results[0]).toMatchObject({
        status: 'success',
        orderRef: { orderId: 'PS-EXISTING-7' },
      });
      // Lock must still be released on the skip path.
      expect(syncLock.release).toHaveBeenCalledWith(
        'order:create:dest-a:ol_order_123',
        'lock-token'
      );
    });

    // Both arms of persistDestinationMapping's catch are exercised: the
    // unique-constraint race (DuplicateIdentifierMappingError) and the
    // read-before-write race (MappingAlreadyExistsError). Either resolves to an
    // idempotent success returning the adapter's external id.
    it.each([
      [
        'DuplicateIdentifierMappingError',
        new DuplicateIdentifierMappingError('Order', 'PS-555', 'prestashop', 'dest-a'),
      ],
      [
        'MappingAlreadyExistsError',
        new MappingAlreadyExistsError('Order', 'PS-555', 'dest-a', 'ol_order_123'),
      ],
    ])(
      'should swallow %s from createMapping (concurrent create resolved)',
      async (_label, error) => {
        const adapter = makeAdapter({ orderId: 'PS-555' });
        registerDestinations([{ connectionId: 'dest-a', adapter }]);
        identifierMapping.getExternalIds.mockImplementation(withCatalogue());
        identifierMapping.createMapping.mockRejectedValue(error);

        const results = await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
        });

        expect(results[0]).toMatchObject({
          status: 'success',
          orderRef: { orderId: 'PS-555' },
        });
      }
    );
  });

  // #2339 — the hold gate (story L4: "a held order never reaches the
  // destination shop").
  describe('held orders', () => {
    const openHold = {
      id: 'hold-1',
      internalOrderId: 'order-123',
      reason: 'stock-shortfall',
    } as unknown as OrderHold;

    it('should withhold provisioning from every destination when the order is on hold', async () => {
      const adapterA = makeAdapter();
      const adapterB = makeAdapter();
      registerDestinations([
        { connectionId: 'dest-a', adapter: adapterA },
        { connectionId: 'dest-b', adapter: adapterB },
      ]);
      orderHoldService.getOpenHold.mockResolvedValue(openHold);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'skipped_held',
          holdId: 'hold-1',
          holdReason: 'stock-shortfall',
        },
        {
          destinationConnectionId: 'dest-b',
          status: 'skipped_held',
          holdId: 'hold-1',
          holdReason: 'stock-shortfall',
        },
      ]);
      expect(adapterA.createOrder).not.toHaveBeenCalled();
      expect(adapterB.createOrder).not.toHaveBeenCalled();
      expect(syncLock.acquire).not.toHaveBeenCalled();
      expect(identifierMapping.createMapping).not.toHaveBeenCalled();
    });

    it('should provision on the next run once the hold is released, with no manual step', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      orderHoldService.getOpenHold.mockResolvedValueOnce(openHold);

      const held = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });
      expect(held[0]).toMatchObject({ status: 'skipped_held' });

      // Released: the very next run sees no open hold and proceeds. Nothing was
      // persisted as terminal, so there is nothing to un-do first.
      orderHoldService.getOpenHold.mockResolvedValue(null);
      const afterRelease = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(afterRelease[0]).toMatchObject({ status: 'success' });
      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
    });

    it('should propagate a hold-read failure rather than provisioning a possibly-held order', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      orderHoldService.getOpenHold.mockRejectedValue(new Error('db down'));

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toThrow('db down');
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });
  });

  // #2284 — the `WHERE cancelledAt IS NULL` provisioning predicate.
  describe('source-cancelled orders', () => {
    const cancelledAt = new Date('2026-08-01T10:00:00.000Z');
    const cancelledRecord = { isCancelled: true, cancelledAt } as unknown as OrderRecord;

    it('should skip destination provisioning when the order was cancelled at source', async () => {
      const adapterA = makeAdapter();
      const adapterB = makeAdapter();
      registerDestinations([
        { connectionId: 'dest-a', adapter: adapterA },
        { connectionId: 'dest-b', adapter: adapterB },
      ]);
      orderRecordService.getOrderRecord.mockResolvedValue(cancelledRecord);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toEqual([
        { destinationConnectionId: 'dest-a', status: 'skipped_cancelled', cancelledAt },
        { destinationConnectionId: 'dest-b', status: 'skipped_cancelled', cancelledAt },
      ]);
      expect(adapterA.createOrder).not.toHaveBeenCalled();
      expect(adapterB.createOrder).not.toHaveBeenCalled();
      expect(syncLock.acquire).not.toHaveBeenCalled();
      expect(identifierMapping.createMapping).not.toHaveBeenCalled();
    });

    it('should provision normally when the order record reports no cancellation', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      orderRecordService.getOrderRecord.mockResolvedValue({
        isCancelled: false,
        cancelledAt: null,
      } as unknown as OrderRecord);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({ status: 'success' });
      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
    });

    it('should provision when no order record exists (absence is not cancellation)', async () => {
      const adapter = makeAdapter({ orderId: 'dest_order_1' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      orderRecordService.getOrderRecord.mockResolvedValue(null);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({ status: 'success' });
      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
    });

    // A read failure must never fall through into a create: provisioning a
    // possibly-cancelled order is the worse outcome, so the throw propagates
    // and the sync job retries.
    it('should propagate a record-read failure instead of provisioning', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      orderRecordService.getOrderRecord.mockRejectedValue(new Error('db down'));

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toThrow('db down');
      expect(adapter.createOrder).not.toHaveBeenCalled();
    });

    // The guard sits AFTER the no-destinations throw, so a cancelled order whose
    // destinations are all inactive still reports the configuration problem.
    it('should still throw NoOrderDestinationsAvailableException when no destination is active', async () => {
      registerTopology([], ['dest-disabled']);
      orderRecordService.getOrderRecord.mockResolvedValue(cancelledRecord);

      await expect(
        service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' })
      ).rejects.toThrow(NoOrderDestinationsAvailableException);
    });
  });
  // #4455 — a destination that knows none of the order's lines is skipped.
  describe('destination catalogue coverage (#4455)', () => {
    /** Mappings exist only for the given (entityType, internalId) -> connection ids. */
    const mappingsOnly =
      (table: Record<string, string[]>, orderMappings: ExternalIdMapping[] = []) =>
      (entityType: string, internalId: string): Promise<ExternalIdMapping[]> =>
        Promise.resolve(
          entityType === 'Order'
            ? orderMappings
            : (table[`${entityType}:${internalId}`] ?? []).map((connectionId) => ({
                entityType,
                externalId: `ext-${connectionId}`,
                connectionId,
                platformType: 'test',
              }))
        );

    const twoLineOrder = (): Order => ({
      ...createOrder(),
      items: [
        { id: 'item-1', productId: 'ol_product_a', variantId: 'ol_variant_a', quantity: 1, price: 10, sku: 'A' },
        { id: 'item-2', productId: 'ol_product_b', variantId: 'ol_variant_b', quantity: 1, price: 20, sku: 'B' },
      ],
    });

    it('should not call createOrder and should report skipped_unmapped when the destination knows no line', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(mappingsOnly({}));

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(results).toEqual([
        { destinationConnectionId: 'dest-a', status: 'skipped_unmapped', unmappedLineCount: 2 },
      ]);
      expect(adapter.createOrder).not.toHaveBeenCalled();
      expect(syncLock.acquire).not.toHaveBeenCalled();
      expect(postSaleInventoryRefresh.enqueue).not.toHaveBeenCalled();
    });

    it('should still dispatch, and fail explicitly, when only some lines are known (never a partial order)', async () => {
      const adapter = makeAdapter();
      adapter.createOrder.mockRejectedValue(new Error('Product not found: ol_product_b'));
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(
        mappingsOnly({ 'Product:ol_product_a': ['dest-a'] })
      );

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
      expect(results).toEqual([
        {
          destinationConnectionId: 'dest-a',
          status: 'failed',
          error: { message: 'Product not found: ol_product_b' },
        },
      ]);
    });

    it('should mirror to the destination that knows the lines and skip the one that does not', async () => {
      const known = makeAdapter({ orderId: 'PS-1' });
      const foreign = makeAdapter();
      registerDestinations([
        { connectionId: 'dest-known', adapter: known },
        { connectionId: 'dest-foreign', adapter: foreign },
      ]);
      identifierMapping.getExternalIds.mockImplementation(
        mappingsOnly({
          'Product:ol_product_a': ['dest-known'],
          'Product:ol_product_b': ['dest-known'],
        })
      );

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(known.createOrder).toHaveBeenCalledTimes(1);
      expect(foreign.createOrder).not.toHaveBeenCalled();
      expect(results).toEqual([
        expect.objectContaining({ destinationConnectionId: 'dest-known', status: 'success' }),
        { destinationConnectionId: 'dest-foreign', status: 'skipped_unmapped', unmappedLineCount: 2 },
      ]);
    });

    it.each([
      ['ProductVariant', 'ol_variant_a'],
      ['ShopProduct', 'ol_variant_a'],
      ['ShopProduct', 'ol_product_a'],
      ['ShopProductVariant', 'ol_variant_a'],
    ])('should count a %s mapping of %s as known, so a published product still fails loudly', async (entityType, internalId) => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(
        mappingsOnly({ [`${entityType}:${internalId}`]: ['dest-a'] })
      );

      await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
    });

    it('should not skip a destination that already holds the order (synced row), so updates still reach it', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(mappingsOnly({}));
      orderRecordService.getOrderRecord.mockResolvedValue({
        isCancelled: false,
        cancelledAt: null,
        syncStatus: [{ destinationConnectionId: 'dest-a', status: 'synced', externalOrderId: '7' }],
      } as unknown as OrderRecord);

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(results[0]).toMatchObject({ destinationConnectionId: 'dest-a', status: 'success' });
    });

    it('should not skip a destination that already has an order mapping', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(
        mappingsOnly({}, [
          { entityType: 'Order', externalId: 'PS-9', connectionId: 'dest-a', platformType: 'prestashop' },
        ])
      );

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(results[0]).toMatchObject({
        destinationConnectionId: 'dest-a',
        status: 'success',
        orderRef: { orderId: 'PS-9' },
      });
    });

    it('should dispatch to every destination when coverage cannot be read (never turns a read error into a skip)', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation((entityType: string) =>
        entityType === 'Order' ? Promise.resolve([]) : Promise.reject(new Error('mapping db down'))
      );

      const results = await service.syncOrder({ order: twoLineOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
      expect(results[0]).toMatchObject({ status: 'success' });
    });

    it('should skip a catalogue-less line without reading mappings for its synthetic product id', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockImplementation(mappingsOnly({}));
      const order: Order = {
        ...createOrder(),
        items: [{ id: 'item-1', productId: `${UNMATCHED_PRODUCT_ID_PREFIX}abc`, quantity: 1, price: 5, sku: 'X' }],
      };

      const results = await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(results).toEqual([
        { destinationConnectionId: 'dest-a', status: 'skipped_unmapped', unmappedLineCount: 1 },
      ]);
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalledWith(
        'Product',
        `${UNMATCHED_PRODUCT_ID_PREFIX}abc`
      );
    });
  });
  // ── Characterisation of the UNFILTERED fan-out (#2397) ────────────────────
  //
  // Written against, and passing on, the code as it stood BEFORE the router
  // filter existed. That ordering is the point: a characterisation test written
  // afterwards encodes the change rather than the behaviour it was supposed to
  // preserve. Nothing in this block may be edited when the filter lands — if it
  // needs an edit, the filter changed the default path and the claim
  // "absent field => byte-identical fan-out" is false.
  describe('unfiltered fan-out characterisation', () => {
    const FROZEN_NOW = new Date('2026-08-31T12:00:00.000Z');

    it('should list destinations by capability alone, without building their adapters', async () => {
      const adapter = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      // Exactly one DESTINATION listing call, naming only the capability. The
      // filter must be applied to the RESULT, never pushed into the listing
      // argument, or the three conditions behind an empty result stop being
      // distinguishable.
      //
      // Selected by capability rather than by call index: `syncOrder` also
      // lists `InventoryMaster` for #2623's post-sale refresh, which is a
      // different question asked of the same mocked method. Counting every
      // call would make this assertion fail whenever an unrelated capability
      // lookup is added — a fact about the destination listing is what the
      // characterisation claims, and that claim is unchanged.
      const listingArgs = integrationsService.listCapabilityAdapters.mock.calls.map(
        ([arg]) => arg as Record<string, unknown>
      );
      const destinationListings = listingArgs.filter(
        (arg) => arg.capability === 'OrderProcessorManager'
      );
      expect(destinationListings).toHaveLength(1);
      const [listingArg] = destinationListings;
      // Lazy since ADR-093: a shop this order does not go to is never built, so
      // its broken credentials cannot stop the order.
      expect(listingArg).toStrictEqual({ capability: 'OrderProcessorManager', lazy: true });
    });

    it('should hand the destination a byte-identical createOrder payload', async () => {
      jest.useFakeTimers().setSystemTime(FROZEN_NOW);
      try {
        const adapter = makeAdapter();
        registerDestinations([{ connectionId: 'dest-a', adapter }]);

        await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          sourceEventId: 'event-456',
        });

        // toStrictEqual, not toEqual: it distinguishes an absent key from one
        // explicitly set to undefined, which is what makes this an assertion
        // about the payload's exact shape rather than about its populated half.
        expect(adapter.createOrder).toHaveBeenCalledTimes(1);
        expect(adapter.createOrder.mock.calls[0][0]).toStrictEqual({
          orderNumber: 'ORDER-001',
          // #3365: the one identifier that is always present. `orderNumber` is
          // optional and Erli's order source never sets it, which left the
          // Subiekt adapter sending an EMPTY idempotency key - the bridge then
          // ran the create unlocked and undeduped, so a timeout retry wrote a
          // second sales order for one sale. Added to this characterisation
          // expectation deliberately, which is what the whole-object assertion
          // is for.
          internalOrderId: 'ol_order_123',
          status: 'processing',
          customerId: 'ol_customer_456',
          items: [
            {
              id: 'item-1',
              productId: 'ol_product_789',
              variantId: undefined,
              quantity: 2,
              price: 29.99,
              sku: 'SKU-001',
            },
          ],
          totals: {
            subtotal: 59.98,
            tax: 0,
            shipping: 5.0,
            total: 64.98,
            currency: 'PLN',
            taxTreatment: undefined,
          },
          shippingAddress: undefined,
          billingAddress: undefined,
          shipping: undefined,
          pickupPoint: undefined,
          source: { connectionId: 'source-1', eventId: 'event-456' },
          paymentStatus: undefined,
          metadata: {
            internalOrderId: 'ol_order_123',
            syncedAt: FROZEN_NOW.toISOString(),
          },
        });
      } finally {
        jest.useRealTimers();
      }
    });

    it('should fan out to every eligible destination except the source', async () => {
      const a = makeAdapter({ orderId: 'ext-a' });
      const b = makeAdapter({ orderId: 'ext-b' });
      const self = makeAdapter({ orderId: 'ext-self' });
      registerDestinations([
        { connectionId: 'dest-a', adapter: a },
        { connectionId: 'source-1', adapter: self },
        { connectionId: 'dest-b', adapter: b },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results.map((r) => r.destinationConnectionId)).toEqual(['dest-a', 'dest-b']);
      expect(self.createOrder).not.toHaveBeenCalled();
    });
  });

  // ── One order, one shop (ADR-093) ─────────────────────────────────────────
  describe('the shop an account names', () => {
    interface Shop {
      id: string;
      status?: string;
      salesSpaceId?: string;
      takesOrders?: boolean;
    }
    interface Case {
      name: string;
      source?: { config?: Record<string, unknown>; isShop?: boolean; salesSpaceId?: string | null };
      shops: Shop[];
      /** Shops the order is already in. */
      holders?: string[];
      sentOnce?: boolean;
      goesTo: string[];
      reason: string | null;
      throws?: boolean;
    }
    const named = (id: string) => ({
      config: { masterCatalogConnectionId: id, orderDestination: 'one-shop' },
    });

    const cases: Case[] = [
      { name: 'every shop when none is named', shops: [{ id: 'a' }, { id: 'b' }], goesTo: ['a', 'b'], reason: null },
      { name: 'the named shop only', source: named('b'), shops: [{ id: 'a' }, { id: 'b' }], goesTo: ['b'], reason: null },
      {
        // Its products come from "b"; that never decided about orders.
        name: 'both shops for an account that was here before this rule',
        source: { config: { masterCatalogConnectionId: 'b' } },
        shops: [{ id: 'a' }, { id: 'b' }],
        goesTo: ['a', 'b'],
        reason: null,
      },
      {
        name: 'the other shop too when a shop that was here before this rule sells',
        source: { isShop: true },
        shops: [{ id: 'a' }],
        goesTo: ['a'],
        reason: null,
      },
      {
        name: 'the working shop when the source of products of an older account is off',
        source: { config: { masterCatalogConnectionId: 'b' } },
        shops: [{ id: 'a' }, { id: 'b', status: 'disabled' }],
        goesTo: ['a'],
        reason: null,
      },
      {
        name: 'nowhere while the named shop is switched off',
        source: named('b'),
        shops: [{ id: 'a' }, { id: 'b', status: 'disabled' }],
        goesTo: [],
        reason: 'chosen-shop-unavailable',
      },
      {
        name: 'nowhere when the named shop belongs to another sales space',
        source: named('b'),
        shops: [{ id: 'a' }, { id: 'b', salesSpaceId: 'sales-space-2' }],
        goesTo: [],
        reason: 'chosen-shop-other-sales-space',
      },
      {
        name: 'every shop when the named one takes no orders',
        source: named('b'),
        shops: [{ id: 'a' }, { id: 'b', takesOrders: false }],
        goesTo: ['a'],
        reason: null,
      },
      {
        name: 'nowhere when the account works without a shop',
        source: { config: { orderDestination: 'none' } },
        shops: [{ id: 'a' }],
        goesTo: [],
        reason: 'account-without-shop',
      },
      {
        name: 'nowhere for an order bought in a shop',
        source: { isShop: true, config: { orderDestination: 'one-shop' } },
        shops: [{ id: 'a' }],
        goesTo: [],
        reason: 'kept-in-source-shop',
      },
      {
        name: 'nowhere, said the older way, for the only shop there is',
        source: { isShop: true, config: { orderDestination: 'one-shop' } },
        shops: [],
        goesTo: [],
        reason: 'no-destination-configured',
      },
      {
        name: 'nowhere when nobody knows whose the account is',
        source: { salesSpaceId: null },
        shops: [{ id: 'a' }, { id: 'b', salesSpaceId: 'sales-space-2' }],
        goesTo: [],
        reason: 'source-without-sales-space',
      },
      {
        name: 'the shop it is already in, whatever is named now',
        source: named('a'),
        shops: [{ id: 'a' }, { id: 'b' }],
        holders: ['b'],
        goesTo: ['b'],
        reason: null,
      },
      {
        name: 'the shop a past choice put it in, when no shop is named now',
        shops: [{ id: 'a' }, { id: 'b' }],
        holders: ['b'],
        sentOnce: true,
        goesTo: ['b'],
        reason: null,
      },
      {
        name: 'every shop when no choice ever put it in one',
        shops: [{ id: 'a' }, { id: 'b' }],
        holders: ['b'],
        goesTo: ['a', 'b'],
        reason: null,
      },
      {
        name: 'the named shop when the one it was in is archived',
        source: named('a'),
        shops: [{ id: 'a' }, { id: 'b', status: 'archived' }],
        holders: ['b'],
        goesTo: ['a'],
        reason: null,
      },
      {
        name: 'nowhere, to be tried again, while the shop it is in is switched off',
        source: named('a'),
        shops: [{ id: 'a' }, { id: 'b', status: 'disabled' }],
        holders: ['b'],
        goesTo: [],
        reason: 'no-active-destination',
        throws: true,
      },
      {
        name: 'nowhere when the shop it is in stopped taking orders',
        source: named('a'),
        shops: [{ id: 'a' }, { id: 'b', takesOrders: false }],
        holders: ['b'],
        goesTo: [],
        reason: 'no-destination-configured',
      },
      {
        name: 'nowhere when the shop it is in moved to another sales space',
        source: named('a'),
        shops: [{ id: 'a' }, { id: 'b', salesSpaceId: 'sales-space-2' }],
        holders: ['b'],
        goesTo: [],
        reason: 'kept-in-source-shop',
      },
    ];

    it.each(cases)('should send the order to $name', async (row) => {
      const { source = {}, shops, holders = [], sentOnce = false } = row;
      const connection = (
        id: string,
        rest: { status?: string; salesSpaceId?: string | null; config?: Record<string, unknown> },
        enabledCapabilities: string[]
      ): Connection =>
        ({
          id,
          name: id,
          platformType: 'test',
          status: rest.status ?? 'active',
          salesSpaceId: rest.salesSpaceId === undefined ? 'sales-space-1' : rest.salesSpaceId,
          config: rest.config ?? {},
          enabledCapabilities,
        }) as unknown as Connection;
      const account = connection(
        'source-1',
        source,
        source.isShop ? ['OrderSource', 'ProductMaster'] : ['OrderSource', 'OfferManager']
      );
      const connections = shops.map((shop) =>
        connection(shop.id, shop, shop.takesOrders === false ? [] : ['OrderProcessorManager'])
      );
      const severalSalesSpaces = connections.some(({ salesSpaceId }) => salesSpaceId === 'sales-space-2');
      const scopeOf = (id: string): SalesSpaceScope =>
        new SalesSpaceScope([account, ...connections].find((c) => c.id === id) ?? null, severalSalesSpaces, new Set());

      catalogueConnectionIds = shops.map(({ id }) => id);
      integrationsService.listCapabilityAdapters.mockImplementation(((filters: {
        capability: string;
        includeAllStatuses?: boolean;
      }) =>
        Promise.resolve(
          connections
            .filter((c) => c.enabledCapabilities.includes(filters.capability))
            .filter((c) =>
              filters.includeAllStatuses ? c.status !== 'archived' : c.status === 'active'
            )
            .map((c) => ({
              connectionId: c.id,
              connection: c,
              adapter: makeAdapter({ orderId: `in-${c.id}` }),
              metadata: {},
            }))
        )) as never);
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        supportedCapabilities: ['ProductMaster', 'OrderProcessorManager'],
      } as never);
      identifierMapping.getExternalIds.mockImplementation(
        withCatalogue(
          holders.map((connectionId) => ({
            entityType: 'Order',
            externalId: `in-${connectionId}`,
            connectionId,
            platformType: 'test',
          }))
        )
      );
      orderRecordService.wasSentToChosenShop.mockResolvedValue(sentOnce);
      service = new OrderSyncService(
        integrationsService,
        mappingConfigService,
        syncLock,
        identifierMapping,
        orderRecordService,
        orderHoldService,
        postSaleInventoryRefresh,
        masterAbsorbedReservations,
        retryClassifierRegistry,
        saleDecrements as unknown as IInventorySaleDecrementService,
        {
          forConnection: (id) => Promise.resolve(scopeOf(id)),
          forConnections: (ids) => Promise.resolve(new Map(ids.map((id) => [id, scopeOf(id)]))),
          assertMayWorkTogether: () => Promise.resolve(),
        }
      );

      const sync = service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      if (row.throws) {
        await expect(sync).rejects.toBeInstanceOf(NoOrderDestinationsAvailableException);
      } else {
        expect((await sync).map((result) => result.destinationConnectionId)).toEqual(row.goesTo);
      }
      const [, block] = orderRecordService.markDestinationRoutingBlock.mock.calls[0];
      expect(block?.reason ?? null).toBe(row.reason);
    });
  });

  // The listing is lazy, so an adapter that cannot be built fails here and not there.
  describe('a destination whose adapter cannot be built', () => {
    const register = (error: Error, ...working: string[]): void => {
      registerDestinations(
        working.map((connectionId) => ({ connectionId, adapter: makeAdapter() }))
      );
      const list = integrationsService.listCapabilityAdapters.getMockImplementation();
      integrationsService.listCapabilityAdapters.mockImplementation((async (filters: never) => [
        ...((await list?.(filters)) ?? []),
        {
          connectionId: 'broken',
          connection: { id: 'broken' },
          metadata: {},
          get adapter() {
            return Promise.reject(error);
          },
        },
      ]) as never);
    };
    const sync = (destinationConnectionIds?: string[]) =>
      service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        ...(destinationConnectionIds ? { destinationConnectionIds } : {}),
      });

    it('should skip it and send the order to the other shops when its adapter is not in this build', async () => {
      register(new AdapterNotFoundException('gone.v1'), 'dest-a');
      expect((await sync()).map((result) => result.destinationConnectionId)).toEqual(['dest-a']);
    });

    it('should report it as unreachable when the router named it', async () => {
      register(new AdapterNotFoundException('gone.v1'), 'dest-a');
      await expect(sync(['broken'])).rejects.toBeInstanceOf(NoOrderDestinationsAvailableException);
      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenCalledWith(
        'ol_order_123',
        expect.objectContaining({ reason: 'routed-destinations-unavailable' })
      );
    });

    it('should fail the run on any other error, so the order is tried again', async () => {
      register(new Error('credentials unreadable'), 'dest-a');
      await expect(sync()).rejects.toThrow('credentials unreadable');
    });
  });

  // ── The destination-routing block write (#2703 / #2704) ───────────────────
  // Level-triggered: every run states the answer, INCLUDING `null`, and `null` is
  // the only thing that clears a stale reason. Clearing is the half of #2100's
  // discipline that regresses silently, so each outcome is asserted explicitly.
  describe('destination-routing block persistence', () => {
    const lastBlock = (): unknown[] | undefined =>
      orderRecordService.markDestinationRoutingBlock.mock.calls.at(-1);

    it('should persist the partial-eligibility reason when the router narrowed the fan-out', async () => {
      jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a', 'dest-offline'],
      });

      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenCalledTimes(1);
      expect(lastBlock()).toEqual([
        createOrder().id,
        expect.objectContaining({
          reason: 'routed-destinations-partially-unavailable',
          detail: expect.stringContaining('dest-offline'),
        }),
      ]);
    });

    it('should persist routed-to-no-destination, and not throw, when the router named nobody', async () => {
      jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: [],
      });

      expect(lastBlock()).toEqual([
        createOrder().id,
        expect.objectContaining({ reason: 'routed-to-no-destination' }),
      ]);
    });

    it('should persist the reason BEFORE throwing when no named destination is eligible', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await expect(
        service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          destinationConnectionIds: ['dest-offline'],
        })
      ).rejects.toBeInstanceOf(NoOrderDestinationsAvailableException);

      expect(lastBlock()).toEqual([
        createOrder().id,
        expect.objectContaining({ reason: 'routed-destinations-unavailable' }),
      ]);
    });

    it('should write an explicit null when nothing narrowed the fan-out', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(orderRecordService.markDestinationRoutingBlock).toHaveBeenCalledTimes(1);
      expect(lastBlock()).toEqual([createOrder().id, null]);
    });

    it('should write null when the router named exactly the eligible destinations', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a'],
      });

      expect(lastBlock()).toEqual([createOrder().id, null]);
    });

    it('should not fail the sync when the block write itself fails', async () => {
      orderRecordService.markDestinationRoutingBlock.mockRejectedValue(new Error('db down'));
      jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results).toHaveLength(1);
    });
  });

  // ── Router-filtered fan-out (#2397) ───────────────────────────────────────
  describe('router-filtered fan-out', () => {
    it('should narrow the fan-out to the destinations the router named', async () => {
      const a = makeAdapter({ orderId: 'ext-a' });
      const b = makeAdapter({ orderId: 'ext-b' });
      const c = makeAdapter({ orderId: 'ext-c' });
      registerDestinations([
        { connectionId: 'dest-a', adapter: a },
        { connectionId: 'dest-b', adapter: b },
        { connectionId: 'dest-c', adapter: c },
      ]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a', 'dest-c'],
      });

      expect(results.map((r) => r.destinationConnectionId)).toEqual(['dest-a', 'dest-c']);
      expect(b.createOrder).not.toHaveBeenCalled();
    });

    // Ruling 1. A deliberate empty routing decision is a NON-EVENT, not a
    // misconfiguration: it must not throw, because a core `orders` exception is
    // registered with no per-plugin retry classifier and is therefore retryable
    // — ~10 full re-runs of syncOrderFromSource ending in a dead job whose
    // lastError blames connection config for what the router chose.
    it('should return no results and never throw when the routing decision named nobody', async () => {
      const a = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter: a }]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: [],
      });

      expect(results).toEqual([]);
      expect(a.createOrder).not.toHaveBeenCalled();
    });

    it('should warn, rather than stay silent, when the routing decision named nobody', async () => {
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: [],
      });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('routing decision named no destination');
    });

    // Ruling 2/3. Condition (c): the router named a destination that is not
    // currently eligible. Distinct from (a) "nothing configured" and from (b)
    // "router chose nobody" — and a genuine new total-failure regression.
    it('should throw naming the unresolved ids when no named destination is eligible', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      let caught: unknown;
      try {
        await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          destinationConnectionIds: ['dest-offline'],
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(NoOrderDestinationsAvailableException);
      const exception = caught as NoOrderDestinationsAvailableException;
      expect(exception.unresolvedDestinationConnectionIds).toEqual(['dest-offline']);
      expect(exception.message).toContain('dest-offline');
    });

    it('should keep the unfiltered throw when destinations exist but none is active', async () => {
      registerTopology([], ['dest-disabled']);

      let caught: unknown;
      try {
        await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(NoOrderDestinationsAvailableException);
      // (a) names no ids — it is not a routing failure.
      expect(
        (caught as NoOrderDestinationsAvailableException).unresolvedDestinationConnectionIds
      ).toBeUndefined();
    });

    // Ruling 6. A narrowed fan-out is never silent, or an operator cannot tell
    // a working router from a broken connection.
    it('should warn naming the unresolved id when only some named destinations resolve', async () => {
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a', 'dest-offline'],
      });

      expect(results.map((r) => r.destinationConnectionId)).toEqual(['dest-a']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('dest-offline');
    });

    // A5. Source exclusion runs BEFORE the filter, so an id echoing the source
    // must not be reported as an unreachable connection.
    it('should not report a source-echo id as unresolved', async () => {
      const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
      registerDestinations([
        { connectionId: 'dest-a', adapter: makeAdapter() },
        { connectionId: 'source-1', adapter: makeAdapter() },
      ]);

      await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a', 'source-1'],
      });

      // Assert on the ID, not on the word: the warn emits a capital-U
      // "Unresolved (unknown, inactive, ...", and `toContain` is
      // case-sensitive — so a lowercase match could never fail and would be a
      // check that cannot fail, which is worse than no check at all.
      const messages = warn.mock.calls.map((c) => String(c[0])).join(' | ');
      expect(messages).not.toContain('source-1');
      // And no warn should fire at all: everything the router named resolved,
      // once the deliberate source exclusion is accounted for.
      expect(warn).not.toHaveBeenCalled();
    });

    // Surfaced by the diff review: the exception must never name the SOURCE
    // connection as an unreachable destination. Routing an order back to where
    // it came from is a distinct router misconfiguration, and the message says
    // so instead of blaming a connection that is working perfectly well.
    it('should not blame the source connection when the routing decision named only it', async () => {
      registerDestinations([
        { connectionId: 'dest-a', adapter: makeAdapter() },
        { connectionId: 'source-1', adapter: makeAdapter() },
      ]);

      let caught: unknown;
      try {
        await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          destinationConnectionIds: ['source-1'],
        });
      } catch (error) {
        caught = error;
      }

      const exception = caught as NoOrderDestinationsAvailableException;
      expect(exception).toBeInstanceOf(NoOrderDestinationsAvailableException);
      expect(exception.unresolvedDestinationConnectionIds).toEqual([]);
      expect(exception.message).toContain('named only the source connection');
      expect(exception.message).not.toContain('none of which is an active');
    });

    it('should name only the genuinely unreachable id when the decision mixes it with a source echo', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter() }]);

      let caught: unknown;
      try {
        await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
          destinationConnectionIds: ['source-1', 'dest-offline', 'dest-offline'],
        });
      } catch (error) {
        caught = error;
      }

      const exception = caught as NoOrderDestinationsAvailableException;
      // Source echo excluded, duplicate deduped. The array IS the claim; the
      // message assertions below are deliberately anchored on both possible
      // render positions, because a bare `'source-1,'` would only catch an
      // echo that is not last in the list.
      expect(exception.unresolvedDestinationConnectionIds).toEqual(['dest-offline']);
      expect(exception.message).toContain('[dest-offline]');
      expect(exception.message).not.toContain('source-1,');
      expect(exception.message).not.toContain('source-1]');
    });

    it('should treat duplicate ids idempotently and never fan out twice', async () => {
      const a = makeAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter: a }]);

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
        destinationConnectionIds: ['dest-a', 'dest-a'],
      });

      expect(results).toHaveLength(1);
      expect(a.createOrder).toHaveBeenCalledTimes(1);
    });
  });

  describe('post-sale master inventory refresh (#2623)', () => {
    // The resolution + enqueue itself now lives in
    // `PostSaleInventoryRefreshService` (shared with the post-document caller,
    // so both build the same dedupe key). What this service still owns is WHEN
    // to ask for it, and that asking can never fail an order sync — so that is
    // what is asserted here; the key format and the master/mapping filtering
    // are covered by that service's own spec.
    const registerDestination = (destinationConnectionId: string): void => {
      integrationsService.listCapabilityAdapters.mockResolvedValue([
        {
          connectionId: destinationConnectionId,
          connection: {} as never,
          adapter: makeAdapter(),
          metadata: {} as never,
        },
      ]);
    };

    it('should ask for a refresh of every product on the order, scoped to that order', async () => {
      registerDestination('dest-a');

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(postSaleInventoryRefresh.enqueue).toHaveBeenCalledWith({
        productIds: ['ol_product_789'],
        // Pinned deliberately: this scope produced the pre-extraction key
        // `order:{id}:inventory:sync:{conn}:{externalId}` and must keep doing
        // so, or an order mid-flight across a deploy re-enqueues under a new
        // key.
        keyScope: 'order:ol_order_123',
      });
    });

    it('should leave an unmatched catalogue-less line out of the refresh (#4283)', async () => {
      registerDestination('dest-a');
      const order = createOrder();
      order.items = [
        ...order.items,
        { id: 'item-2', productId: 'unmatched:source-1:offer-b', quantity: 1, price: 10 },
      ];

      await service.syncOrder({ order, sourceConnectionId: 'source-1' });

      expect(postSaleInventoryRefresh.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ productIds: ['ol_product_789'] })
      );
    });

    it('should not fail order sync when the refresh itself throws', async () => {
      registerDestination('dest-a');
      postSaleInventoryRefresh.enqueue.mockRejectedValue(new Error('queue unavailable'));

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({ status: 'success' });
    });

    it('should ask for nothing when every destination create fails', async () => {
      integrationsService.listCapabilityAdapters.mockResolvedValue([
        {
          connectionId: 'dest-a',
          connection: {} as never,
          adapter: {
            createOrder: jest.fn().mockRejectedValue(new Error('destination down')),
          } as never,
          metadata: {} as never,
        },
      ]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      // Nothing decremented the master, so a refresh would spend outbound
      // quota against it for no observable change.
      expect(postSaleInventoryRefresh.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('holds absorbed by a destination that is also the master', () => {
    // A destination that masters the reserved stock lowers it when the order
    // is created there, so its `published` hold must stop counting or the sale
    // is subtracted twice. Which holds qualify is the inventory context's call;
    // this service owns WHEN to ask, for WHICH connection, and whether that
    // ask republishes.
    it('should ask the destination to consume its holds without republishing when the order was just created', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(masterAbsorbedReservations.consumeAbsorbedHolds).toHaveBeenCalledWith({
        orderRecordId: 'ol_order_123',
        masterConnectionId: 'dest-a',
        productIds: ['ol_product_789'],
        // The post-sale re-read enqueued next republishes with the master's
        // lowered number; republishing here too could publish the pre-sale one.
        propagate: false,
      });
    });

    it('should consume before the post-sale refresh is enqueued', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      const calls: string[] = [];
      masterAbsorbedReservations.consumeAbsorbedHolds.mockImplementation(() => {
        calls.push('consume');
        return Promise.resolve({
          closed: 1,
          alreadyTerminal: 0,
          failed: 0,
          keptUnattributed: 0,
          keptOtherOwner: 0,
          keptUnknownPosition: 0,
          keptDiagnostic: 0,
          keptSharedLine: 0,
          propagationsEnqueued: 0,
        });
      });
      postSaleInventoryRefresh.enqueue.mockImplementation(() => {
        calls.push('refresh');
        return Promise.resolve();
      });

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      // The refresh's `setInventory` propagation must never read an ATP where
      // the absorbed hold still subtracts.
      expect(calls).toEqual(['consume', 'refresh']);
    });

    it('should republish when the order already existed at the destination', async () => {
      const adapter = makeStockLoweringAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'SHOP-42',
          connectionId: 'dest-a',
          platformType: 'shoper',
          entityType: 'Order',
        },
      ]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).not.toHaveBeenCalled();
      // The earlier run's re-read already ran and its key is spent, so nothing
      // else would publish the corrected number.
      expect(masterAbsorbedReservations.consumeAbsorbedHolds).toHaveBeenCalledWith(
        expect.objectContaining({ masterConnectionId: 'dest-a', propagate: true })
      );
    });

    it('should ask only for destinations whose create succeeded', async () => {
      registerDestinations([
        { connectionId: 'dest-ok', adapter: makeStockLoweringAdapter() },
        {
          connectionId: 'dest-down',
          adapter: {
            createOrder: jest.fn().mockRejectedValue(new Error('destination down')),
          } as unknown as OrderProcessorManagerPort,
        },
      ]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(masterAbsorbedReservations.consumeAbsorbedHolds).toHaveBeenCalledTimes(1);
      expect(masterAbsorbedReservations.consumeAbsorbedHolds).toHaveBeenCalledWith(
        expect.objectContaining({ masterConnectionId: 'dest-ok' })
      );
    });

    it('should not fail order sync when consuming the holds throws', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      masterAbsorbedReservations.consumeAbsorbedHolds.mockRejectedValue(new Error('db blip'));

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({ status: 'success' });
      // The hold stays, but the master still gets re-read.
      expect(postSaleInventoryRefresh.enqueue).toHaveBeenCalled();
    });

    it.each([
      ['declares nothing', makeAdapter],
      [
        'declares it does not lower stock',
        () =>
          ({
            createOrder: jest.fn().mockResolvedValue({ orderId: 'dest_order' }),
            lowersStockOnOrderCreate: () => Promise.resolve(false),
          }) as unknown as OrderProcessorManagerPort,
      ],
      [
        'fails to answer',
        () =>
          ({
            createOrder: jest.fn().mockResolvedValue({ orderId: 'dest_order' }),
            lowersStockOnOrderCreate: () => Promise.reject(new Error('shop settings unreadable')),
          }) as unknown as OrderProcessorManagerPort,
      ],
    ])(
      'should keep the holds when the destination %s',
      async (_label: string, build: () => OrderProcessorManagerPort) => {
        // A shop that did not lower its stock never removed the units, so
        // consuming its holds would over-promise until the next master sync.
        registerDestinations([{ connectionId: 'dest-a', adapter: build() }]);

        const results = await service.syncOrder({
          order: createOrder(),
          sourceConnectionId: 'source-1',
        });

        expect(results[0]).toMatchObject({ status: 'success' });
        expect(masterAbsorbedReservations.consumeAbsorbedHolds).not.toHaveBeenCalled();
      }
    );
  });

  describe('bundle components lowered without the OMS (own-SKU bundle)', () => {
    const bundleRequest = () => {
      const order = createOrder();
      return {
        order,
        sourceConnectionId: 'source-1',
        physicalItems: [
          {
            ...order.items[0],
            id: 'item-1~c:v-mug',
            productId: 'ol_product_mug',
            variantId: 'ol_variant_mug',
            parentLineId: 'item-1',
          },
        ],
      };
    };

    it('should lower the components in the source storefront and in a stock-lowering destination, before the holds are consumed', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      const calls: string[] = [];
      saleDecrements.decrementForWork.mockImplementation((input: { workId: string }) => {
        calls.push(input.workId);
        return Promise.resolve({ lines: [], retryableLineIds: [], holdCloseFailedLineIds: [], attention: { kind: 'none' } });
      });
      masterAbsorbedReservations.consumeAbsorbedHolds.mockImplementation(() => {
        calls.push('consume');
        return Promise.resolve({
          closed: 0, alreadyTerminal: 0, failed: 0, keptUnattributed: 0, keptOtherOwner: 0,
          keptUnknownPosition: 0, keptDiagnostic: 0, keptSharedLine: 0, propagationsEnqueued: 0,
        });
      });

      await service.syncOrder(bundleRequest());

      expect(calls).toEqual(['storefront:source-1', 'mirror:dest-a', 'consume']);
      expect(saleDecrements.decrementForWork).toHaveBeenCalledWith(
        expect.objectContaining({
          workId: 'mirror:dest-a',
          bundleLineOwners: ['dest-a'],
          onlyOwnerConnectionId: 'dest-a',
          lines: [
            expect.objectContaining({
              orderLineId: 'item-1~c:v-mug',
              productId: 'ol_product_mug',
              productVariantId: 'ol_variant_mug',
              bundleProductId: 'ol_product_789',
            }),
          ],
        })
      );
    });

    it('should leave a destination that does not lower stock alone', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeAdapter({ orderId: 'x' }) }]);

      await service.syncOrder(bundleRequest());

      expect(saleDecrements.decrementForWork).toHaveBeenCalledTimes(1);
      expect(saleDecrements.decrementForWork).toHaveBeenCalledWith(
        expect.objectContaining({ workId: 'storefront:source-1' })
      );
    });

    it('should lower nothing for an order without bundle components', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(saleDecrements.decrementForWork).not.toHaveBeenCalled();
    });

    it('should lower nothing for an order first seen already cancelled', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      const request = bundleRequest();

      await service.syncOrder({ ...request, order: { ...request.order, status: 'cancelled' } });

      expect(saleDecrements.decrementForWork).not.toHaveBeenCalled();
    });

    it('should lower nothing when the order record is cancelled (a re-ingestion after the reversal)', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      orderRecordService.getOrderRecord.mockResolvedValue({
        isCancelled: true,
        cancelledAt: new Date('2026-08-01T10:00:00.000Z'),
      } as unknown as OrderRecord);

      await service.syncOrder(bundleRequest());

      expect(saleDecrements.decrementForWork).not.toHaveBeenCalled();
    });

    it('should lower nothing when the cancellation cannot be read, and leave it to the next run', async () => {
      orderRecordService.getOrderRecord.mockRejectedValueOnce(new Error('db down'));

      await service.syncOrder(bundleRequest()).catch(() => undefined);

      expect(saleDecrements.decrementForWork).not.toHaveBeenCalled();
    });

    it('should not fail the sync when lowering the components throws', async () => {
      registerDestinations([{ connectionId: 'dest-a', adapter: makeStockLoweringAdapter() }]);
      saleDecrements.decrementForWork.mockRejectedValue(new Error('db blip'));

      const results = await service.syncOrder(bundleRequest());

      expect(results[0]).toMatchObject({ status: 'success' });
    });
  });

  describe('contact refresh on an order the destination already holds', () => {
    // A source may reveal a contact field only after the first create (a
    // marketplace showing the phone once the order is paid). The mapping makes
    // every later run skip the create, so this is the only way the destination
    // ever hears about it.
    type RefreshingAdapter = jest.Mocked<OrderProcessorManagerPort> & {
      refreshOrderContact: jest.Mock;
    };
    const makeRefreshingAdapter = (
      refresh: jest.Mock = jest.fn().mockResolvedValue(undefined)
    ): RefreshingAdapter =>
      ({
        createOrder: jest.fn().mockResolvedValue({ orderId: 'should-not-be-used' }),
        refreshOrderContact: refresh,
      }) as unknown as RefreshingAdapter;

    const mapExisting = (): void => {
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: 'SHOP-42',
          connectionId: 'dest-a',
          platformType: 'shoper',
          entityType: 'Order',
        },
      ]);
    };

    it('should ask the destination to refresh contact details with the mapped id when the create is skipped', async () => {
      const adapter = makeRefreshingAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).not.toHaveBeenCalled();
      expect(adapter.refreshOrderContact).toHaveBeenCalledTimes(1);
      expect(adapter.refreshOrderContact).toHaveBeenCalledWith({
        externalOrderId: 'SHOP-42',
        order: expect.objectContaining({ internalOrderId: 'ol_order_123' }),
      });
    });

    it('should not ask for a refresh when the order was just created', async () => {
      const adapter = makeRefreshingAdapter();
      (adapter.createOrder as jest.Mock).mockResolvedValue({ orderId: 'SHOP-NEW' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      await service.syncOrder({ order: createOrder(), sourceConnectionId: 'source-1' });

      expect(adapter.createOrder).toHaveBeenCalledTimes(1);
      // The create itself carried the latest data.
      expect(adapter.refreshOrderContact).not.toHaveBeenCalled();
    });

    it('should skip quietly when the destination does not implement the refresh', async () => {
      const adapter = makeAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({ status: 'success', orderRef: { orderId: 'SHOP-42' } });
    });

    it('should not fail order sync when the refresh throws', async () => {
      const adapter = makeRefreshingAdapter(jest.fn().mockRejectedValue(new Error('shop down')));
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();

      const results = await service.syncOrder({
        order: createOrder(),
        sourceConnectionId: 'source-1',
      });

      // The order is already at the destination; the next re-ingestion asks again.
      expect(adapter.refreshOrderContact).toHaveBeenCalledTimes(1);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ status: 'success', orderRef: { orderId: 'SHOP-42' } });
    });
  });

  describe('delivery point change on an order the destination already holds (#4195)', () => {
    type DeliveryAdapter = jest.Mocked<OrderProcessorManagerPort> & {
      updateOrderDelivery: jest.Mock;
    };
    const makeDeliveryAdapter = (
      update: jest.Mock = jest.fn().mockResolvedValue({ outcome: 'updated' })
    ): DeliveryAdapter =>
      ({
        createOrder: jest.fn().mockResolvedValue({ orderId: 'should-not-be-used' }),
        updateOrderDelivery: update,
      }) as unknown as DeliveryAdapter;

    const mapExisting = (): void => {
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'SHOP-42', connectionId: 'dest-a', platformType: 'shopify', entityType: 'Order' },
      ]);
    };
    const orderWithLocker = (id: string) =>
      ({ ...createOrder(), pickupPoint: { id } }) as ReturnType<typeof createOrder>;
    const storedFor = (order: ReturnType<typeof createOrder>, extra: object = {}) =>
      orderRecordService.getOrderRecord.mockResolvedValue({
        isCancelled: false,
        syncStatus: [
          {
            destinationConnectionId: 'dest-a',
            status: 'synced',
            deliveryFingerprint: computeDeliveryFingerprint({
              shipping: order.shipping,
              pickupPoint: order.pickupPoint,
            }),
            ...extra,
          },
        ],
      } as never);

    it('should relay a changed pickup point once and report the new fingerprint', async () => {
      const adapter = makeDeliveryAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      storedFor(orderWithLocker('WAW14A'));

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.updateOrderDelivery).toHaveBeenCalledTimes(1);
      expect(adapter.updateOrderDelivery).toHaveBeenCalledWith({
        externalOrderId: 'SHOP-42',
        order: expect.objectContaining({ pickupPoint: { id: 'KRK01M' } }),
      });
      expect(results[0]).toMatchObject({
        status: 'success',
        deliveryFingerprint: computeDeliveryFingerprint({ pickupPoint: { id: 'KRK01M' }, shipping: createOrder().shipping }),
        deliveryUpdate: { outcome: 'updated' },
      });
    });

    it('should carry a caveat the destination reports on an update into the report', async () => {
      const adapter = makeDeliveryAdapter(
        jest.fn().mockResolvedValue({ outcome: 'updated', detail: 'lost the VAT line' })
      );
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      storedFor(orderWithLocker('WAW14A'));

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({
        deliveryUpdate: { outcome: 'updated', detail: 'lost the VAT line' },
      });
    });

    it('should not relay the same delivery point twice', async () => {
      const adapter = makeDeliveryAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      storedFor(orderWithLocker('KRK01M'));

      await service.syncOrder({ order: orderWithLocker('KRK01M'), sourceConnectionId: 'source-1' });

      expect(adapter.updateOrderDelivery).not.toHaveBeenCalled();
    });

    it('should record a baseline and relay nothing when no fingerprint was ever stored', async () => {
      const adapter = makeDeliveryAdapter();
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      orderRecordService.getOrderRecord.mockResolvedValue({
        isCancelled: false,
        syncStatus: [{ destinationConnectionId: 'dest-a', status: 'synced' }],
      } as never);

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.updateOrderDelivery).not.toHaveBeenCalled();
      expect(results[0]).toMatchObject({ deliveryFingerprint: expect.any(String) });
    });

    it('should store the fingerprint of a freshly created order without relaying', async () => {
      const adapter = makeDeliveryAdapter();
      (adapter.createOrder as jest.Mock).mockResolvedValue({ orderId: 'SHOP-NEW' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(adapter.updateOrderDelivery).not.toHaveBeenCalled();
      expect(results[0]).toMatchObject({ created: true, deliveryFingerprint: expect.any(String) });
    });

    it('should report a destination without the capability as unsupported and not fail it', async () => {
      const adapter = makeAdapter({ orderId: 'should-not-be-used' });
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      storedFor(orderWithLocker('WAW14A'));

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({
        status: 'success',
        deliveryUpdate: { outcome: 'unsupported' },
      });
    });

    it('should record a refusal with its reason and the new fingerprint so it is not retried', async () => {
      const adapter = makeDeliveryAdapter(
        jest.fn().mockResolvedValue({ outcome: 'refused', reason: 'fulfilled', detail: 'already fulfilled' })
      );
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      storedFor(orderWithLocker('WAW14A'));

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({
        status: 'success',
        deliveryUpdate: { outcome: 'refused', reason: 'fulfilled', detail: 'already fulfilled' },
      });
      expect((results[0] as { deliveryFingerprint: string }).deliveryFingerprint).toBe(
        computeDeliveryFingerprint({ pickupPoint: { id: 'KRK01M' }, shipping: createOrder().shipping })
      );
    });

    it('should keep the old fingerprint when the update throws so the next run retries', async () => {
      const adapter = makeDeliveryAdapter(jest.fn().mockRejectedValue(new Error('shop down')));
      registerDestinations([{ connectionId: 'dest-a', adapter }]);
      mapExisting();
      const previous = orderWithLocker('WAW14A');
      storedFor(previous);

      const results = await service.syncOrder({
        order: orderWithLocker('KRK01M'),
        sourceConnectionId: 'source-1',
      });

      expect(results[0]).toMatchObject({
        status: 'success',
        deliveryUpdate: { outcome: 'failed', detail: 'shop down' },
        deliveryFingerprint: computeDeliveryFingerprint({
          shipping: previous.shipping,
          pickupPoint: previous.pickupPoint,
        }),
      });
    });
  });
});
