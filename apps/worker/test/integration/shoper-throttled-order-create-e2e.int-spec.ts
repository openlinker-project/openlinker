/**
 * Shoper Throttled Order Create End-to-End Integration Test (#4608)
 *
 * Drives `marketplace.order.sync` through the real `SyncJobRunner`, order
 * ingestion, Shoper plugin and Redis rate limiter against a fake shop that
 * answers `429` with no `Retry-After`. An order that meets the resulting pause
 * must wait and be created exactly once, never settle as `failed`.
 *
 * Only the order's source (Allegro) and the shop's HTTP answers are faked. Each
 * test spends one real 15 s Shoper request timeout queued behind the pause.
 *
 * @module apps/worker/test/integration
 */
import { randomUUID } from 'crypto';
import type { DataSource } from 'typeorm';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
} from '@openlinker/core/identifier-mapping';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IncomingOrder, OrderSourcePort } from '@openlinker/core/orders';
import { OrderRecordOrmEntity } from '@openlinker/core/orders/orm-entities';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { SyncJobOrmEntity } from '@openlinker/core/sync/orm-entities';
import { SyncJobRunner } from '../../src/sync/sync-job.runner';
import { FakeShoperShop } from './helpers/fake-shoper-shop.helper';
import { createTestConnection } from './helpers/test-connection.helper';
import { createTestSyncJob, getSyncJobById } from './helpers/test-sync-job.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { WorkerIntegrationTestHarness } from './setup';

const VARIANT_ID = 'ol_variant_throttle_1';
const SHOPER_STOCK_ID = 271;

/** The runner's own claim step and in-flight set: what its poll loop runs each tick. */
interface RunnerInternals {
  claimAndStartForLane(lane: 'realtime'): Promise<number>;
  inFlightJobs: Set<Promise<void>>;
}

