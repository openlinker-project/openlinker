/**
 * Allegro Order Sync End-to-End Integration Test
 *
 * Integration test for the complete Allegro order sync flow:
 * 1. Enqueue `marketplace.orders.poll` job
 * 2. Verify job persisted to database
 * 3. Execute poll handler (mock Allegro API)
 * 4. Verify order sync jobs enqueued
 * 5. Execute order sync handler
 * 6. Verify order routed to OrderProcessorManager
 * 7. Verify cursor updated
 *
 * @module apps/worker/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import { WorkerIntegrationTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { createMockAllegroMarketplaceAdapter } from './helpers/mock-allegro-adapters.helper';
import {
  SYNC_JOB_REPOSITORY_TOKEN,
  JOB_ENQUEUE_TOKEN,
  CONNECTION_CURSOR_REPOSITORY_TOKEN,
} from '@openlinker/core/sync';
import { SyncJobRepositoryPort } from '@openlinker/core/sync';
import { JobEnqueuePort } from '@openlinker/core/sync';
import { ConnectionCursorRepositoryPort } from '@openlinker/core/sync';
import { SyncJobRequest } from '@openlinker/core/sync';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import { IIntegrationsService } from '@openlinker/core/integrations';
import { OrderProcessorManagerPort } from '@openlinker/core/orders';
import {
  IIdentifierMappingService,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
} from '@openlinker/core/identifier-mapping';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { OrderRecordOrmEntity } from '@openlinker/core/orders/orm-entities';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';

describe('Allegro Order Sync End-to-End Integration', () => {
  let harness: WorkerIntegrationTestHarness;
  let jobRepository: SyncJobRepositoryPort;
  let jobEnqueue: JobEnqueuePort;
  let cursorRepository: ConnectionCursorRepositoryPort;
  let integrationsService: IIntegrationsService;
  let dataSource: DataSource;
  let mockMarketplaceAdapter: ReturnType<typeof createMockAllegroMarketplaceAdapter>;
  let mockOrderProcessor: jest.Mocked<OrderProcessorManagerPort>;
  let identifierMapping: IIdentifierMappingService;
  // A real connection row: identifier_mappings.connectionId is a uuid, and the
  // #4455 coverage gate needs a catalogue mapping on the destination.
  let destConnectionId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
    jobRepository = harness.get(SYNC_JOB_REPOSITORY_TOKEN);
    jobEnqueue = harness.get(JOB_ENQUEUE_TOKEN);
    cursorRepository = harness.get(CONNECTION_CURSOR_REPOSITORY_TOKEN);
    integrationsService = harness.get(INTEGRATIONS_SERVICE_TOKEN);
    dataSource = harness.getDataSource();
    identifierMapping = harness.get(IDENTIFIER_MAPPING_SERVICE_TOKEN);

    // Set credentials environment variable for test connection
    process.env.CREDENTIALS_TEST_CREDENTIALS_REF =
      '{"accessToken":"test-token","refreshToken":"test-refresh"}';
  });

  beforeEach(async () => {
    await resetTestHarness();
    destConnectionId = (
      await createTestConnection(dataSource, { platformType: 'prestashop', name: 'Dest PrestaShop' })
    ).id;

    // Create mock adapters for each test
    mockMarketplaceAdapter = createMockAllegroMarketplaceAdapter();
    mockOrderProcessor = {
      createOrder: jest
        .fn()
        .mockResolvedValue({ orderId: randomUUID(), orderNumber: 'PS-ORDER-001' }),
      getOrder: jest.fn(),
      updateOrderStatus: jest.fn(),
      cancelOrder: jest.fn(),
      processReturn: jest.fn(),
      getOrders: jest.fn(),
    } as unknown as jest.Mocked<OrderProcessorManagerPort>;

    // Mock IntegrationsService to return our mock adapters
    jest
      .spyOn(integrationsService, 'getCapabilityAdapter')
      .mockImplementation(async (_connectionId: string, capability: string) => {
        // Post-#328: order ingestion resolves 'OrderSource'; offer-side resolves 'OfferManager'.
        // The helper factory returns a combined mock so both capabilities share the same shape.
        if (capability === 'OrderSource' || capability === 'OfferManager') {
          return mockMarketplaceAdapter as any;
        }
        if (capability === 'OrderProcessorManager') {
          return mockOrderProcessor as any;
        }
        throw new Error(`Unsupported capability: ${capability}`);
      });

    // Order routing resolves destinations via listCapabilityAdapters (one
    // OrderProcessorManager destination, distinct from the Allegro source).
    jest
      .spyOn(integrationsService, 'listCapabilityAdapters')
      .mockImplementation(async (filters: { capability: string }) => {
        if (filters.capability === 'OrderProcessorManager') {
          return [
            {
              connectionId: destConnectionId,
              connection: {} as any,
              adapter: mockOrderProcessor as any,
              metadata: {} as any,
            },
          ];
        }
        return [];
      });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('Complete Order Sync Flow', () => {
    it('should sync orders from poll to order processor', async () => {
      // 1. Create test connection
      const connection = await createTestConnection(dataSource, {
        platformType: 'allegro',
        status: 'active',
        credentialsRef: 'test-credentials-ref',
        adapterKey: 'allegro.publicapi.v1',
      });

      // Seed a product + variant and the offer→variant mapping required by
      // IncomingOrderItemRef(type='offer') resolution. OrderItemRefResolver maps
      // the offer external id to an internal *variant* id, then loads that variant.
      const product = new ProductOrmEntity();
      product.id = 'ol_product_test_1';
      product.name = 'Test Product';
      await dataSource.getRepository(ProductOrmEntity).save(product);

      const variant = new ProductVariantOrmEntity();
      variant.id = 'ol_variant_test_1';
      variant.productId = product.id;
      await dataSource.getRepository(ProductVariantOrmEntity).save(variant);

      await identifierMapping.createMapping('Offer', 'offer-1', connection.id, variant.id);
      // #4455 - the destination must know the product, or the order is skipped as unmapped.
      await identifierMapping.createMapping(
        CORE_ENTITY_TYPE.ProductVariant,
        'ps-variant-1',
        destConnectionId,
        variant.id
      );

      // 2. Enqueue poll job to Redis Stream
      const pollJobRequest: SyncJobRequest = {
        jobType: 'marketplace.orders.poll',
        connectionId: connection.id,
        payload: {
          schemaVersion: 1,
          cursorKey: 'allegro.orders.lastEventId',
          limit: 10,
        },
        idempotencyKey: `test-allegro-poll-${randomUUID()}`,
      };

      const pollJobId = await jobEnqueue.enqueueJob(pollJobRequest);
      expect(pollJobId).toBeDefined();

      // 3. Persist poll job to database
      const persistedPollJob = await jobRepository.createIfNotExistsByIdempotencyKey({
        jobType: pollJobRequest.jobType,
        connectionId: pollJobRequest.connectionId,
        payload: pollJobRequest.payload,
        idempotencyKey: pollJobRequest.idempotencyKey,
        maxAttempts: 10,
      });

      expect(persistedPollJob.status).toBe('queued');

      // Stub the publish rather than merely spying on it: the harness boots
      // the full role set, so a real publish here reaches the live
      // JobIntakeConsumer + SyncJobRunner (only OL_SCHEDULER_ENABLED is
      // disabled for tests — see harness.ts), which can pick up and process
      // the SAME order concurrently with step 6's manual handler call below.
      // Both resolve the same internal order id + destination connection, so
      // that race intermittently trips the per-(order, destination) create
      // lock with a retryable OrderCreateContendedException. Stubbing keeps
      // the call-shape assertion while removing the double-processing.
      const enqueueSpy = jest
        .spyOn(jobEnqueue, 'enqueueJob')
        .mockResolvedValue({ jobId: randomUUID(), isExisting: false });

      // 4. Execute poll handler
      const { OrdersPollHandler } = require('../../src/sync/handlers/orders-poll.handler');
      const pollHandler = harness.get(OrdersPollHandler);
      await pollHandler.execute(persistedPollJob);

      // Mark poll job as succeeded
      await jobRepository.markSucceeded(persistedPollJob.id, 'ok');

      // 5. Verify order sync jobs were enqueued to the queue (stubbed above,
      // so we assert the call shape rather than a real publish).
      expect(enqueueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'marketplace.order.sync',
          connectionId: connection.id,
          payload: expect.objectContaining({ schemaVersion: 1 }),
        })
      );

      // 6. Execute order sync handler for one order
      const orderSyncPersisted = await jobRepository.createIfNotExistsByIdempotencyKey({
        jobType: 'marketplace.order.sync',
        connectionId: connection.id,
        payload: {
          schemaVersion: 1,
          externalOrderId: 'checkout-form-001',
          sourceEventId: 'event-001',
        },
        idempotencyKey: `test-order-sync-${randomUUID()}`,
        maxAttempts: 10,
      });

      const {
        MarketplaceOrderSyncHandler,
      } = require('../../src/sync/handlers/marketplace-order-sync.handler');
      const orderSyncHandler = harness.get(MarketplaceOrderSyncHandler);
      await orderSyncHandler.execute(orderSyncPersisted);

      // Mark order sync job as succeeded
      await jobRepository.markSucceeded(orderSyncPersisted.id, 'ok');

      // 7. Verify order was routed to OrderProcessorManager
      expect(mockOrderProcessor.createOrder).toHaveBeenCalled();
      const createOrderCall = mockOrderProcessor.createOrder.mock.calls[0][0];
      expect(createOrderCall.orderNumber).toBeDefined();
      expect(createOrderCall.items.length).toBeGreaterThan(0);

      // 8. Verify cursor was updated
      const cursor = await cursorRepository.get(connection.id, 'allegro.orders.lastEventId');
      expect(cursor).toBeDefined();
      expect(cursor).not.toBeNull();
    });

    it('should finish a waiting order after the offer scan links its offer (#4726)', async () => {
      const [connection, other] = await Promise.all(
        ['Allegro A', 'Allegro B'].map((name) =>
          createTestConnection(dataSource, {
            platformType: 'allegro',
            name,
            status: 'active',
            credentialsRef: 'test-credentials-ref',
            adapterKey: 'allegro.publicapi.v1',
          })
        )
      );
      const product = new ProductOrmEntity();
      product.id = 'ol_product_linked_later';
      product.name = 'Test Product';
      await dataSource.getRepository(ProductOrmEntity).save(product);
      const variant = new ProductVariantOrmEntity();
      variant.id = 'ol_variant_linked_later';
      variant.productId = product.id;
      variant.sku = 'SKU-LINKED-LATER';
      await dataSource.getRepository(ProductVariantOrmEntity).save(variant);
      await identifierMapping.createMapping(
        CORE_ENTITY_TYPE.ProductVariant,
        'ps-variant-linked-later',
        destConnectionId,
        variant.id
      );
      Object.assign(mockMarketplaceAdapter, {
        listOffers: jest.fn().mockResolvedValue({
          items: [{ offerId: 'offer-1', externalRef: 'SKU-LINKED-LATER' }],
          nextCursor: null,
        }),
      });
      // Stubbed for the reason given in the test above.
      const enqueueSpy = jest
        .spyOn(jobEnqueue, 'enqueueJob')
        .mockResolvedValue({ jobId: randomUUID(), isExisting: false });

      const {
        MarketplaceOrderSyncHandler,
      } = require('../../src/sync/handlers/marketplace-order-sync.handler');
      const {
        MarketplaceOffersSyncHandler,
      } = require('../../src/sync/handlers/marketplace-offers-sync.handler');
      const run = async (
        handlerClass: unknown,
        request: Pick<SyncJobRequest, 'jobType' | 'connectionId' | 'payload'>
      ): Promise<void> => {
        const job = await jobRepository.createIfNotExistsByIdempotencyKey({
          ...request,
          idempotencyKey: `test-4726-${randomUUID()}`,
          maxAttempts: 10,
        });
        await harness.get<{ execute(j: unknown): Promise<unknown> }>(handlerClass as never).execute(job);
        await jobRepository.markSucceeded(job.id, 'ok');
      };
      const statusOf = async (connectionId: string): Promise<string | undefined> =>
        (
          await dataSource
            .getRepository(OrderRecordOrmEntity)
            .findOneBy({ sourceConnectionId: connectionId })
        )?.recordStatus;

      for (const { id } of [connection, other]) {
        await run(MarketplaceOrderSyncHandler, {
          jobType: 'marketplace.order.sync',
          connectionId: id,
          payload: { schemaVersion: 1, externalOrderId: 'checkout-form-001', sourceEventId: 'event-001' },
        });
        expect(await statusOf(id)).toBe('awaiting_mapping');
      }

      const scan = {
        jobType: 'marketplace.offers.sync' as const,
        connectionId: connection.id,
        payload: { schemaVersion: 1, limit: 50, cursor: null },
      };
      enqueueSpy.mockClear();
      await run(MarketplaceOffersSyncHandler, scan);
      await run(MarketplaceOffersSyncHandler, scan);

      const resumed = enqueueSpy.mock.calls
        .map(([request]) => request)
        .filter(({ jobType }) => jobType === 'marketplace.order.sync');
      // Two scans ask for the same job, so the queue keeps one.
      expect(resumed).toHaveLength(2);
      expect(new Set(resumed.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1);
      expect(resumed[0].connectionId).toBe(connection.id);

      await run(MarketplaceOrderSyncHandler, resumed[0]);
      expect(await statusOf(connection.id)).toBe('ready');
      expect(await statusOf(other.id)).toBe('awaiting_mapping');
      expect(mockOrderProcessor.createOrder).toHaveBeenCalledTimes(1);
    });

    // #2284 — AC 4: a cancellation landing between ingestion and the sync job
    // must withhold destination provisioning entirely.
    it('should not create a destination order when the source cancelled it first', async () => {
      const connection = await createTestConnection(dataSource, {
        platformType: 'allegro',
        status: 'active',
        credentialsRef: 'test-credentials-ref',
        adapterKey: 'allegro.publicapi.v1',
      });

      const product = new ProductOrmEntity();
      product.id = 'ol_product_cancel_1';
      product.name = 'Test Product';
      await dataSource.getRepository(ProductOrmEntity).save(product);

      const variant = new ProductVariantOrmEntity();
      variant.id = 'ol_variant_cancel_1';
      variant.productId = product.id;
      await dataSource.getRepository(ProductVariantOrmEntity).save(variant);

      await identifierMapping.createMapping('Offer', 'offer-1', connection.id, variant.id);
      // #4455 - known to the destination, so the cancellation (not coverage) is what withholds it.
      await identifierMapping.createMapping(
        CORE_ENTITY_TYPE.ProductVariant,
        'ps-variant-cancel-1',
        destConnectionId,
        variant.id
      );

      // Pre-resolve the internal order id the ingestion path will land on, then
      // seed a record already cancelled at source — the window this closes.
      const internalOrderId = await identifierMapping.getOrCreateInternalId(
        CORE_ENTITY_TYPE.Order,
        'checkout-form-001',
        connection.id
      );

      const cancelledAt = new Date('2026-08-01T10:00:00.000Z');
      const recordRepo = dataSource.getRepository(OrderRecordOrmEntity);
      const record = recordRepo.create({
        internalOrderId,
        customerId: null,
        sourceConnectionId: connection.id,
        sourceEventId: null,
        orderSnapshot: {},
        syncStatus: [],
        syncAttempts: [],
        recordStatus: 'ready',
        cancelledAt,
      });
      await recordRepo.save(record);

      const orderSyncPersisted = await jobRepository.createIfNotExistsByIdempotencyKey({
        jobType: 'marketplace.order.sync',
        connectionId: connection.id,
        payload: {
          schemaVersion: 1,
          externalOrderId: 'checkout-form-001',
          sourceEventId: 'event-001',
        },
        idempotencyKey: `test-order-sync-cancelled-${randomUUID()}`,
        maxAttempts: 10,
      });

      const {
        MarketplaceOrderSyncHandler,
      } = require('../../src/sync/handlers/marketplace-order-sync.handler');
      const orderSyncHandler = harness.get(MarketplaceOrderSyncHandler);
      await orderSyncHandler.execute(orderSyncPersisted);

      // No destination order was created, and no destination mapping was written.
      expect(mockOrderProcessor.createOrder).not.toHaveBeenCalled();
      const orderMappings = await identifierMapping.getExternalIds(
        CORE_ENTITY_TYPE.Order,
        internalOrderId
      );
      expect(orderMappings.some((m) => m.connectionId === destConnectionId)).toBe(false);

      // The skip is visible per destination, terminal, and carries its reason.
      const persisted = await recordRepo.findOne({ where: { internalOrderId } });
      expect(persisted?.cancelledAt).not.toBeNull();
      expect(persisted?.syncStatus).toEqual([
        expect.objectContaining({
          destinationConnectionId: destConnectionId,
          status: 'skipped_cancelled',
          error: 'Order cancelled at source before destination create',
        }),
      ]);
    });

    it('should handle cursor persistence correctly', async () => {
      const connection = await createTestConnection(dataSource, {
        platformType: 'allegro',
        status: 'active',
        credentialsRef: 'test-credentials-ref',
        adapterKey: 'allegro.publicapi.v1',
      });

      // Initial poll
      const pollJobRequest: SyncJobRequest = {
        jobType: 'marketplace.orders.poll',
        connectionId: connection.id,
        payload: {
          schemaVersion: 1,
          cursorKey: 'allegro.orders.lastEventId',
          limit: 10,
        },
        idempotencyKey: `test-poll-1-${randomUUID()}`,
      };

      const persistedPollJob = await jobRepository.createIfNotExistsByIdempotencyKey({
        jobType: pollJobRequest.jobType,
        connectionId: pollJobRequest.connectionId,
        payload: pollJobRequest.payload,
        idempotencyKey: pollJobRequest.idempotencyKey,
        maxAttempts: 10,
      });

      const { OrdersPollHandler } = require('../../src/sync/handlers/orders-poll.handler');
      const pollHandler = harness.get(OrdersPollHandler);
      await pollHandler.execute(persistedPollJob);
      await jobRepository.markSucceeded(persistedPollJob.id, 'ok');

      // Get first cursor
      const firstCursor = await cursorRepository.get(connection.id, 'allegro.orders.lastEventId');
      expect(firstCursor).toBeDefined();

      // Second poll should use the cursor
      const pollJobRequest2: SyncJobRequest = {
        jobType: 'marketplace.orders.poll',
        connectionId: connection.id,
        payload: {
          schemaVersion: 1,
          cursorKey: 'allegro.orders.lastEventId',
          limit: 10,
        },
        idempotencyKey: `test-poll-2-${randomUUID()}`,
      };

      const persistedPollJob2 = await jobRepository.createIfNotExistsByIdempotencyKey({
        jobType: pollJobRequest2.jobType,
        connectionId: pollJobRequest2.connectionId,
        payload: pollJobRequest2.payload,
        idempotencyKey: pollJobRequest2.idempotencyKey,
        maxAttempts: 10,
      });

      await pollHandler.execute(persistedPollJob2);
      await jobRepository.markSucceeded(persistedPollJob2.id, 'ok');

      // Verify cursor advanced
      const secondCursor = await cursorRepository.get(connection.id, 'allegro.orders.lastEventId');
      expect(secondCursor).toBeDefined();
      expect(secondCursor).not.toBe(firstCursor);
    });
  });
});
