/**
 * Products Controller Unit Tests
 *
 * Tests for product and variant read API endpoints.
 *
 * @module apps/api/src/products/http
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { ProductImageProxyService } from '../application/services/product-image-proxy.service';
import { ProductsController, VariantsController } from './products.controller';
import {
  BUNDLE_DEFINITION_SERVICE_TOKEN,
  PRODUCTS_SERVICE_TOKEN,
  TAX_RATE_JOURNAL_SERVICE_TOKEN,
} from '@openlinker/core/products';
import type {
  IProductsService,
  ITaxRateJournalService,
  Product,
  ProductVariant,
  TaxRateJournalEntry,
} from '@openlinker/core/products';
import { IDENTIFIER_MAPPING_SERVICE_TOKEN } from '@openlinker/core/identifier-mapping';
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { AVAILABILITY_SERVICE_TOKEN, INVENTORY_QUERY_SERVICE_TOKEN } from '@openlinker/core/inventory';
import type {
  IAvailabilityService,
  IInventoryQueryService,
  PromisableQuantity,
} from '@openlinker/core/inventory';
import { OFFER_MAPPINGS_SERVICE_TOKEN } from '@openlinker/core/listings';
import type { IOfferMappingsService } from '@openlinker/core/listings';
import { SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN } from '@openlinker/core/listings';
import type { IShopProductMappingsService } from '@openlinker/core/listings';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'ol_product_1',
    name: 'Test Product',
    sku: 'SKU-001',
    price: 29.99,
    currency: null,
    description: 'A test product',
    images: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makeVariant(overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: overrides.id ?? 'ol_product_v1',
    productId: overrides.productId ?? 'ol_product_1',
    sku: overrides.sku ?? 'SKU-001-S',
    attributes: overrides.attributes ?? { size: 'S' },
    ean: overrides.ean ?? '1234567890123',
    gtin: overrides.gtin ?? null,
    price: overrides.price,
    images: overrides.images,
    createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-01-01T00:00:00Z'),
    isStale: overrides.isStale,
    staleAt: overrides.staleAt,
  };
}

function createMockProductsService(): jest.Mocked<IProductsService> {
  return {
    upsertProduct: jest.fn(),
    upsertVariants: jest.fn(),
    getProduct: jest.fn(),
    getProductsByIds: jest.fn(),
    getExistingProductIds: jest.fn(),
    getVariant: jest.fn(),
    getVariantsByProductId: jest.fn(),
    getVariantsByProductIds: jest.fn(),
    getVariantsBySkus: jest.fn(),
  getVariantsByIds: jest.fn(),
    getVariantsByBarcodes: jest.fn(),
    listProducts: jest.fn(),
    listProductRows: jest.fn(),
    countProducts: jest.fn(),
    listVariants: jest.fn(),
    listVariantRows: jest.fn(),
    countVariants: jest.fn(),
    getVariantCountsByProductIds: jest.fn(),
    getStaleVariantCountsByProductIds: jest.fn(),
    getProductIdsWithPackingSteps: jest.fn(),
    markVariantsStaleExcept: jest.fn(),
    clearPriceBasisPending: jest.fn(),
  recordProductTaxRate: jest.fn(),
  recordVariantTaxRate: jest.fn(),
  fillVariantsPhysicalDimensionsIfAbsent: jest.fn(),
  recordVariantCost: jest.fn(),
  fillVariantCostsIfAbsent: jest.fn(),
  clearVariantTaxRate: jest.fn(),
  getEffectiveTaxRate: jest.fn(),
  getTaxRateCoverage: jest.fn(),
  getTaxRateCoverageByConnection: jest.fn(),
  };
}

function createMockInventoryQuery(): jest.Mocked<IInventoryQueryService> {
  return {
    listInventoryItems: jest.fn(),
    getAvailabilityByVariantIds: jest.fn(),
    findAvailabilityByVariantIds: jest.fn(),
    findBinCodesByVariantIds: jest.fn(),
    getProductStockAggregates: jest.fn(),
    getStockViewByVariantIds: jest.fn(),
    // Unused here — the mock satisfies the full IInventoryQueryService shape (#2319, #3240).
    getDuplicatePositionReport: jest.fn(),
    getProvenanceBackfillStatus: jest.fn(),
    resolveStockOwner: jest.fn(),
    listPublishedReservedByLocation: jest.fn(),
  };
}

function createMockAvailability(): jest.Mocked<IAvailabilityService> {
  return {
    getPromisableQuantities: jest.fn(),
    applyPublishControls: jest.fn(),
    applyPublishControlsBatch: jest.fn(),
    getAppliedReserve: jest.fn(),
    getAppliedControls: jest.fn(),
  };
}

function createMockOfferMappings(): jest.Mocked<IOfferMappingsService> {
  return {
    findForVariant: jest.fn(),
    countForVariants: jest.fn(),
    countListedVariantsByProducts: jest.fn(),
  };
}

function createMockShopProductMappings(): jest.Mocked<IShopProductMappingsService> {
  return {
    countListedVariantsByProducts: jest.fn(),
  };
}

function createMockTaxRateJournal(): jest.Mocked<ITaxRateJournalService> {
  return {
    record: jest.fn(),
    getLatestPerConnection: jest.fn(),
  };
}

function makeJournalEntry(overrides: Partial<TaxRateJournalEntry> = {}): TaxRateJournalEntry {
  return {
    id: overrides.id ?? 'entry-1',
    productId: overrides.productId ?? 'ol_product_1',
    variantId: overrides.variantId ?? null,
    connectionId: overrides.connectionId ?? 'conn-shop',
    origin: overrides.origin ?? 'shop',
    taxRate: overrides.taxRate ?? '23',
    frozen: overrides.frozen,
    observedAt: overrides.observedAt ?? new Date('2026-02-01T10:00:00Z'),
    createdAt: overrides.createdAt ?? new Date('2026-02-01T10:00:01Z'),
  };
}

function createMockIdentifierMapping(): jest.Mocked<IdentifierMappingPort> {
  return {
    getOrCreateInternalId: jest.fn(),
    getInternalId: jest.fn(),
    getExternalIds: jest.fn(),
    createMapping: jest.fn(),
    batchGetOrCreateInternalIds: jest.fn(),
    getOrCreateExactMapping: jest.fn(),
    deleteMapping: jest.fn(),
    listExternalIdsByConnection: jest.fn(),
  };
}

describe('ProductsController', () => {
  const mockBundleDefinitions = {
    findCurrentByVariantIds: jest.fn().mockResolvedValue([]),
    findCurrentContainingComponents: jest.fn().mockResolvedValue([]),
  };
  const productImages = { getImage: jest.fn(), getVariantImage: jest.fn() };
  let controller: ProductsController;
  let productsService: jest.Mocked<IProductsService>;
  let identifierMapping: jest.Mocked<IdentifierMappingPort>;
  let inventoryQuery: jest.Mocked<IInventoryQueryService>;
  let availability: jest.Mocked<IAvailabilityService>;
  let offerMappings: jest.Mocked<IOfferMappingsService>;
  let shopProductMappings: jest.Mocked<IShopProductMappingsService>;
  let taxRateJournal: jest.Mocked<ITaxRateJournalService>;

  beforeEach(async () => {
    const mockProductsService = createMockProductsService();
    const mockIdentifierMapping = createMockIdentifierMapping();
    const mockInventoryQuery = createMockInventoryQuery();
    const mockAvailability = createMockAvailability();
    const mockOfferMappings = createMockOfferMappings();
    const mockShopProductMappings = createMockShopProductMappings();
    const mockTaxRateJournal = createMockTaxRateJournal();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        { provide: PRODUCTS_SERVICE_TOKEN, useValue: mockProductsService },
        { provide: IDENTIFIER_MAPPING_SERVICE_TOKEN, useValue: mockIdentifierMapping },
        { provide: INVENTORY_QUERY_SERVICE_TOKEN, useValue: mockInventoryQuery },
        { provide: AVAILABILITY_SERVICE_TOKEN, useValue: mockAvailability },
        { provide: OFFER_MAPPINGS_SERVICE_TOKEN, useValue: mockOfferMappings },
        { provide: SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN, useValue: mockShopProductMappings },
        { provide: TAX_RATE_JOURNAL_SERVICE_TOKEN, useValue: mockTaxRateJournal },
        {
          provide: BUNDLE_DEFINITION_SERVICE_TOKEN,
          useValue: mockBundleDefinitions,
        },
        // Stubbed rather than omitted: the controller takes it by CLASS, so an
        // absent provider fails the whole module and with it every test in this
        // file - which is how it went unnoticed, since nothing here exercises
        // the image route it was added for.
        {
          provide: ProductImageProxyService,
          useValue: productImages,
        },
      ],
    }).compile();

    controller = module.get<ProductsController>(ProductsController);
    productsService = module.get(PRODUCTS_SERVICE_TOKEN);
    identifierMapping = module.get(IDENTIFIER_MAPPING_SERVICE_TOKEN);
    inventoryQuery = module.get(INVENTORY_QUERY_SERVICE_TOKEN);
    availability = module.get(AVAILABILITY_SERVICE_TOKEN);
    offerMappings = module.get(OFFER_MAPPINGS_SERVICE_TOKEN);
    shopProductMappings = module.get(SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN);
    taxRateJournal = module.get(TAX_RATE_JOURNAL_SERVICE_TOKEN);

    jest.clearAllMocks();

    // Enrichment defaults for the list path (#1720): no stock rows, no
    // coverage, no variant counts, no external ids - individual tests
    // override where they assert enrichment mapping.
    inventoryQuery.getProductStockAggregates.mockResolvedValue([]);
    offerMappings.countListedVariantsByProducts.mockResolvedValue([]);
    shopProductMappings.countListedVariantsByProducts.mockResolvedValue([]);
    productsService.getVariantCountsByProductIds.mockResolvedValue(new Map());
    productsService.getStaleVariantCountsByProductIds.mockResolvedValue(new Map());
    productsService.getProductIdsWithPackingSteps.mockResolvedValue(new Set());
    identifierMapping.getExternalIds.mockResolvedValue([]);
    productsService.getVariantsByProductIds.mockResolvedValue([]);
    availability.getPromisableQuantities.mockResolvedValue([]);
    productsService.getProductsByIds.mockResolvedValue([]);
  });

  describe('listProducts', () => {
    it('should return paginated product list', async () => {
      const products = [makeProduct()];
      productsService.listProducts.mockResolvedValue({ items: products, total: 1 });

      const result = await controller.listProducts({ limit: 20, offset: 0 });

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.limit).toBe(20);
      expect(result.offset).toBe(0);
      expect(result.items[0].id).toBe('ol_product_1');
      expect(result.items[0].createdAt).toBe('2026-01-01T00:00:00.000Z');
    });

    it('should pass search filter to service', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });

      await controller.listProducts({ search: 'shirt', limit: 10, offset: 5 });

      expect(productsService.listProducts).toHaveBeenCalledWith(
        {
          search: 'shirt',
          stock: undefined,
          unlistedOnConnectionIds: undefined,
          sourceConnectionId: undefined,
          salesSpaceId: undefined,
        },
        { limit: 10, offset: 5 },
        undefined
      );
    });

    it('should not include variants in list response', async () => {
      productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });

      const result = await controller.listProducts({});

      expect(result.items[0].variants).toBeUndefined();
    });

    it('should pass stock/connectionId filters and sort spec through to the service (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });

      await controller.listProducts({
        stock: 'low',
        connectionId: '11111111-1111-4111-8111-111111111111',
        sort: 'stock',
        dir: 'asc',
        limit: 20,
        offset: 0,
      });

      expect(productsService.listProducts).toHaveBeenCalledWith(
        {
          search: undefined,
          stock: 'low',
          unlistedOnConnectionIds: undefined,
          sourceConnectionId: '11111111-1111-4111-8111-111111111111',
          salesSpaceId: undefined,
        },
        { limit: 20, offset: 0 },
        { field: 'stock', dir: 'asc' }
      );
    });

    it('should default sort direction to desc when only sort is given (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });

      await controller.listProducts({ sort: 'name' });

      expect(productsService.listProducts).toHaveBeenCalledWith(
        expect.anything(),
        { limit: 20, offset: 0 },
        { field: 'name', dir: 'desc' }
      );
    });

    it('should split, trim, dedupe, and cap the unlistedOn CSV (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });
      const idA = '11111111-1111-4111-8111-111111111111';
      const idB = '22222222-2222-4222-8222-222222222222';

      await controller.listProducts({ unlistedOn: ` ${idA} , ${idB},${idA},, ` });

      expect(productsService.listProducts).toHaveBeenCalledWith(
        expect.objectContaining({ unlistedOnConnectionIds: [idA, idB] }),
        { limit: 20, offset: 0 },
        undefined
      );
    });

    it('should cap unlistedOn at 20 connection ids (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });
      const ids = Array.from(
        { length: 25 },
        (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`
      );

      await controller.listProducts({ unlistedOn: ids.join(',') });

      const filters = productsService.listProducts.mock.calls[0][0];
      expect(filters.unlistedOnConnectionIds).toHaveLength(20);
      expect(filters.unlistedOnConnectionIds).toEqual(ids.slice(0, 20));
    });

    it('should reject non-UUID unlistedOn entries with 400 (#1720)', async () => {
      await expect(
        controller.listProducts({ unlistedOn: 'not-a-uuid' })
      ).rejects.toThrow(BadRequestException);
      expect(productsService.listProducts).not.toHaveBeenCalled();
    });

    it('should enrich list items with stock aggregates, coverage, variant counts, and external ids (#1720)', async () => {
      const product = makeProduct();
      productsService.listProducts.mockResolvedValue({ items: [product], total: 1 });
      inventoryQuery.getProductStockAggregates.mockResolvedValue([
        {
          productId: 'ol_product_1',
          totalAvailable: 12,
          totalReserved: 3,
          stockUpdatedAt: new Date('2026-05-01T12:00:00Z'),
        },
      ]);
      offerMappings.countListedVariantsByProducts.mockResolvedValue([
        {
          productId: 'ol_product_1',
          connectionId: 'conn-1',
          platformType: 'allegro',
          listedVariants: 2,
        },
      ]);
      shopProductMappings.countListedVariantsByProducts.mockResolvedValue([
        {
          productId: 'ol_product_1',
          connectionId: 'conn-woo-1',
          platformType: 'woocommerce',
          listedVariants: 1,
        },
      ]);
      productsService.getVariantCountsByProductIds.mockResolvedValue(
        new Map([['ol_product_1', 3]])
      );
      productsService.getStaleVariantCountsByProductIds.mockResolvedValue(
        new Map([['ol_product_1', 1]])
      );
      productsService.getProductIdsWithPackingSteps.mockResolvedValue(new Set(['ol_product_1']));
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: '42',
          platformType: 'prestashop',
          connectionId: 'conn-src',
          entityType: 'Product',
        },
      ]);

      const result = await controller.listProducts({});

      expect(inventoryQuery.getProductStockAggregates).toHaveBeenCalledWith(['ol_product_1']);
      expect(offerMappings.countListedVariantsByProducts).toHaveBeenCalledWith(['ol_product_1']);
      expect(shopProductMappings.countListedVariantsByProducts).toHaveBeenCalledWith([
        'ol_product_1',
      ]);
      expect(productsService.getVariantCountsByProductIds).toHaveBeenCalledWith(['ol_product_1']);
      expect(productsService.getStaleVariantCountsByProductIds).toHaveBeenCalledWith([
        'ol_product_1',
      ]);
      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Product', 'ol_product_1');

      const item = result.items[0];
      expect(item.totalAvailable).toBe(12);
      expect(item.totalReserved).toBe(3);
      expect(item.stockUpdatedAt).toBe('2026-05-01T12:00:00.000Z');
      expect(item.variantCount).toBe(3);
      expect(item.staleVariantCount).toBe(1);
      // One batched read for the page, never one per row (#4363).
      expect(productsService.getProductIdsWithPackingSteps).toHaveBeenCalledTimes(1);
      expect(item.hasPackingSteps).toBe(true);
      // Offer (marketplace) and ShopProduct (shop) coverage rows merge into
      // the same per-product list (#1838 follow-up fix).
      expect(item.listingsCoverage).toEqual([
        { connectionId: 'conn-1', platformType: 'allegro', listedVariants: 2 },
        { connectionId: 'conn-woo-1', platformType: 'woocommerce', listedVariants: 1 },
      ]);
      expect(item.externalIds).toEqual([
        { externalId: '42', platformType: 'prestashop', connectionId: 'conn-src' },
      ]);
    });

    describe('in-bundles count (#3935)', () => {
      it('should count the distinct live bundles that use each product, from one reverse read', async () => {
        productsService.listProducts.mockResolvedValue({
          items: [makeProduct(), makeProduct({ id: 'ol_product_2' })],
          total: 2,
        });
        productsService.getVariantsByProductIds.mockResolvedValue([
          makeVariant({ id: 'v1', productId: 'ol_product_1' }),
          makeVariant({ id: 'v2', productId: 'ol_product_2' }),
        ]);
        mockBundleDefinitions.findCurrentContainingComponents.mockResolvedValue([
          { variantId: 'b1', version: 1, components: [{ variantId: 'v1', productId: 'ol_product_1', quantity: 1 }] },
          { variantId: 'b2', version: 1, components: [{ variantId: 'v1', productId: 'ol_product_1', quantity: 1 }] },
        ]);

        const result = await controller.listProducts({});

        expect(mockBundleDefinitions.findCurrentContainingComponents).toHaveBeenCalledTimes(1);
        expect(result.items.map((i) => i.usedInBundlesCount)).toEqual([2, 0]);
        mockBundleDefinitions.findCurrentContainingComponents.mockResolvedValue([]);
      });

      it('should omit the count rather than state zero when the read fails', async () => {
        productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });
        productsService.getVariantsByProductIds.mockResolvedValue([makeVariant({ id: 'v1', productId: 'ol_product_1' })]);
        mockBundleDefinitions.findCurrentContainingComponents.mockRejectedValueOnce(new Error('db down'));

        const result = await controller.listProducts({});

        expect(result.items[0].usedInBundlesCount).toBeUndefined();
      });
    });

    describe('available-to-promise column (#3621)', () => {
      const atp = (
        id: string,
        quantity: number | null,
        provenance: 'computed' | 'unknown' = 'computed'
      ): PromisableQuantity => ({
        productVariantId: id,
        quantity,
        provenance,
        observedAt: null,
        stalenessMs: null,
        olHeldNotReflected: null,
      });

      it('should sum variant ATP into the product with ONE batched read for the page', async () => {
        productsService.listProducts.mockResolvedValue({
          items: [makeProduct(), makeProduct({ id: 'ol_product_2' })],
          total: 2,
        });
        productsService.getVariantsByProductIds.mockResolvedValue([
          makeVariant({ id: 'v1', productId: 'ol_product_1' }),
          makeVariant({ id: 'v2', productId: 'ol_product_1' }),
          makeVariant({ id: 'v3', productId: 'ol_product_2' }),
        ]);
        availability.getPromisableQuantities.mockResolvedValue([
          atp('v1', 4),
          atp('v2', 0),
          atp('v3', 9),
        ]);

        const result = await controller.listProducts({});

        expect(productsService.getVariantsByProductIds).toHaveBeenCalledTimes(1);
        expect(availability.getPromisableQuantities).toHaveBeenCalledTimes(1);
        expect(availability.getPromisableQuantities).toHaveBeenCalledWith({
          variantIds: ['v1', 'v2', 'v3'],
          scope: { kind: 'global' },
        });
        expect(result.items.map((i) => [i.availableToPromise, i.atpProvenance])).toEqual([
          [4, 'computed'],
          [9, 'computed'],
        ]);
      });

      it('should chunk the availability read at 200 variants per call', async () => {
        productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });
        const variants = Array.from({ length: 450 }, (_, i) =>
          makeVariant({ id: `v${String(i)}`, productId: 'ol_product_1' })
        );
        productsService.getVariantsByProductIds.mockResolvedValue(variants);
        availability.getPromisableQuantities.mockImplementation(({ variantIds }) =>
          Promise.resolve(variantIds.map((id) => atp(id, 1)))
        );

        const result = await controller.listProducts({});

        expect(availability.getPromisableQuantities.mock.calls.map((c) => c[0].variantIds.length))
          .toEqual([200, 200, 50]);
        expect(result.items[0].availableToPromise).toBe(450);
      });

      it('should report the product unknown, never a partial sum, when any variant is unknown', async () => {
        productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });
        productsService.getVariantsByProductIds.mockResolvedValue([
          makeVariant({ id: 'v1' }),
          makeVariant({ id: 'v2' }),
        ]);
        availability.getPromisableQuantities.mockResolvedValue([
          atp('v1', 5),
          atp('v2', null, 'unknown'),
        ]);

        const result = await controller.listProducts({});

        expect(result.items[0].availableToPromise).toBeNull();
        expect(result.items[0].atpProvenance).toBe('unknown');
      });

      it('should report a product with no variants as unknown rather than zero', async () => {
        productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });

        const result = await controller.listProducts({});

        expect(result.items[0].availableToPromise).toBeNull();
        expect(result.items[0].atpProvenance).toBe('unknown');
      });

      it('should degrade the page to unknown instead of failing the list when the read throws', async () => {
        productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });
        productsService.getVariantsByProductIds.mockRejectedValue(new Error('db down'));

        const result = await controller.listProducts({});

        expect(result.items).toHaveLength(1);
        expect(result.items[0].availableToPromise).toBeNull();
        expect(result.items[0].atpProvenance).toBe('unknown');
        // The raw master sum is untouched by an ATP failure.
        expect(result.items[0].totalAvailable).toBe(0);
      });
    });

    it('should zero-fill enrichment when a product has no aggregates, coverage, or variants (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 1 });

      const result = await controller.listProducts({});

      const item = result.items[0];
      expect(item.totalAvailable).toBe(0);
      expect(item.totalReserved).toBe(0);
      expect(item.stockUpdatedAt).toBeNull();
      expect(item.variantCount).toBe(0);
      expect(item.staleVariantCount).toBe(0);
      expect(item.listingsCoverage).toEqual([]);
      expect(item.externalIds).toEqual([]);
    });

    it('should pass hideFullyStale through to the service (#2447)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });

      await controller.listProducts({ hideFullyStale: true, limit: 20, offset: 0 });

      expect(productsService.listProducts).toHaveBeenCalledWith(
        expect.objectContaining({ hideFullyStale: true }),
        { limit: 20, offset: 0 },
        undefined
      );
    });

    it('should skip enrichment reads entirely for an empty page (#1720)', async () => {
      productsService.listProducts.mockResolvedValue({ items: [], total: 0 });

      const result = await controller.listProducts({});

      expect(result.items).toEqual([]);
      expect(inventoryQuery.getProductStockAggregates).not.toHaveBeenCalled();
      expect(offerMappings.countListedVariantsByProducts).not.toHaveBeenCalled();
      expect(shopProductMappings.countListedVariantsByProducts).not.toHaveBeenCalled();
      expect(productsService.getVariantCountsByProductIds).not.toHaveBeenCalled();
      expect(productsService.getStaleVariantCountsByProductIds).not.toHaveBeenCalled();
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalled();
    });
  });

  describe('getProduct', () => {
    it('should return product with variants and external IDs', async () => {
      const product = makeProduct();
      const variant = makeVariant();
      productsService.getProduct.mockResolvedValue(product);
      productsService.listVariants.mockResolvedValue({ items: [variant], total: 1 });
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          externalId: '42',
          platformType: 'prestashop',
          connectionId: 'conn-1',
          entityType: 'Product',
        },
      ]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.id).toBe('ol_product_1');
      expect(result.currency).toBeNull();
      expect(result.variants).toHaveLength(1);
      expect(result.variants![0].id).toBe('ol_product_v1');
      // Variant without a domain `price` serialises as `null` at the wire
      // boundary (variantToDto normalises `undefined ↔ null`).
      expect(result.variants![0].price).toBeNull();
      expect(result.externalIds).toHaveLength(1);
      expect(result.externalIds![0].externalId).toBe('42');
      // Verify correct entity type passed for product and variant
      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Product', 'ol_product_1');
      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Product', 'ol_product_v1');
    });

    it('should surface variant price when the domain entity carries one (#792)', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct());
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ price: 19.99 })],
        total: 1,
      });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].price).toBe(19.99);
    });

    it('should surface isStale/staleAt when the master deleted the variant (#2446)', async () => {
      const staleAt = new Date('2026-03-01T00:00:00Z');
      productsService.getProduct.mockResolvedValue(makeProduct());
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ isStale: true, staleAt })],
        total: 1,
      });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].isStale).toBe(true);
      expect(result.variants![0].staleAt).toBe(staleAt.toISOString());
    });

    it('should default isStale to false and staleAt to null for a live variant', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct());
      productsService.listVariants.mockResolvedValue({ items: [makeVariant()], total: 1 });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].isStale).toBe(false);
      expect(result.variants![0].staleAt).toBeNull();
    });

    it('should surface currency when the domain entity carries one', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct({ currency: 'PLN' }));
      productsService.listVariants.mockResolvedValue({ items: [], total: 0 });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.currency).toBe('PLN');
    });

    it('should throw NotFoundException when product not found', async () => {
      productsService.getProduct.mockResolvedValue(null);

      await expect(controller.getProduct('nonexistent')).rejects.toThrow(NotFoundException);
    });

    it('should name the missing product by code and id (#3865)', async () => {
      productsService.getProduct.mockResolvedValue(null);

      await expect(controller.getProduct('nonexistent')).rejects.toMatchObject({
        response: {
          statusCode: 404,
          code: 'PRODUCT_NOT_FOUND',
          params: { productId: 'nonexistent' },
        },
      });
    });

    it('should expose each variant own images and its resolved default listing images', async () => {
      const gfx = (n: number): string => `https://shop.example/gfx/${n}.jpg`;
      productsService.getProduct.mockResolvedValue(
        makeProduct({ images: [gfx(312), gfx(313), gfx(314), gfx(315)] })
      );
      productsService.listVariants.mockResolvedValue({
        items: [
          makeVariant({ id: 'red', images: [gfx(314)] }),
          makeVariant({ id: 'green', images: [gfx(315)] }),
          makeVariant({ id: 'navy', images: null }),
        ],
        total: 3,
      });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants!.map((v) => [v.id, v.images, v.defaultImages])).toEqual([
        ['red', [gfx(314)], [gfx(314), gfx(312), gfx(313)]],
        ['green', [gfx(315)], [gfx(315), gfx(312), gfx(313)]],
        ['navy', null, [gfx(312), gfx(313)]],
      ]);
      // Every sibling was on the page, so no second read was needed.
      expect(productsService.getVariantsByProductId).not.toHaveBeenCalled();
    });

    it('should resolve default images against every sibling when the detail page is capped', async () => {
      const gfx = (n: number): string => `https://shop.example/gfx/${n}.jpg`;
      const navy = makeVariant({ id: 'navy', images: null });
      const offPage = makeVariant({ id: 'off-page', images: [gfx(2)] });
      productsService.getProduct.mockResolvedValue(makeProduct({ images: [gfx(1), gfx(2)] }));
      productsService.listVariants.mockResolvedValue({ items: [navy], total: 101 });
      productsService.getVariantsByProductId.mockResolvedValue([navy, offPage]);
      identifierMapping.getExternalIds.mockResolvedValue([]);

      const result = await controller.getProduct('ol_product_1');

      expect(productsService.getVariantsByProductId).toHaveBeenCalledWith('ol_product_1');
      expect(result.variants![0].defaultImages).toEqual([gfx(1)]);
    });

    it('should load external IDs in parallel', async () => {
      const product = makeProduct();
      const variants = [makeVariant({ id: 'ol_product_v1' }), makeVariant({ id: 'ol_product_v2' })];
      productsService.getProduct.mockResolvedValue(product);
      productsService.listVariants.mockResolvedValue({ items: variants, total: 2 });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      await controller.getProduct('ol_product_1');

      // 1 call for product + 2 calls for variants = 3 total
      expect(identifierMapping.getExternalIds).toHaveBeenCalledTimes(3);
    });
  });

  describe('variant pictures (#3586)', () => {
    const gfx = (n: number): string => `https://shop.example/gfx/${n}.jpg`;

    it('should point imageUrls at the variant route and mark own images as not from the product', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct({ images: [gfx(1), gfx(2)] }));
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ id: 'red', images: [gfx(2)] })],
        total: 1,
      });

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].imageUrls).toEqual(['/products/variants/red/images/0']);
      expect(result.variants![0].imagesFromProduct).toBe(false);
    });

    it("should fall back to the product's pictures when the variant has none of its own", async () => {
      productsService.getProduct.mockResolvedValue(makeProduct({ images: [gfx(1), gfx(2)] }));
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ id: 'navy', images: null })],
        total: 1,
      });

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].imageUrls).toEqual([
        '/products/variants/navy/images/0',
        '/products/variants/navy/images/1',
      ]);
      expect(result.variants![0].imagesFromProduct).toBe(true);
    });

    it('should report an empty list and imagesFromProduct=false when neither has pictures', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct({ images: null }));
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ id: 'bare', images: null })],
        total: 1,
      });

      const result = await controller.getProduct('ol_product_1');

      expect(result.variants![0].imageUrls).toEqual([]);
      expect(result.variants![0].imagesFromProduct).toBe(false);
    });

    it('should read the parent products of a variant page in ONE batched call', async () => {
      productsService.listVariants.mockResolvedValue({
        items: [
          makeVariant({ id: 'a', productId: 'p1' }),
          makeVariant({ id: 'b', productId: 'p1' }),
          makeVariant({ id: 'c', productId: 'p2', images: [gfx(9)] }),
        ],
        total: 3,
      });
      productsService.getProductsByIds.mockResolvedValue([
        makeProduct({ id: 'p1', images: [gfx(1)] }),
      ]);

      const result = await controller.listVariantsByProduct('p1', { limit: 20, offset: 0 });

      expect(productsService.getProductsByIds).toHaveBeenCalledTimes(1);
      expect(productsService.getProductsByIds).toHaveBeenCalledWith(['p1']);
      expect(result.items.map((v) => v.imagesFromProduct)).toEqual([true, true, false]);
    });

    it('should not read products at all when every variant has its own pictures', async () => {
      productsService.listVariants.mockResolvedValue({
        items: [makeVariant({ images: [gfx(1)] })],
        total: 1,
      });

      await controller.listVariantsByProduct('ol_product_1', { limit: 20, offset: 0 });

      expect(productsService.getProductsByIds).not.toHaveBeenCalled();
    });

    it.each([
      { reason: 'not-ready', status: 503, code: 'PRODUCT_IMAGE_NOT_READY' },
      { reason: 'upstream-unavailable', status: 404, code: 'PRODUCT_IMAGE_NOT_FOUND' },
    ])('should answer $status when the picture failed as $reason', async (expected) => {
      const { reason, status, code } = expected;
      productImages.getImage.mockResolvedValue({ kind: 'failure', reason });
      const setHeader = jest.fn();

      const error = await controller
        .getProductImage('ol_product_1', '0', { setHeader } as never)
        .catch((e: unknown) => e as HttpException);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(status);
      expect((error as HttpException).getResponse()).toMatchObject({ code });
      expect(setHeader.mock.calls).toEqual(status === 503 ? [['Retry-After', '5']] : []);
    });

    it('should declare the variant image route before the routes that would capture it', () => {
      const proto = ProductsController.prototype as unknown as Record<string, unknown>;
      const order = Object.getOwnPropertyNames(proto);
      const pathOf = (name: string): unknown => Reflect.getMetadata(PATH_METADATA, proto[name] as object);

      expect(pathOf('getVariantImage')).toBe('variants/:variantId/images/:index');
      expect(order.indexOf('getVariantImage')).toBeLessThan(order.indexOf('getProductImage'));
      expect(order.indexOf('getVariantImage')).toBeLessThan(order.indexOf('getProduct'));
      expect(order.indexOf('getVariantSummary')).toBeLessThan(order.indexOf('getProduct'));
    });
  });

  describe('getVariantImage (#3586)', () => {
    const res = {
      setHeader: jest.fn(),
      end: jest.fn(),
    };

    beforeEach(() => {
      productImages.getVariantImage.mockReset();
      res.setHeader.mockClear();
      res.end.mockClear();
    });

    it('should stream the bytes with the same headers as the product route', async () => {
      productImages.getVariantImage.mockResolvedValue({
        kind: 'image',
        image: { bytes: Buffer.from('abc'), contentType: 'image/jpeg' },
      });

      await controller.getVariantImage('v1', '0', res as never);

      expect(productImages.getVariantImage).toHaveBeenCalledWith('v1', 0);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, max-age=3600');
      expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
      expect(res.end).toHaveBeenCalled();
    });

    it('should answer 404 for a failure and for a malformed index', async () => {
      productImages.getVariantImage.mockResolvedValue({ kind: 'failure', reason: 'not-found' });

      await expect(controller.getVariantImage('v1', '5', res as never)).rejects.toThrow(
        NotFoundException
      );
      await expect(controller.getVariantImage('v1', '-1', res as never)).rejects.toThrow(
        NotFoundException
      );
      await expect(controller.getVariantImage('v1', 'x', res as never)).rejects.toThrow(
        NotFoundException
      );
      await expect(controller.getVariantImage('v1', 'x', res as never)).rejects.toMatchObject({
        response: {
          code: 'PRODUCT_VARIANT_IMAGE_NOT_FOUND',
          params: { variantId: 'v1', index: 'x' },
        },
      });
    });

    it('should answer 503 with Retry-After when the picture is not fetched yet', async () => {
      productImages.getVariantImage.mockResolvedValue({ kind: 'failure', reason: 'not-ready' });

      await expect(controller.getVariantImage('v1', '0', res as never)).rejects.toMatchObject({
        status: 503,
        response: { code: 'PRODUCT_IMAGE_NOT_READY', params: { index: '0' } },
      });
      expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '5');
    });
  });

  describe('listVariantsByProduct', () => {
    it('should return paginated variants for a product', async () => {
      const variants = [makeVariant()];
      productsService.listVariants.mockResolvedValue({ items: variants, total: 1 });

      const result = await controller.listVariantsByProduct('ol_product_1', {
        limit: 20,
        offset: 0,
      });

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(productsService.listVariants).toHaveBeenCalledWith(
        { productId: 'ol_product_1', search: undefined },
        { limit: 20, offset: 0 }
      );
    });
  });

  describe('getVariantSummary (#464)', () => {
    it('should return id, productId, sku, ean, and attribute-derived name on hit', async () => {
      productsService.getVariant.mockResolvedValue(
        makeVariant({
          id: 'ol_variant_42',
          productId: 'ol_product_1',
          sku: 'SKU-RED-42',
          ean: '5901234123457',
          attributes: { color: 'Red', size: '42' },
        })
      );

      const result = await controller.getVariantSummary('ol_variant_42');

      expect(result).toEqual({
        id: 'ol_variant_42',
        productId: 'ol_product_1',
        sku: 'SKU-RED-42',
        ean: '5901234123457',
        name: 'Red / 42',
        imageUrls: [],
        imagesFromProduct: false,
        isStale: false,
        staleAt: null,
      });
      expect(productsService.getVariant).toHaveBeenCalledWith('ol_variant_42');
    });

    it('should surface isStale/staleAt when the master deleted the variant (#2446)', async () => {
      const staleAt = new Date('2026-03-01T00:00:00Z');
      productsService.getVariant.mockResolvedValue(
        makeVariant({ id: 'ol_variant_44', isStale: true, staleAt })
      );

      const result = await controller.getVariantSummary('ol_variant_44');

      expect(result.isStale).toBe(true);
      expect(result.staleAt).toBe(staleAt.toISOString());
    });

    it('should leave name undefined when the variant has no string attributes', async () => {
      productsService.getVariant.mockResolvedValue(
        makeVariant({ id: 'ol_variant_43', attributes: {} })
      );

      const result = await controller.getVariantSummary('ol_variant_43');

      expect(result.name).toBeUndefined();
    });

    it('should throw NotFoundException when variant not found', async () => {
      productsService.getVariant.mockResolvedValue(null);

      await expect(controller.getVariantSummary('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getTaxRateJournal (#2250)', () => {
    it('should project the latest entry per connection for the product level', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct());
      taxRateJournal.getLatestPerConnection.mockResolvedValue([
        makeJournalEntry({ id: 'e1', connectionId: 'conn-shop', origin: 'shop', taxRate: '23' }),
        makeJournalEntry({
          id: 'e2',
          connectionId: 'conn-allegro',
          origin: 'written-by-us',
          taxRate: '23',
          variantId: 'ol_variant_1',
          frozen: true,
        }),
      ]);

      const result = await controller.getTaxRateJournal('ol_product_1');

      expect(taxRateJournal.getLatestPerConnection).toHaveBeenCalledWith('ol_product_1', null);
      expect(result.items).toEqual([
        {
          id: 'e1',
          productId: 'ol_product_1',
          variantId: null,
          connectionId: 'conn-shop',
          origin: 'shop',
          taxRate: '23',
          frozen: false,
          observedAt: '2026-02-01T10:00:00.000Z',
          createdAt: '2026-02-01T10:00:01.000Z',
        },
        {
          id: 'e2',
          productId: 'ol_product_1',
          variantId: 'ol_variant_1',
          connectionId: 'conn-allegro',
          origin: 'written-by-us',
          taxRate: '23',
          frozen: true,
          observedAt: '2026-02-01T10:00:00.000Z',
          createdAt: '2026-02-01T10:00:01.000Z',
        },
      ]);
    });

    it('should scope the read to a variant when one is given', async () => {
      productsService.getProduct.mockResolvedValue(makeProduct());
      taxRateJournal.getLatestPerConnection.mockResolvedValue([]);

      const result = await controller.getTaxRateJournal('ol_product_1', 'ol_variant_9');

      expect(taxRateJournal.getLatestPerConnection).toHaveBeenCalledWith(
        'ol_product_1',
        'ol_variant_9'
      );
      // An empty journal is a real answer ("nothing observed yet"), not a 404.
      expect(result.items).toEqual([]);
    });

    it('should throw NotFoundException when the product does not exist', async () => {
      productsService.getProduct.mockResolvedValue(null);

      await expect(controller.getTaxRateJournal('missing')).rejects.toThrow(NotFoundException);
      expect(taxRateJournal.getLatestPerConnection).not.toHaveBeenCalled();
    });
  });
  describe('the two-stage read (#2944)', () => {
    it('reads the page ALONE and omits total when withTotal=false', async () => {
      productsService.listProductRows.mockResolvedValue([makeProduct()]);

      const result = await controller.listProducts({ withTotal: false, limit: 5, offset: 40 });

      expect(productsService.listProductRows).toHaveBeenCalledTimes(1);
      // The page WINDOW too - see the orders sibling (#2957 review round 6, I5).
      expect(productsService.listProductRows.mock.calls[0][1]).toStrictEqual({
        limit: 5,
        offset: 40,
      });
      expect(productsService.listProducts).not.toHaveBeenCalled();
      // `in`, not truthiness: `total: 0` passes the latter while being exactly
      // the failure the omission exists to prevent.
      expect('total' in result).toBe(false);
    });

    it('reads both when withTotal is not asked for, exactly as before', async () => {
      productsService.listProducts.mockResolvedValue({ items: [makeProduct()], total: 7 });

      const result = await controller.listProducts({ limit: 20, offset: 0 });

      expect(productsService.listProducts).toHaveBeenCalledTimes(1);
      expect(productsService.listProductRows).not.toHaveBeenCalled();
      expect(result.total).toBe(7);
    });

    it('maps the DTO to filters with ONE function, so list and count cannot drift', async () => {
      productsService.listProductRows.mockResolvedValue([]);
      productsService.countProducts.mockResolvedValue(42);
      const query = {
        search: 'widget',
        stock: 'low' as const,
        taxRateState: 'missing' as const,
        connectionId: '11111111-1111-4111-8111-111111111111',
        hideFullyStale: true,
        bundles: 'only' as const,
        unlistedOn: '22222222-2222-4222-8222-222222222222',
      };

      await controller.listProducts({ ...query, withTotal: false, limit: 20, offset: 0 });
      const counted = await controller.countProducts({ ...query });

      const [listFilters] = productsService.listProductRows.mock.calls[0];
      const [countFilters] = productsService.countProducts.mock.calls[0];
      expect(countFilters).toEqual(listFilters);
      // `toEqual` between the two paths is SYMMETRIC, so it cannot see a mapper
      // that breaks the same way on both sides (#2957 review round 3, S4) -
      // `sourceConnectionId: undefined` would satisfy it. A COMPLETE literal
      // rather than a `toMatchObject` key subset (round 4): a subset has no
      // entry to miss for a filter added later, so it silently stops covering
      // the field it was written for.
      expect(countFilters).toStrictEqual({
        sourceConnectionId: '11111111-1111-4111-8111-111111111111',
          salesSpaceId: undefined,
        search: 'widget',
        stock: 'low',
        taxRateState: 'missing',
        hideFullyStale: true,
        bundleFilter: 'only',
        productId: undefined,
        unlistedOnConnectionIds: ['22222222-2222-4222-8222-222222222222'],
      });
      expect(counted).toEqual({ total: 42 });
    });

    it('applies the unlistedOn guard on the COUNT path too', async () => {
      // The list rejects a malformed CSV with a 400. A count that accepted the
      // same value would answer a number for a filter the page refuses.
      await expect(controller.countProducts({ unlistedOn: 'not-a-uuid' })).rejects.toThrow();
      expect(productsService.countProducts).not.toHaveBeenCalled();
    });

    it('maps the per-product variant DTO with ONE function, so list and count cannot drift', async () => {
      // The assertion the other four list/count pairs carry, and the variant
      // routes did not (#2957 review round 5, I5) - this controller wrote the
      // literal four times across two pairs, identical only because
      // `ListProductVariantsQueryDto` happens to carry nothing but `search`.
      productsService.listVariantRows.mockResolvedValue([]);
      productsService.countVariants.mockResolvedValue(9);

      await controller.listVariantsByProduct('ol_product_1', {
        search: 'AAA',
        withTotal: false,
        limit: 20,
        offset: 0,
      });
      await controller.countVariantsByProduct('ol_product_1', { search: 'AAA' });

      const [listFilters] = productsService.listVariantRows.mock.calls[0];
      const [countFilters] = productsService.countVariants.mock.calls[0];
      expect(countFilters).toEqual(listFilters);
      // `toStrictEqual` for the reason recorded in the listings sibling:
      // `toEqual` treats a key holding `undefined` as absent, so a new filter
      // read from an unset query field would satisfy a literal that omits it.
      expect(countFilters).toStrictEqual({ productId: 'ol_product_1', search: 'AAA' });
    });

    it('splits the per-product variant page from its count', async () => {
      productsService.listVariantRows.mockResolvedValue([makeVariant()]);
      productsService.countVariants.mockResolvedValue(9);

      const page = await controller.listVariantsByProduct('ol_product_1', {
        withTotal: false,
        limit: 5,
        offset: 40,
      });
      const counted = await controller.countVariantsByProduct('ol_product_1', {});

      expect('total' in page).toBe(false);
      // The window too (#2957 review round 7, I3): this read carried no such
      // assertion, so `offset` -> `0` passed all 37 products tests.
      expect(productsService.listVariantRows.mock.calls[0][1]).toStrictEqual({
        limit: 5,
        offset: 40,
      });
      expect(productsService.listVariants).not.toHaveBeenCalled();
      expect(productsService.countVariants).toHaveBeenCalledWith({ productId: 'ol_product_1' });
      expect(counted).toEqual({ total: 9 });
    });
  });
});

describe('VariantsController', () => {
  let controller: VariantsController;
  let productsService: jest.Mocked<IProductsService>;

  beforeEach(async () => {
    const mockProductsService = createMockProductsService();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [VariantsController],
      providers: [{ provide: PRODUCTS_SERVICE_TOKEN, useValue: mockProductsService }],
    }).compile();

    controller = module.get<VariantsController>(VariantsController);
    productsService = module.get(PRODUCTS_SERVICE_TOKEN);

    jest.clearAllMocks();
    productsService.getProductsByIds.mockResolvedValue([]);
  });

  describe('searchVariants', () => {
    it('should search variants across all products', async () => {
      const variants = [makeVariant()];
      productsService.listVariants.mockResolvedValue({ items: variants, total: 1 });

      const result = await controller.searchVariants({
        search: '1234567890123',
        limit: 20,
        offset: 0,
      });

      expect(result.items).toHaveLength(1);
      expect(productsService.listVariants).toHaveBeenCalledWith(
        { search: '1234567890123' },
        { limit: 20, offset: 0 }
      );
    });

    it('should return empty results when no match', async () => {
      productsService.listVariants.mockResolvedValue({ items: [], total: 0 });

      const result = await controller.searchVariants({ search: 'nonexistent' });

      expect(result.items).toHaveLength(0);
      expect(result.total).toBe(0);
    });
  });
  describe('the two-stage read (#2944)', () => {
    it('reads the page ALONE and omits total when withTotal=false', async () => {
      productsService.listVariantRows.mockResolvedValue([makeVariant()]);

      const result = await controller.searchVariants({
        search: 'abc',
        withTotal: false,
        limit: 20,
        offset: 0,
      });

      expect(productsService.listVariantRows).toHaveBeenCalledTimes(1);
      expect(productsService.listVariants).not.toHaveBeenCalled();
      expect('total' in result).toBe(false);
    });

    it('counts under the SAME filters the search applies', async () => {
      productsService.listVariantRows.mockResolvedValue([]);
      productsService.countVariants.mockResolvedValue(4);

      await controller.searchVariants({ search: 'abc', withTotal: false, limit: 20, offset: 40 });
      const counted = await controller.countSearchVariants({ search: 'abc' });

      const [listFilters, listPage] = productsService.listVariantRows.mock.calls[0];
      const [countFilters] = productsService.countVariants.mock.calls[0];
      expect(countFilters).toEqual(listFilters);
      // `toStrictEqual`, and the page window asserted too (#2957 review round
      // 6, I3/I5): `toHaveBeenCalledWith` uses `toEqual` semantics, so a new
      // filter read from an unset query field satisfies a literal that omits
      // it - and no test anywhere pinned a non-zero offset on a rows-only read.
      expect(countFilters).toStrictEqual({ search: 'abc' });
      expect(listPage).toStrictEqual({ limit: 20, offset: 40 });
      expect(counted).toEqual({ total: 4 });
    });
  });
});