function incomingOrder(externalOrderId: string): IncomingOrder {
  const address = {
    firstName: 'Jan',
    lastName: 'Testowy',
    address1: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
    country: 'PL',
    phone: '600100200',
  };
  const now = new Date().toISOString();
  return {
    externalOrderId,
    orderNumber: externalOrderId,
    status: 'pending',
    paymentStatus: 'paid',
    customerExternalId: `buyer-${externalOrderId}`,
    customerEmail: `${externalOrderId}@example.com`,
    items: [
      {
        id: 'line-1',
        productRef: { type: 'offer', externalId: 'offer-1' },
        quantity: 2,
        price: 50,
        name: 'Kubek',
        taxRate: '23',
      },
    ],
    totals: {
      subtotal: 100,
      tax: 0,
      shipping: 12,
      total: 112,
      currency: 'PLN',
      taxTreatment: 'inclusive',
    },
    shippingAddress: address,
    billingAddress: address,
    placedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Shoper Throttled Order Create End-to-End Integration (#4608)', () => {
  let harness: WorkerIntegrationTestHarness;
  let dataSource: DataSource;
  let identifierMapping: IIdentifierMappingService;
  let runner: RunnerInternals;
  let shop: FakeShoperShop;
  let sourceConnectionId: string;
  let shoperConnectionId: string;

  beforeAll(async () => {
    process.env.OL_PII_HASH_SALT ??= 'test-salt-for-integration-tests';
    process.env.CREDENTIALS_FAKE_SHOPER = '{"token":"fake-shoper-token"}';
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
    identifierMapping = harness.get(IDENTIFIER_MAPPING_SERVICE_TOKEN);
    runner = harness.get<RunnerInternals>(SyncJobRunner);
  });

  beforeEach(async () => {
    await resetTestHarness();

    // A host per test: the pause and its streak belong to the shop's host.
    shop = new FakeShoperShop(`shop-${randomUUID().slice(0, 8)}.shoparena.pl`);
    shop.install();

    sourceConnectionId = (
      await createTestConnection(dataSource, {
        platformType: 'allegro',
        name: 'Source',
        adapterKey: 'allegro.publicapi.v1',
        config: { environment: 'sandbox' },
        enabledCapabilities: ['OrderSource'],
      })
    ).id;
    shoperConnectionId = (
      await createTestConnection(dataSource, {
        platformType: 'shoper',
        name: 'Shoper',
        adapterKey: 'shoper.restapi.v1',
        config: { baseUrl: shop.host, defaults: { shippingId: 8, paymentId: 1, statusId: 1 } },
        credentialsRef: 'fake-shoper',
        enabledCapabilities: ['OrderProcessorManager'],
      })
    ).id;

    await dataSource
      .getRepository(ProductOrmEntity)
      .save({ id: 'ol_product_throttle_1', name: 'Kubek' });
    await dataSource
      .getRepository(ProductVariantOrmEntity)
      .save({ id: VARIANT_ID, productId: 'ol_product_throttle_1' });
    await identifierMapping.createMapping('Offer', 'offer-1', sourceConnectionId, VARIANT_ID);
    await identifierMapping.createMapping(
      CORE_ENTITY_TYPE.ProductVariant,
      String(SHOPER_STOCK_ID),
      shoperConnectionId,
      VARIANT_ID
    );

    const integrations = harness.get<IIntegrationsService>(INTEGRATIONS_SERVICE_TOKEN);
    const resolveReal = integrations.getCapabilityAdapter.bind(integrations);
    const source: OrderSourcePort = {
      listOrderFeed: () => Promise.resolve({ items: [], nextCursor: null }),
      getOrder: ({ externalOrderId }) => Promise.resolve(incomingOrder(externalOrderId)),
    };
    jest
      .spyOn(integrations, 'getCapabilityAdapter')
      .mockImplementation(
        <T>(connectionId: string, capability: string): Promise<T> =>
          connectionId === sourceConnectionId && capability === 'OrderSource'
            ? Promise.resolve(source as T)
            : resolveReal<T>(connectionId, capability)
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    shop.uninstall();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function queueOrder(externalOrderId: string): Promise<string> {
    const job = await createTestSyncJob(dataSource, {
      jobType: 'marketplace.order.sync',
      connectionId: sourceConnectionId,
      payloadJson: { schemaVersion: 1, externalOrderId },
    });
    return job.id;
  }

  /** One runner tick: claim what is due and wait for it to settle. */
  async function runDueJobs(): Promise<void> {
    await runner.claimAndStartForLane('realtime');
    await Promise.all(runner.inFlightJobs);
  }

  async function readJob(jobId: string): Promise<SyncJobOrmEntity> {
    const job = await getSyncJobById(dataSource, jobId);
    if (!job) {
      throw new Error(`Job ${jobId} not found`);
    }
    return job;
  }

  /** The deferral's delay has passed. */
  async function makeDue(jobId: string): Promise<void> {
    await dataSource.getRepository(SyncJobOrmEntity).update(jobId, { nextRunAt: new Date(0) });
  }

  /** The bucket's pause has passed. It lives in Redis, under a key naming the shop's host. */
  async function endPause(): Promise<void> {
    const redis = harness.getRedisClient();
    const keys = (await redis?.keys(`*${shop.host}*`)) ?? [];
    expect(keys).not.toHaveLength(0);
    await redis?.del(keys);
  }

  async function shoperSyncStatus(externalOrderId: string): Promise<string | undefined> {
    const internalOrderId = await identifierMapping.getInternalId(
      CORE_ENTITY_TYPE.Order,
      externalOrderId,
      sourceConnectionId
    );
    const record = await dataSource
      .getRepository(OrderRecordOrmEntity)
      .findOneByOrFail({ internalOrderId: internalOrderId ?? '' });
    return record.syncStatus.find((row) => row.destinationConnectionId === shoperConnectionId)
      ?.status;
  }

  it('should wait and create the order once when it meets a pause another order caused', async () => {
    const throttledJobId = await queueOrder('order-throttled');
    shop.throttleNext();
    await runDueJobs();

    expect(await readJob(throttledJobId)).toMatchObject({ status: 'queued', attempts: 0 });
    expect(shop.requests).toHaveLength(1);

    const waitingJobId = await queueOrder('order-waiting');
    await runDueJobs();

    const waiting = await readJob(waitingJobId);
    expect(waiting).toMatchObject({ status: 'queued', attempts: 0 });
    expect(waiting.lastError).toContain('Request ended while queued for a rate-limit slot');
    expect(waiting.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(Number(waiting.deferredTotalMs)).toBe(30_000);
    expect(await shoperSyncStatus('order-waiting')).not.toBe('failed');
    // The pause held: nothing further reached the shop.
    expect(shop.requests).toHaveLength(1);

    await endPause();
    await makeDue(throttledJobId);
    await makeDue(waitingJobId);
    await runDueJobs();

    for (const jobId of [throttledJobId, waitingJobId]) {
      expect(await readJob(jobId)).toMatchObject({
        status: 'succeeded',
        outcome: 'ok',
        attempts: 0,
      });
    }
    expect(await shoperSyncStatus('order-throttled')).toBe('synced');
    expect(await shoperSyncStatus('order-waiting')).toBe('synced');
    expect(shop.countRequests('POST /orders')).toBe(2);
    expect(new Set(shop.orders.map((order) => order.notes_priv)).size).toBe(2);
    expect(shop.lines).toHaveLength(2);
  });

  it('should leave one complete order when the shop throttles between the header and its line', async () => {
    const jobId = await queueOrder('order-half-built');
    shop.throttleNext('POST /order-products');
    await runDueJobs();

    // The clean-up DELETE was queued behind the pause, so the bare header is still there.
    expect(await readJob(jobId)).toMatchObject({ status: 'queued', attempts: 0 });
    expect(await shoperSyncStatus('order-half-built')).not.toBe('failed');
    expect(shop.orders).toHaveLength(1);
    expect(shop.lines).toHaveLength(0);

    await endPause();
    await makeDue(jobId);
    await runDueJobs();

    expect(await readJob(jobId)).toMatchObject({ status: 'succeeded', outcome: 'ok', attempts: 0 });
    expect(await shoperSyncStatus('order-half-built')).toBe('synced');
    expect(shop.orders).toHaveLength(1);
    expect(shop.lines).toEqual([
      { order_id: shop.orders[0].order_id, stock_id: SHOPER_STOCK_ID, quantity: 2 },
    ]);
  });
});
