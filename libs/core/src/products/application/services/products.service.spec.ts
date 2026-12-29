/**
 * Products Service Unit Tests
 *
 * Tests for product and variant read operations.
 *
 * @module libs/core/src/products/application/services
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { ProductsService } from './products.service';
import type { ProductRepositoryPort } from '../../domain/ports/product-repository.port';
import type { ProductVariantRepositoryPort } from '../../domain/ports/product-variant-repository.port';
import type { Product } from '../../domain/entities/product.entity';
import type { ProductVariant } from '../../domain/entities/product-variant.entity';
import { ProductVariantNotFoundError } from '../../domain/exceptions/product-variant-not-found.error';
import { InvalidVariantCostError } from '../../domain/exceptions/invalid-variant-cost.error';
import { PRODUCT_REPOSITORY_TOKEN, PRODUCT_VARIANT_REPOSITORY_TOKEN } from '../../products.tokens';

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
    createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
    updatedAt: overrides.updatedAt ?? new Date('2026-01-01T00:00:00Z'),
  };
}

describe('ProductsService', () => {
  let service: ProductsService;
  let productRepo: jest.Mocked<ProductRepositoryPort>;
  let variantRepo: jest.Mocked<ProductVariantRepositoryPort>;

  const mockProductRepo: jest.Mocked<ProductRepositoryPort> = {
    findById: jest.fn(),
    setPackingSteps: jest.fn(),
    getPackingSteps: jest.fn(),
    findIdsWithPackingSteps: jest.fn(),
    findExistingIds: jest.fn(),
    findByIds: jest.fn(),
    findMany: jest.fn(),
    findManyRows: jest.fn(),
    countMany: jest.fn(),
    upsert: jest.fn(),
    recordTaxRate: jest.fn(),
    findTaxRate: jest.fn(),
    countTaxRateStates: jest.fn(),
    countTaxRateStatesByConnection: jest.fn(),
  };

  const mockVariantRepo: jest.Mocked<ProductVariantRepositoryPort> = {
    findById: jest.fn(),
    setPackingSteps: jest.fn(),
    getPackingSteps: jest.fn(),
    findPackingStepsForVariants: jest.fn(),
    findByProductId: jest.fn(),
    findByProductIds: jest.fn(),
    countByProductIds: jest.fn(),
    countStaleByProductIds: jest.fn(),
    findBySku: jest.fn(),
    findBySkuIn: jest.fn(),
    findByIdIn: jest.fn(),
    findByEanOrGtinIn: jest.fn(),
    upsert: jest.fn(),
    upsertMany: jest.fn(),
    findMany: jest.fn(),
    findManyRows: jest.fn(),
    countMany: jest.fn(),
    markStaleExceptVariants: jest.fn(),
    clearPriceBasisPending: jest.fn(),
    recordTaxRate: jest.fn(),
    clearTaxRate: jest.fn(),
    findTaxRate: jest.fn(),
    recordPhysicalDimensions: jest.fn(),
    fillPhysicalDimensionsIfAbsent: jest.fn(),
    recordCost: jest.fn(),
    fillCostIfAbsent: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: PRODUCT_REPOSITORY_TOKEN, useValue: mockProductRepo },
        { provide: PRODUCT_VARIANT_REPOSITORY_TOKEN, useValue: mockVariantRepo },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
    productRepo = module.get(PRODUCT_REPOSITORY_TOKEN);
    variantRepo = module.get(PRODUCT_VARIANT_REPOSITORY_TOKEN);

    jest.clearAllMocks();
  });

  describe('getProduct', () => {
    it('should return product when found', async () => {
      const product = makeProduct();
      productRepo.findById.mockResolvedValue(product);

      const result = await service.getProduct('ol_product_1');

      expect(result).toBe(product);
      expect(productRepo.findById).toHaveBeenCalledWith('ol_product_1');
    });

    it('should return null when product not found', async () => {
      productRepo.findById.mockResolvedValue(null);

      const result = await service.getProduct('nonexistent');

      expect(result).toBeNull();
    });
  });

  describe('getProductsByIds', () => {
    it('returns [] without hitting the repository for an empty input', async () => {
      const result = await service.getProductsByIds([]);

      expect(result).toEqual([]);
      expect(productRepo.findByIds).not.toHaveBeenCalled();
    });

    it('forwards the id list to the repository and returns the result', async () => {
      const products = [makeProduct(), makeProduct({ id: 'ol_product_2', name: 'Second' })];
      productRepo.findByIds.mockResolvedValue(products);

      const result = await service.getProductsByIds(['ol_product_1', 'ol_product_2']);

      expect(result).toBe(products);
      expect(productRepo.findByIds).toHaveBeenCalledWith(['ol_product_1', 'ol_product_2']);
    });
  });

  describe('getVariantsBySkus', () => {
    it('returns [] without hitting the repository for an empty input', async () => {
      const result = await service.getVariantsBySkus([]);

      expect(result).toEqual([]);
      expect(variantRepo.findBySkuIn).not.toHaveBeenCalled();
    });

    it('forwards the sku list to the repository and returns the result', async () => {
      const variants = [makeVariant()];
      variantRepo.findBySkuIn.mockResolvedValue(variants);

      const result = await service.getVariantsBySkus(['SKU-A', 'SKU-B']);

      expect(result).toBe(variants);
      expect(variantRepo.findBySkuIn).toHaveBeenCalledWith(['SKU-A', 'SKU-B']);
    });
  });

  describe('getVariantsByBarcodes', () => {
    it('returns [] without hitting the repository for an empty values input', async () => {
      const result = await service.getVariantsByBarcodes('conn-1', [], 'ean');

      expect(result).toEqual([]);
      expect(variantRepo.findByEanOrGtinIn).not.toHaveBeenCalled();
    });

    it('forwards the (connectionId, values, field) triple to the repository', async () => {
      const variants = [makeVariant()];
      variantRepo.findByEanOrGtinIn.mockResolvedValue(variants);

      const result = await service.getVariantsByBarcodes('conn-1', ['5901234567890'], 'ean');

      expect(result).toBe(variants);
      expect(variantRepo.findByEanOrGtinIn).toHaveBeenCalledWith(
        'conn-1',
        ['5901234567890'],
        'ean'
      );
    });
  });

  describe('getVariantsByProductId', () => {
    it('forwards the product id to the repository and returns the result', async () => {
      const variants = [makeVariant()];
      variantRepo.findByProductId.mockResolvedValue(variants);

      const result = await service.getVariantsByProductId('ol_product_1');

      expect(result).toBe(variants);
      expect(variantRepo.findByProductId).toHaveBeenCalledWith('ol_product_1');
    });

    it('returns the repository result verbatim for an unknown product ([])', async () => {
      variantRepo.findByProductId.mockResolvedValue([]);

      const result = await service.getVariantsByProductId('ol_product_unknown');

      expect(result).toEqual([]);
    });
  });

  describe('getVariantsByProductIds', () => {
    it('forwards the id list to the repository and returns the result', async () => {
      const variants = [makeVariant(), makeVariant({ id: 'ol_variant_2', productId: 'ol_product_2' })];
      variantRepo.findByProductIds.mockResolvedValue(variants);

      const result = await service.getVariantsByProductIds(['ol_product_1', 'ol_product_2']);

      expect(result).toBe(variants);
      expect(variantRepo.findByProductIds).toHaveBeenCalledWith(['ol_product_1', 'ol_product_2']);
    });
  });

  describe('listProducts', () => {
    it('should return paginated products', async () => {
      const products = [makeProduct(), makeProduct({ id: 'ol_product_2', name: 'Second' })];
      productRepo.findMany.mockResolvedValue({ items: products, total: 2 });

      const result = await service.listProducts({}, { limit: 20, offset: 0 });

      expect(result.items).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(productRepo.findMany).toHaveBeenCalledWith({}, { limit: 20, offset: 0 }, undefined);
    });

    it('should pass search filter to repository', async () => {
      productRepo.findMany.mockResolvedValue({ items: [], total: 0 });

      await service.listProducts({ search: 'shirt' }, { limit: 10, offset: 5 });

      expect(productRepo.findMany).toHaveBeenCalledWith(
        { search: 'shirt' },
        { limit: 10, offset: 5 },
        undefined
      );
    });

    it('should pass stock/unlisted/source filters and sort through to the repository (#1720)', async () => {
      productRepo.findMany.mockResolvedValue({ items: [], total: 0 });

      await service.listProducts(
        {
          stock: 'low',
          unlistedOnConnectionIds: ['conn-1', 'conn-2'],
          sourceConnectionId: 'conn-src',
        },
        { limit: 20, offset: 0 },
        { field: 'stock', dir: 'asc' }
      );

      expect(productRepo.findMany).toHaveBeenCalledWith(
        {
          stock: 'low',
          unlistedOnConnectionIds: ['conn-1', 'conn-2'],
          sourceConnectionId: 'conn-src',
        },
        { limit: 20, offset: 0 },
        { field: 'stock', dir: 'asc' }
      );
    });
  });

  describe('getVariantCountsByProductIds (#1720)', () => {
    it('should return an empty Map on empty input without hitting the repository', async () => {
      const result = await service.getVariantCountsByProductIds([]);

      expect(result).toEqual(new Map());
      expect(variantRepo.countByProductIds).not.toHaveBeenCalled();
    });

    it('should delegate to the variant repository and return its Map verbatim', async () => {
      const counts = new Map([
        ['ol_product_1', 3],
        ['ol_product_2', 1],
      ]);
      variantRepo.countByProductIds.mockResolvedValue(counts);

      const result = await service.getVariantCountsByProductIds(['ol_product_1', 'ol_product_2']);

      expect(variantRepo.countByProductIds).toHaveBeenCalledWith(['ol_product_1', 'ol_product_2']);
      expect(result).toBe(counts);
    });
  });

  describe('getStaleVariantCountsByProductIds (#2447)', () => {
    it('should return an empty Map on empty input without hitting the repository', async () => {
      const result = await service.getStaleVariantCountsByProductIds([]);

      expect(result).toEqual(new Map());
      expect(variantRepo.countStaleByProductIds).not.toHaveBeenCalled();
    });

    it('should delegate to the variant repository and return its Map verbatim', async () => {
      const counts = new Map([['ol_product_1', 1]]);
      variantRepo.countStaleByProductIds.mockResolvedValue(counts);

      const result = await service.getStaleVariantCountsByProductIds(['ol_product_1']);

      expect(variantRepo.countStaleByProductIds).toHaveBeenCalledWith(['ol_product_1']);
      expect(result).toBe(counts);
    });
  });

  describe('listVariants', () => {
    it('should return paginated variants for a product', async () => {
      const variants = [makeVariant()];
      variantRepo.findMany.mockResolvedValue({ items: variants, total: 1 });

      const result = await service.listVariants(
        { productId: 'ol_product_1' },
        { limit: 20, offset: 0 }
      );

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(variantRepo.findMany).toHaveBeenCalledWith(
        { productId: 'ol_product_1' },
        { limit: 20, offset: 0 }
      );
    });

    it('should pass search filter to repository', async () => {
      variantRepo.findMany.mockResolvedValue({ items: [], total: 0 });

      await service.listVariants({ search: '1234567890123' }, { limit: 20, offset: 0 });

      expect(variantRepo.findMany).toHaveBeenCalledWith(
        { search: '1234567890123' },
        { limit: 20, offset: 0 }
      );
    });
  });

  describe('markVariantsStaleExcept', () => {
    it('delegates to the repository and returns the flagged variant ids (#1599)', async () => {
      variantRepo.markStaleExceptVariants.mockResolvedValue(['ol_variant_gone']);

      const marked = await service.markVariantsStaleExcept('ol_product_1', ['ol_variant_keep']);

      expect(variantRepo.markStaleExceptVariants).toHaveBeenCalledWith('ol_product_1', [
        'ol_variant_keep',
      ]);
      expect(marked).toEqual(['ol_variant_gone']);
    });
  });

  describe('fillVariantsPhysicalDimensionsIfAbsent', () => {
    it('delegates to the fill-when-NULL repository writer, never the unconditional one (#3650)', async () => {
      variantRepo.fillPhysicalDimensionsIfAbsent.mockResolvedValue(1);
      const fills = [
        { variantId: 'ol_variant_1', weightGrams: 500 },
        { variantId: 'ol_variant_2', lengthMm: 300 },
      ];

      const filled = await service.fillVariantsPhysicalDimensionsIfAbsent(fills);

      expect(variantRepo.fillPhysicalDimensionsIfAbsent).toHaveBeenCalledTimes(1);
      expect(variantRepo.fillPhysicalDimensionsIfAbsent).toHaveBeenCalledWith(fills);
      expect(variantRepo.recordPhysicalDimensions).not.toHaveBeenCalled();
      expect(filled).toBe(1);
    });
  });

  describe('recordVariantCost (#3588)', () => {
    it('should record a valid cost including 0.00', async () => {
      variantRepo.recordCost.mockResolvedValue(true);

      await service.recordVariantCost('v1', { netUnitCost: '0.00', currency: 'PLN' }, 'u1');

      expect(variantRepo.recordCost).toHaveBeenCalledWith(
        'v1',
        { netUnitCost: '0.00', currency: 'PLN' },
        'u1'
      );
    });

    it('should clear the cost when given null', async () => {
      variantRepo.recordCost.mockResolvedValue(true);

      await service.recordVariantCost('v1', null, 'u1');

      expect(variantRepo.recordCost).toHaveBeenCalledWith('v1', null, 'u1');
    });

    it('should throw ProductVariantNotFoundError when the variant does not exist', async () => {
      variantRepo.recordCost.mockResolvedValue(false);

      await expect(
        service.recordVariantCost('nope', { netUnitCost: '1.00', currency: 'PLN' }, 'u1')
      ).rejects.toBeInstanceOf(ProductVariantNotFoundError);
    });

    it.each([
      ['malformed amount', { netUnitCost: '-1', currency: 'PLN' }],
      ['too many decimals', { netUnitCost: '1.23456', currency: 'PLN' }],
      ['lower-case currency', { netUnitCost: '1.00', currency: 'pln' }],
      ['empty currency', { netUnitCost: '1.00', currency: '' }],
    ])('should reject a %s without touching the repository', async (_label, cost) => {
      await expect(service.recordVariantCost('v1', cost, 'u1')).rejects.toBeInstanceOf(
        InvalidVariantCostError
      );
      expect(variantRepo.recordCost).not.toHaveBeenCalled();
    });
  });

  describe('fillVariantCostsIfAbsent (#3588)', () => {
    it('should return the repository buckets', async () => {
      const buckets = { filled: ['a'], skippedAlreadySet: ['b'], notFound: ['c'] };
      variantRepo.fillCostIfAbsent.mockResolvedValue(buckets);

      const result = await service.fillVariantCostsIfAbsent(['a', 'b', 'c'], '5.00', 'EUR', 'u1');

      expect(variantRepo.fillCostIfAbsent).toHaveBeenCalledWith(
        ['a', 'b', 'c'],
        { netUnitCost: '5.00', currency: 'EUR' },
        'u1'
      );
      expect(result).toEqual(buckets);
    });

    it('should reject an invalid pair before any write', async () => {
      await expect(
        service.fillVariantCostsIfAbsent(['a'], 'abc', 'EUR', 'u1')
      ).rejects.toBeInstanceOf(InvalidVariantCostError);
      expect(variantRepo.fillCostIfAbsent).not.toHaveBeenCalled();
    });
  });
});
