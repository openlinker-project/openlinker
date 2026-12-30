/**
 * Products Read API Integration Test
 *
 * Vertical slice covering:
 *   - `currency` persistence round-trip for #358: seed → `GET /products` →
 *     assert the field survives ORM ↔ domain ↔ DTO mapping without loss
 *     (both a populated ISO 4217 code and the null case).
 *   - `variant.price` persistence round-trip for #792 PR 1: seed a product
 *     with a variant carrying a price → `GET /products/:id` → assert the
 *     variant's `price` survives the chain end-to-end. Also covers the
 *     null-price case (returns `null` on the wire).
 *   - `gpsr` persistence: the three-state write (value / explicit null /
 *     undefined leaves the stored value untouched) against real Postgres.
 *   - the `productId` list filter reaching both the rows and the `countMany`
 *     total, combined with search and pagination.
 *
 * Uses real Postgres via Testcontainers.
 *
 * @module apps/api/test/integration
 */
import { DataSource } from 'typeorm';
import {
  Product,
  ProductRepositoryPort,
  PRODUCT_REPOSITORY_TOKEN,
} from '@openlinker/core/products';
import {
  ProductOrmEntity,
  ProductVariantOrmEntity,
} from '@openlinker/core/products/orm-entities';
import {
  getTestHarness,
  IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';
import { loginAsAdmin } from './helpers/test-auth.helper';

interface SeedProductOverrides {
  id?: string;
  name?: string;
  sku?: string | null;
  price?: number | null;
  currency?: string | null;
}

async function seedProduct(
  dataSource: DataSource,
  overrides: SeedProductOverrides = {},
): Promise<ProductOrmEntity> {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const repo = dataSource.getRepository(ProductOrmEntity);
  const entity = repo.create({
    id: `ol_product_fixture_${suffix}`,
    name: 'Test Product',
    sku: 'SKU-FIX',
    price: 29.99,
    currency: null,
    description: null,
    images: null,
    ...overrides,
  });
  return repo.save(entity);
}

interface SeedVariantOverrides {
  id?: string;
  productId: string;
  sku?: string | null;
  price?: number | null;
}

async function seedVariant(
  dataSource: DataSource,
  overrides: SeedVariantOverrides,
): Promise<ProductVariantOrmEntity> {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const repo = dataSource.getRepository(ProductVariantOrmEntity);
  const entity = repo.create({
    id: overrides.id ?? `ol_variant_fixture_${suffix}`,
    productId: overrides.productId,
    sku: overrides.sku ?? 'SKU-FIX-V',
    attributes: null,
    ean: null,
    gtin: null,
    price: overrides.price ?? null,
  });
  return repo.save(entity);
}

describe('Products Read API Integration — currency persistence', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('should surface persisted currency through GET /products', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const token = await loginAsAdmin(http, dataSource);

    const seeded = await seedProduct(dataSource, { currency: 'PLN' });

    const response = await http
      .get('/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const item = response.body.items.find(
      (p: { id: string; currency: string | null }) => p.id === seeded.id,
    );
    expect(item).toBeDefined();
    expect(item.currency).toBe('PLN');
  });

  it('should return null currency when the column is null', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const token = await loginAsAdmin(http, dataSource);

    const seeded = await seedProduct(dataSource, { currency: null });

    const response = await http
      .get('/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const item = response.body.items.find(
      (p: { id: string; currency: string | null }) => p.id === seeded.id,
    );
    expect(item).toBeDefined();
    expect(item.currency).toBeNull();
  });

  it('should surface persisted variant price through GET /products/:id (#792)', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const token = await loginAsAdmin(http, dataSource);

    const product = await seedProduct(dataSource);
    await seedVariant(dataSource, { productId: product.id, price: 19.99 });

    const response = await http
      .get(`/v1/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.variants).toHaveLength(1);
    expect(response.body.variants[0].price).toBe(19.99);
  });

  it('should return null variant price when the column is null (#792)', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const token = await loginAsAdmin(http, dataSource);

    const product = await seedProduct(dataSource);
    await seedVariant(dataSource, { productId: product.id, price: null });

    const response = await http
      .get(`/v1/products/${product.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.variants).toHaveLength(1);
    expect(response.body.variants[0].price).toBeNull();
  });

  it('should persist currency via ProductRepository.upsert (domain → ORM)', async () => {
    const http = harness.getHttp();
    const dataSource = harness.getDataSource();
    const token = await loginAsAdmin(http, dataSource);

    const repo = harness
      .getApp()
      .get<ProductRepositoryPort>(PRODUCT_REPOSITORY_TOKEN);
    const domainProduct: Product = {
      id: `ol_product_upsert_${Date.now()}`,
      name: 'Upsert Roundtrip',
      sku: 'SKU-UPSERT',
      price: 42.5,
      currency: 'PLN',
      description: null,
      images: null,
    };

    await repo.upsert(domainProduct);

    const response = await http
      .get('/v1/products')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const item = response.body.items.find(
      (p: { id: string; currency: string | null }) => p.id === domainProduct.id,
    );
    expect(item).toBeDefined();
    expect(item.currency).toBe('PLN');
  });

  // #1034 — source category ids persist + survive reload. Asserted via the
  // repository (not GET /products): the response DTO does not expose
  // `categories` yet (that surface is #1044). The AC is the persistence
  // round-trip against real Postgres.
  describe('source categories persistence (#1034)', () => {
    const baseProduct = (id: string): Product => ({
      id,
      name: 'Categories Roundtrip',
      sku: null,
      price: null,
      currency: null,
      description: null,
      images: null,
    });

    const getRepo = (): ProductRepositoryPort =>
      harness.getApp().get<ProductRepositoryPort>(PRODUCT_REPOSITORY_TOKEN);

    it('round-trips populated source category ids', async () => {
      const repo = getRepo();
      const id = `ol_product_cats_${Date.now()}`;
      await repo.upsert({ ...baseProduct(id), categories: ['10', '25', '100'] });

      const reloaded = await repo.findById(id);
      expect(reloaded?.categories).toEqual(['10', '25', '100']);
    });

    it('preserves an empty categories array (not coerced to absent)', async () => {
      const repo = getRepo();
      const id = `ol_product_cats_empty_${Date.now()}`;
      await repo.upsert({ ...baseProduct(id), categories: [] });

      const reloaded = await repo.findById(id);
      expect(reloaded?.categories).toEqual([]);
    });

    it('returns absent categories when unset (DB null → undefined)', async () => {
      const repo = getRepo();
      const id = `ol_product_cats_none_${Date.now()}`;
      await repo.upsert(baseProduct(id));

      const reloaded = await repo.findById(id);
      expect(reloaded?.categories).toBeUndefined();
    });
  });

  // GPSR - an undefined `gpsr` must leave the stored declaration untouched, so
  // a sync whose GPSR reference read failed cannot erase it. That property
  // depends on TypeORM skipping undefined columns on update, which only a real
  // database can prove.
  describe('gpsr persistence', () => {
    const gpsr = {
      producer: {
        name: 'Acme Sp. z o.o.',
        address: { street: 'Prosta 1', postalCode: '00-001', city: 'Warszawa', countryCode: 'PL' },
      },
      safetyInformation: { text: 'Keep away from children.', certificateNames: ['CE'] },
    };
    const baseProduct = (id: string): Product => ({
      id,
      name: 'GPSR Roundtrip',
      sku: null,
      price: null,
      currency: null,
      description: null,
      images: null,
    });
    const getRepo = (): ProductRepositoryPort =>
      harness.getApp().get<ProductRepositoryPort>(PRODUCT_REPOSITORY_TOKEN);

    it('should round-trip a stated gpsr through the jsonb column', async () => {
      const repo = getRepo();
      const id = `ol_product_gpsr_${Date.now()}`;
      await repo.upsert({ ...baseProduct(id), gpsr });

      const reloaded = await repo.findById(id);
      expect(reloaded?.gpsr).toEqual(gpsr);
    });

    it('should keep the stored gpsr when a later upsert does not report it', async () => {
      const repo = getRepo();
      const id = `ol_product_gpsr_keep_${Date.now()}`;
      await repo.upsert({ ...baseProduct(id), gpsr });
      await repo.upsert({ ...baseProduct(id), name: 'Renamed' });

      const reloaded = await repo.findById(id);
      expect(reloaded?.name).toBe('Renamed');
      expect(reloaded?.gpsr).toEqual(gpsr);
    });

    it('should clear the stored gpsr when the master reports none', async () => {
      const repo = getRepo();
      const id = `ol_product_gpsr_clear_${Date.now()}`;
      await repo.upsert({ ...baseProduct(id), gpsr });
      await repo.upsert({ ...baseProduct(id), gpsr: null });

      const reloaded = await repo.findById(id);
      expect(reloaded?.gpsr).toBeNull();
    });
  });

  // The productId arm must reach BOTH halves of the paginated-total split
  // (#2944): a refactor of buildFilteredQuery that dropped it from one path
  // would let countMany describe a different set than the rows.
  describe('productId list filter', () => {
    const getRepo = (): ProductRepositoryPort =>
      harness.getApp().get<ProductRepositoryPort>(PRODUCT_REPOSITORY_TOKEN);

    it('should show the products of the shops a sales space owns or uses, and of no other', async () => {
      const dataSource = harness.getDataSource();
      const repo = harness.getApp().get<ProductRepositoryPort>(PRODUCT_REPOSITORY_TOKEN);
      const [own, shared, foreign] = await Promise.all([
        seedProduct(dataSource),
        seedProduct(dataSource),
        seedProduct(dataSource),
      ]);
      const salesSpaces: { id: string }[] = await dataSource.query(
        `INSERT INTO "sales_spaces" ("name", "nameKey") VALUES ('A', 'a'), ('B', 'b') RETURNING "id"`
      );
      const [a, b] = salesSpaces.map((salesSpace) => salesSpace.id);
      const shopOf = async (salesSpaceId: string, productId: string): Promise<string> => {
        const [{ id }]: { id: string }[] = await dataSource.query(
          `INSERT INTO "connections" ("platformType", "name", "status", "config", "credentialsRef", "salesSpaceId")
           VALUES ('prestashop', $1, 'active', '{}', '', $2) RETURNING "id"`,
          [productId, salesSpaceId]
        );
        await dataSource.query(
          `INSERT INTO "identifier_mappings" ("entityType", "internalId", "externalId", "platformType", "connectionId")
           VALUES ('Product', $1, '1', 'prestashop', $2)`,
          [productId, id]
        );
        return id;
      };
      await shopOf(a, own.id);
      const sharedShop = await shopOf(b, shared.id);
      await shopOf(b, foreign.id);
      await dataSource.query(
        `INSERT INTO "connection_sales_space_shares" ("connectionId", "salesSpaceId") VALUES ($1, $2)`,
        [sharedShop, a]
      );

      const page = { limit: 10, offset: 0 };
      const rows = await repo.findManyRows({ salesSpaceId: a }, page);
      expect(rows.map((p) => p.id).sort()).toEqual([own.id, shared.id].sort());
      expect(await repo.countMany({ salesSpaceId: a })).toBe(2);
      expect(await repo.countMany({ salesSpaceId: b })).toBe(2);
    });

    it('should scope rows and countMany to the one product when combined with search and pagination', async () => {
      const dataSource = harness.getDataSource();
      const target = await seedProduct(dataSource, { name: 'Peek Target Mug', sku: 'SKU-PEEK-1' });
      await seedProduct(dataSource, { name: 'Peek Sibling Mug', sku: 'SKU-PEEK-2' });
      await seedProduct(dataSource, { name: 'Unrelated Lamp', sku: 'SKU-OTHER' });
      const repo = getRepo();

      const matching = { productId: target.id, search: 'Peek' };
      const page = { limit: 1, offset: 0 };

      const [listed, rows, total] = await Promise.all([
        repo.findMany(matching, page),
        repo.findManyRows(matching, page),
        repo.countMany(matching),
      ]);

      expect(rows.map((p) => p.id)).toEqual([target.id]);
      expect(listed.items.map((p) => p.id)).toEqual([target.id]);
      expect(total).toBe(1);
      expect(listed.total).toBe(total);

      // A search the target does not match must empty both halves together.
      const excluded = { productId: target.id, search: 'Lamp' };
      const [excludedRows, excludedTotal] = await Promise.all([
        repo.findManyRows(excluded, page),
        repo.countMany(excluded),
      ]);
      expect(excludedRows).toEqual([]);
      expect(excludedTotal).toBe(0);

      // A page past the single match keeps the total honest.
      const pastEnd = await repo.findManyRows(matching, { limit: 1, offset: 1 });
      expect(pastEnd).toEqual([]);
      expect(await repo.countMany(matching)).toBe(1);
    });
  });
});
