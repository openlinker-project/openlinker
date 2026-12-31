/**
 * Catalogue Stream Integration Test (#4710)
 *
 * The stream decides with raw SQL over four tables, so its rules are proven here against
 * real Postgres through the service: which variants belong to a master, the keyset
 * resume, what counts as sent, waiting and refused, and that "send again" sends.
 *
 * @module apps/api/test/integration/listings
 */
import {
  ADAPTER_FACTORY_RESOLVER_TOKEN,
  ADAPTER_REGISTRY_TOKEN,
  type AdapterFactoryResolverService,
  type AdapterRegistryPort,
} from '@openlinker/core/integrations';
import { CATALOGUE_STREAM_SERVICE_TOKEN, type ICatalogueStreamService } from '@openlinker/core/listings';

import { createTestConnection } from '../helpers/test-connection.helper';
import {
  getTestHarness,
  type IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from '../setup';

const SHOP_ADAPTER_KEY = 'catalogue-stream.test.v1';
const SHOP_PLATFORM = 'catalogue-stream-test';
const INPUT = { cursor: null, budget: 100, scanLimit: 5000 };

describe('Catalogue Stream Integration (#4710)', () => {
  let harness: IntegrationTestHarness;
  let service: ICatalogueStreamService;
  let master: string;
  let shop: string;

  const query = <T>(sql: string, params: unknown[] = []): Promise<T> =>
    harness.getDataSource().query(sql, params);

  beforeAll(async () => {
    harness = await getTestHarness();
    const app = harness.getApp();
    service = app.get(CATALOGUE_STREAM_SERVICE_TOKEN, { strict: false });
    app.get<AdapterRegistryPort>(ADAPTER_REGISTRY_TOKEN).register({
      adapterKey: SHOP_ADAPTER_KEY,
      platformType: SHOP_PLATFORM,
      supportedCapabilities: ['ProductPublisher'],
      displayName: 'Shop (integration test)',
      version: '0.0.0-test',
      isDefault: true,
      acceptsCatalogueStream: true,
    });
    // Queueing a publish checks that the shop has a publisher; nothing here runs the job.
    app
      .get<AdapterFactoryResolverService>(ADAPTER_FACTORY_RESOLVER_TOKEN)
      .registerFactory(SHOP_ADAPTER_KEY, {
        createCapabilityAdapter: <T>(): Promise<T> =>
          Promise.resolve({ publishProduct: jest.fn() } as unknown as T),
      });
  });

  beforeEach(async () => {
    const dataSource = harness.getDataSource();
    master = (
      await createTestConnection(dataSource, {
        platformType: 'prestashop',
        name: 'Catalogue',
        enabledCapabilities: ['ProductMaster'],
      })
    ).id;
    shop = (
      await createTestConnection(dataSource, {
        platformType: SHOP_PLATFORM,
        name: 'Shop',
        adapterKey: SHOP_ADAPTER_KEY,
        enabledCapabilities: ['ProductPublisher'],
        config: {
          masterCatalogConnectionId: master,
          catalogueStream: { enabled: true, status: 'published' },
        },
      })
    ).id;
  });

  afterEach(() => resetTestHarness());
  afterAll(() => teardownTestHarness());

  async function map(entityType: string, internalId: string, connectionId: string): Promise<void> {
    await query(
      `INSERT INTO identifier_mappings
         ("entityType", "internalId", "externalId", "platformType", "connectionId")
       VALUES ($1, $2, $3, 'test', $4)`,
      [entityType, internalId, `ext-${internalId}`, connectionId]
    );
  }

  /** A product of `connectionId` with the given variants. */
  async function product(id: string, variantIds: string[], connectionId = master): Promise<void> {
    await query(`INSERT INTO products (id, name, price, currency) VALUES ($1, $2, 10, 'PLN')`, [
      id,
      `Name of ${id}`,
    ]);
    for (const variantId of variantIds) {
      await query(`INSERT INTO product_variants (id, "productId", sku) VALUES ($1, $2, $3)`, [
        variantId,
        id,
        `sku-${variantId}`,
      ]);
    }
    await map('Product', id, connectionId);
  }

  async function record(variantId: string, status: string): Promise<string> {
    const [{ id }] = await query<{ id: string }[]>(
      `INSERT INTO listing_creation_records ("internalVariantId", "connectionId", status, errors)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        variantId,
        shop,
        status,
        status === 'failed' ? JSON.stringify([{ code: 'NO_PRICE', message: 'No price' }]) : null,
      ]
    );
    return id;
  }

  /** A variant the stream handled. Without a status it was in the shop before the stream. */
  async function handled(variantId: string, status?: string): Promise<void> {
    await query(
      `INSERT INTO catalogue_stream_items
         ("connectionId", "internalVariantId", fingerprint, "requestedAt", "listingCreationRecordId")
       VALUES ($1, $2, 'earlier', $3, $4)`,
      [
        shop,
        variantId,
        status === undefined ? null : new Date(),
        status === undefined ? null : await record(variantId, status),
      ]
    );
  }

  const publishedVariants = async (): Promise<string[]> =>
    (
      await query<{ id: string }[]>(
        `SELECT "internalVariantId" AS id FROM listing_creation_records
         WHERE "connectionId" = $1 ORDER BY "createdAt", 1`,
        [shop]
      )
    ).map(({ id }) => id);

  it('should send only the live variants of the master and adopt one that is in the shop', async () => {
    await product('p1', ['new', 'deleted']);
    await product('p2', ['in-shop']);
    await product('p0', ['of-another-master'], shop);
    await query(`UPDATE product_variants SET "isStale" = true WHERE id = 'deleted'`);
    await map('ShopProduct', 'in-shop', shop);

    expect(await service.run(shop, INPUT)).toMatchObject({
      scanned: 2,
      published: 1,
      adopted: 1,
      nextCursor: null,
    });
    expect(await publishedVariants()).toEqual(['new']);
  });

  it('should resume after the last variant it handled and skip none', async () => {
    await product('p1', ['b', 'a']);
    await product('p2', ['0']);

    const first = await service.run(shop, { ...INPUT, budget: 2 });
    expect(first).toMatchObject({ published: 2, nextCursor: { productId: 'p1', variantId: 'b' } });
    await product('p0', ['added-behind-the-cursor']);

    const second = await service.run(shop, { ...INPUT, cursor: first.nextCursor });
    expect(second).toMatchObject({ scanned: 1, published: 1, nextCursor: null });
    expect((await publishedVariants()).sort()).toEqual(['0', 'a', 'b']);
  });

  it('should count sent, waiting and refused variants and say why one was refused', async () => {
    await product('p1', ['new', 'published', 'running', 'refused', 'adopted']);
    await handled('published', 'published');
    await handled('running', 'pending');
    await handled('refused', 'failed');
    await handled('adopted');

    const overview = await service.getOverview(shop);
    expect(overview).toMatchObject({
      enabled: true,
      blocker: null,
      counts: { total: 5, sent: 2, waiting: 2, refused: 1 },
      refusals: [
        {
          variantId: 'refused',
          productName: 'Name of p1',
          errors: [{ code: 'NO_PRICE' }],
        },
      ],
    });
    const attention = await service.listAttention();
    expect(attention).toMatchObject([
      { connectionId: shop, connectionName: 'Shop', refused: 1 },
    ]);
    // Refused just now, whatever time zone this process runs in.
    for (const at of [overview.refusals[0].refusedAt, attention[0].lastRefusedAt]) {
      expect(Math.abs(Date.now() - at.getTime())).toBeLessThan(60_000);
    }
  });

  it('should send a refused variant again on the next run, and count it as waiting until then', async () => {
    await product('p1', ['refused']);
    await map('ShopProduct', 'refused', shop);
    await handled('refused', 'failed');

    expect(await service.resendRefused(shop)).toBe(1);

    expect((await service.getOverview(shop)).counts).toEqual({
      total: 1,
      sent: 0,
      waiting: 1,
      refused: 0,
    });
    expect(await service.listAttention()).toEqual([]);
    expect(await service.run(shop, INPUT)).toMatchObject({ published: 1, adopted: 0 });
  });

  it('should queue a publish for a new product once, and again only after it changed', async () => {
    await product('p1', ['v1']);

    expect(await service.run(shop, INPUT)).toMatchObject({ published: 1, nextCursor: null });
    const records = await query<{ id: string; status: string; request: unknown }[]>(
      `SELECT id, status, request FROM listing_creation_records WHERE "connectionId" = $1`,
      [shop]
    );
    expect(records).toMatchObject([
      { status: 'pending', request: { status: 'published', keepShopState: true } },
    ]);

    await query(`UPDATE listing_creation_records SET status = 'published' WHERE id = $1`, [
      records[0].id,
    ]);
    expect(await service.run(shop, INPUT)).toMatchObject({ scanned: 1, published: 0 });

    await query(`UPDATE products SET name = 'New name' WHERE id = 'p1'`);
    expect(await service.run(shop, INPUT)).toMatchObject({ scanned: 1, published: 1 });
  });
});
