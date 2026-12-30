/**
 * Superseded Synthetic Variant Integration Test (#4623)
 *
 * The products list counts variants and stale variants per product for its
 * "deleted at source" badge. A simple product's synthetic variant goes stale
 * when the product gets combinations, and the adapter drops its
 * `ProductVariant` mapping. That variant is not a deletion, so both counts
 * leave it out. Every real deletion must still be counted.
 *
 * Uses real Postgres via Testcontainers, because the rule is SQL over
 * `product_variants` and `identifier_mappings`.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { IdentifierMappingOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { IProductsService, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
import {
  getTestHarness,
  IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';

interface SeedVariant {
  id: string;
  isStale: boolean;
  mappings: string[];
}

const CONNECTION_ID = randomUUID();

async function seedProduct(dataSource: DataSource, variants: SeedVariant[]): Promise<string> {
  const productId = `ol_product_superseded_${randomUUID()}`;
  const productRepo = dataSource.getRepository(ProductOrmEntity);
  await productRepo.save(productRepo.create({ id: productId, name: productId, sku: null, price: null }));

  const variantRepo = dataSource.getRepository(ProductVariantOrmEntity);
  const mappingRepo = dataSource.getRepository(IdentifierMappingOrmEntity);
  for (const variant of variants) {
    await variantRepo.save(
      variantRepo.create({
        id: variant.id,
        productId,
        sku: null,
        attributes: null,
        ean: null,
        gtin: null,
        isStale: variant.isStale,
        staleAt: variant.isStale ? new Date() : null,
      })
    );
    for (const entityType of variant.mappings) {
      await mappingRepo.save(
        mappingRepo.create({
          entityType,
          internalId: variant.id,
          externalId: `${entityType}-${variant.id}`,
          platformType: 'prestashop',
          connectionId: CONNECTION_ID,
          context: null,
        })
      );
    }
  }
  return productId;
}

const variantId = (): string => `ol_variant_${randomUUID()}`;

describe('Superseded synthetic variant in list counts (#4623)', () => {
  let harness: IntegrationTestHarness;
  let productsService: IProductsService;

  beforeAll(async () => {
    harness = await getTestHarness();
    productsService = harness.getApp().get<IProductsService>(PRODUCTS_SERVICE_TOKEN);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function counts(productId: string): Promise<{ total: number; stale: number }> {
    const [total, stale] = await Promise.all([
      productsService.getVariantCountsByProductIds([productId]),
      productsService.getStaleVariantCountsByProductIds([productId]),
    ]);
    return { total: total.get(productId) ?? 0, stale: stale.get(productId) ?? 0 };
  }

  it('should leave out the synthetic variant when a simple product got combinations', async () => {
    const productId = await seedProduct(harness.getDataSource(), [
      { id: variantId(), isStale: true, mappings: [] },
      { id: variantId(), isStale: false, mappings: ['ProductVariant'] },
      { id: variantId(), isStale: false, mappings: ['ProductVariant'] },
      { id: variantId(), isStale: false, mappings: ['ProductVariant'] },
    ]);

    expect(await counts(productId)).toEqual({ total: 3, stale: 0 });
  });

  it('should count every variant when the whole product was deleted at the source', async () => {
    const productId = await seedProduct(harness.getDataSource(), [
      { id: variantId(), isStale: true, mappings: [] },
    ]);

    expect(await counts(productId)).toEqual({ total: 1, stale: 1 });
  });

  it('should count a deleted combination that still has its ProductVariant mapping', async () => {
    const productId = await seedProduct(harness.getDataSource(), [
      { id: variantId(), isStale: true, mappings: ['ProductVariant'] },
      { id: variantId(), isStale: false, mappings: ['ProductVariant'] },
    ]);

    expect(await counts(productId)).toEqual({ total: 2, stale: 1 });
  });

  it.each(['Offer', 'ShopProduct'])(
    'should count a superseded synthetic variant that has a %s mapping',
    async (listingType) => {
      const productId = await seedProduct(harness.getDataSource(), [
        { id: variantId(), isStale: true, mappings: [listingType] },
        { id: variantId(), isStale: false, mappings: ['ProductVariant'] },
      ]);

      expect(await counts(productId)).toEqual({ total: 2, stale: 1 });
    }
  );
});
