/**
 * Offer Builder Service Tests
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';

import { CONNECTION_PORT_TOKEN } from '@openlinker/core/identifier-mapping';
import type { ConnectionPort, Connection } from '@openlinker/core/identifier-mapping';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { OfferManagerPort } from '@openlinker/core/listings';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { AVAILABILITY_SERVICE_TOKEN } from '@openlinker/core/inventory';
import { BUNDLE_DEFINITION_SERVICE_TOKEN, PRODUCTS_SERVICE_TOKEN } from '@openlinker/core/products';
import type { IBundleDefinitionService, IProductsService, ProductVariant } from '@openlinker/core/products';

import { OfferBuilderService } from '../offer-builder.service';
import {
  ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
  CATEGORY_RESOLUTION_SERVICE_TOKEN,
  OFFER_MAPPING_REPOSITORY_TOKEN,
} from '../../../listings.tokens';
import type { ICategoryResolutionService } from '../../interfaces/category-resolution.service.interface';
import type { IAttributeProjectionService } from '../../interfaces/attribute-projection.service.interface';
import type { AttributeProjectionResult } from '../../types/attribute-projection.types';
import { OfferBuilderValidationException } from '../../../domain/exceptions/offer-builder-validation.exception';
import { MasterCatalogConnectionNotConfiguredException } from '../../../domain/exceptions/master-catalog-connection-not-configured.exception';
import { createFakeAvailabilityService } from './fake-availability-service';

describe('OfferBuilderService', () => {
  let service: OfferBuilderService;
  let productsService: jest.Mocked<
    Pick<IProductsService, 'getVariant' | 'getVariantsByProductId' | 'getEffectiveTaxRate' | 'getProduct' | 'getVariantsByIds' | 'getVariantsByProductIds'>
  >;
  let connectionPort: jest.Mocked<Pick<ConnectionPort, 'get'>>;
  let integrationsService: jest.Mocked<Pick<IIntegrationsService, 'getCapabilityAdapter'>>;
  let categoryResolution: jest.Mocked<Pick<ICategoryResolutionService, 'resolveCategory'>>;
  let attributeProjection: jest.Mocked<IAttributeProjectionService>;
  let bundleDefinitions: jest.Mocked<Pick<IBundleDefinitionService, 'get'>>;
  let offerMappings: {
    countByConnectionAndVariants: jest.Mock;
    findMappingPage: jest.Mock;
    findDeadFailedCreationOfferIds: jest.Mock;
  };
  let productMaster: { getProduct: jest.Mock; resolveCategoriesForBatchByEan: jest.Mock };

  const emptyProjection: AttributeProjectionResult = {
    parameters: [],
    unmappedSourceKeys: [],
    unresolvedRequired: [], restrictionIssues: [], origins: [],
  };

  const VARIANT_ID = 'ol_variant_123';
  const MARKETPLACE_CONN_ID = 'conn-allegro';
  const MASTER_CONN_ID = 'conn-prestashop';

  const defaultVariant = {
    id: VARIANT_ID,
    productId: 'ol_product_456',
    sku: 'SKU-1',
    ean: '5901234123457',
    gtin: undefined,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as unknown as ProductVariant;

  const defaultConnection: Partial<Connection> = {
    id: MARKETPLACE_CONN_ID,
    platformType: 'allegro',
    config: { masterCatalogConnectionId: MASTER_CONN_ID },
  };

  beforeEach(async () => {
    productsService = {
      getVariant: jest.fn().mockResolvedValue(defaultVariant),
      getVariantsByProductId: jest.fn().mockResolvedValue([defaultVariant]),
      getVariantsByIds: jest.fn().mockResolvedValue([]),
      getVariantsByProductIds: jest.fn().mockResolvedValue([]),
      // #2249 / ADR-077: no catalogue rate by default, so every command below
      // keeps its rate-less shape.
      getEffectiveTaxRate: jest
        .fn()
        .mockResolvedValue({ code: null, countryIso2: null, readAt: null }),
      // The stored projection is read only as the GPSR fallback; nothing
      // stored by default.
      getProduct: jest.fn().mockResolvedValue(null),
    };
    connectionPort = {
      get: jest.fn().mockResolvedValue(defaultConnection as Connection),
    };
    productMaster = {
      getProduct: jest.fn().mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'A test product description.',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg', 'https://example.com/img2.jpg'],
      }),
      // Present so the resolved destination reads as an `EanCategoryMatcher`
      // (owns taxonomy) — the builder then requires a resolved category, which
      // is the precondition these tests assert (#1096). A borrows destination
      // omits this and the category becomes optional.
      resolveCategoriesForBatchByEan: jest.fn(),
    };
    integrationsService = {
      getCapabilityAdapter: jest
        .fn()
        .mockResolvedValue(productMaster as unknown as OfferManagerPort),
    };
    categoryResolution = {
      resolveCategory: jest
        .fn()
        .mockResolvedValue({
          destinationCategoryId: 'allegro-cat-999',
          provenance: 'owns',
          method: 'auto_detect',
        }),
    };
    attributeProjection = {
      project: jest.fn().mockResolvedValue(emptyProjection),
    };

    bundleDefinitions = { get: jest.fn().mockResolvedValue(null) };
    offerMappings = {
      countByConnectionAndVariants: jest.fn().mockResolvedValue(new Map()),
      findMappingPage: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      findDeadFailedCreationOfferIds: jest.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OfferBuilderService,
        { provide: PRODUCTS_SERVICE_TOKEN, useValue: productsService },
        { provide: BUNDLE_DEFINITION_SERVICE_TOKEN, useValue: bundleDefinitions },
        { provide: OFFER_MAPPING_REPOSITORY_TOKEN, useValue: offerMappings },
        { provide: CONNECTION_PORT_TOKEN, useValue: connectionPort },
        { provide: INTEGRATIONS_SERVICE_TOKEN, useValue: integrationsService },
        { provide: CATEGORY_RESOLUTION_SERVICE_TOKEN, useValue: categoryResolution },
        { provide: ATTRIBUTE_PROJECTION_SERVICE_TOKEN, useValue: attributeProjection },
        {
          provide: AVAILABILITY_SERVICE_TOKEN,
          // #2323 - the seam owns the stock safety buffer now; the fake reads it
          // from this spec's own connectionPort mock so every buffer assertion
          // below still exercises the number an operator configured.
          useValue: createFakeAvailabilityService((id) => connectionPort.get(id)),
        },
      ],
    }).compile();

    service = module.get(OfferBuilderService);
  });

  describe('happy path', () => {
    it('resolves product, category, price and builds a neutral CreateOfferCommand', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 10,
        publishImmediately: true,
      });

      expect(productsService.getVariant).toHaveBeenCalledWith(VARIANT_ID);
      expect(connectionPort.get).toHaveBeenCalledWith(MARKETPLACE_CONN_ID);
      expect(integrationsService.getCapabilityAdapter).toHaveBeenCalledWith(
        MASTER_CONN_ID,
        'ProductMaster'
      );
      expect(categoryResolution.resolveCategory).toHaveBeenCalledWith({
        connectionId: MARKETPLACE_CONN_ID,
        barcode: '5901234123457',
        sourceConnectionId: MASTER_CONN_ID,
      });

      expect(result).toEqual({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        price: { amount: 49.99, currency: 'PLN' },
        stock: 10,
        publishImmediately: true,
        overrides: {
          title: 'Test Product',
          // ADR-046: the builder now shapes the description with the format the
          // destination declares. This mock adapter declares none, so the
          // defensive fallback (`CONSERVATIVE_DESCRIPTION_FORMAT`) applies and
          // its block-opener rule wraps the plain-text master description.
          description: '<p>A test product description.</p>',
          categoryId: 'allegro-cat-999',
          imageUrls: ['https://example.com/img1.jpg', 'https://example.com/img2.jpg'],
        },
        idempotencyKey: undefined,
        // #1500 — marketplace-required condition defaulted to 'new'.
        condition: 'new',
        // #431 — barcode threaded through for adapter-side smart-link.
        variantBarcode: '5901234123457',
        // #808 — no pre-resolved card on this input.
        productCardId: null,
      });
    });

    it('refuses to build an offer when the channel stock sending is off (#4775)', async () => {
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: { masterCatalogConnectionId: MASTER_CONN_ID, sendStock: false },
      } as Connection);

      const attempt = service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 10,
      });

      await expect(attempt).rejects.toBeInstanceOf(OfferBuilderValidationException);
      await expect(attempt).rejects.toMatchObject({
        issues: [expect.objectContaining({ code: 'STOCK_SENDING_OFF' })],
      });
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('subtracts the per-connection stock safety buffer, flooring at 0 (#1844)', async () => {
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: { masterCatalogConnectionId: MASTER_CONN_ID, stockSafetyBuffer: 4 },
      } as Connection);

      const buffered = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 10,
      });
      expect(buffered.stock).toBe(6);

      const floored = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 2,
      });
      expect(floored.stock).toBe(0);
    });

    it('resolves the master price unchanged when no pricing rule is configured (#1843)', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });
      expect(result.price).toEqual({ amount: 49.99, currency: 'PLN' });
    });

    it('applies the connection pricing rule to the master price (#1843)', async () => {
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: {
          masterCatalogConnectionId: MASTER_CONN_ID,
          pricingRule: { type: 'markup', percent: 20 },
        },
      } as Connection);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });
      // 49.99 * 1.2 = 59.988 -> rounds to 59.99
      expect(result.price).toEqual({ amount: 59.99, currency: 'PLN' });
    });

    it('does not apply the pricing rule when an explicit input.price is supplied (#1843)', async () => {
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: {
          masterCatalogConnectionId: MASTER_CONN_ID,
          pricingRule: { type: 'markup', percent: 50 },
        },
      } as Connection);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        price: { amount: 10, currency: 'PLN' },
      });
      expect(result.price).toEqual({ amount: 10, currency: 'PLN' });
    });

    it('lifts overrides.productCardId to the top-level command (#808)', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat', productCardId: 'allegro-card-42' },
      });

      expect(result.productCardId).toBe('allegro-card-42');
      // Stays a top-level hint (like variantBarcode), not duplicated in overrides.
      expect(result.overrides).not.toHaveProperty('productCardId');
    });

    it('sets productCardId null when no overrides.productCardId is provided (#808)', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(result.productCardId).toBeNull();
    });
  });

  describe('bundle product set (#3520)', () => {
    const input = {
      internalVariantId: VARIANT_ID,
      connectionId: MARKETPLACE_CONN_ID,
      stock: 10,
      publishImmediately: false,
    };

    it('omits productSet for an ordinary variant', async () => {
      const result = await service.buildCreateOfferCommand(input);
      expect(result.productSet).toBeUndefined();
    });

    it('fills productSet in component order with quantities when the variant is a bundle', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [
          { variantId: 'v-b', productId: 'p-b', quantity: 2 },
          { variantId: 'v-a', productId: 'p-a', quantity: 1, giftSlot: true },
        ],
      });
      const byId: Record<string, unknown> = {
        'v-a': { id: 'v-a', productId: 'p-a', ean: '111', gtin: null, images: ['https://x/a.jpg'] },
        'v-b': { id: 'v-b', productId: 'p-b', ean: null, gtin: '222', images: null },
      };
      productsService.getVariant.mockImplementation(
        (id: string) => Promise.resolve((byId[id] ?? defaultVariant) as ProductVariant)
      );
      productsService.getVariantsByIds.mockResolvedValue(
        Object.values(byId) as ProductVariant[]
      );
      productsService.getVariantsByProductIds.mockResolvedValue(
        Object.values(byId) as ProductVariant[]
      );
      productsService.getProduct.mockImplementation((id: string) =>
        Promise.resolve({ id, name: `Name ${id}`, images: [`https://x/${id}.jpg`] } as never)
      );

      const result = await service.buildCreateOfferCommand(input);

      expect(result.productSet).toEqual([
        {
          variantId: 'v-b',
          productId: 'p-b',
          quantity: 2,
          name: 'Name p-b',
          barcode: '222',
          imageUrls: ['https://x/p-b.jpg'],
          categoryId: 'allegro-cat-999',
        },
        {
          variantId: 'v-a',
          productId: 'p-a',
          quantity: 1,
          giftSlot: true,
          name: 'Name p-a',
          barcode: '111',
          imageUrls: ['https://x/a.jpg', 'https://x/p-a.jpg'],
          categoryId: 'allegro-cat-999',
        },
      ]);
    });

    it('gives a component with a live offer its offer id, and one without its own category and product parameters', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [
          { variantId: 'v-a', productId: 'p-a', quantity: 1 },
          { variantId: 'v-b', productId: 'p-b', quantity: 1 },
        ],
      });
      offerMappings.countByConnectionAndVariants.mockResolvedValue(new Map([['v-a', 1]]));
      offerMappings.findMappingPage.mockResolvedValue({
        items: [{ externalId: 'offer-dead' }, { externalId: 'offer-live' }],
        total: 2,
      });
      offerMappings.findDeadFailedCreationOfferIds.mockResolvedValue(['offer-dead']);
      attributeProjection.project.mockResolvedValue({
        ...emptyProjection,
        parameters: [
          { id: '248811', values: ['Acme'], section: 'product' },
          { id: '11323', values: ['new'], section: 'offer' },
        ],
      });
      productsService.getVariant.mockImplementation((id: string) =>
        Promise.resolve(
          (id === VARIANT_ID
            ? defaultVariant
            : { id, productId: `p-${id.slice(2)}`, ean: '5901234123457', gtin: null }) as ProductVariant
        )
      );
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v-a', productId: 'p-a', ean: '5901234123457', gtin: null },
        { id: 'v-b', productId: 'p-b', ean: '5901234123457', gtin: null },
      ] as unknown as ProductVariant[]);
      productsService.getProduct.mockImplementation((id: string) =>
        Promise.resolve({ id, name: `Name ${id}`, images: [] } as never)
      );

      const result = await service.buildCreateOfferCommand(input);
      const [a, b] = result.productSet ?? [];

      expect(a.existingOfferExternalId).toBe('offer-live');
      expect(a.categoryId).toBeUndefined();
      expect(b.existingOfferExternalId).toBeUndefined();
      expect(b.categoryId).toBe('allegro-cat-999');
      expect(b.parameters).toEqual([{ id: '248811', values: ['Acme'], section: 'product' }]);
    });

    it('lists a bundle that has no photos of its own with its components pictures', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [
          { variantId: 'v-a', productId: 'p-a', quantity: 1 },
          { variantId: 'v-b', productId: 'p-b', quantity: 1 },
        ],
      });
      const byId: Record<string, unknown> = {
        'v-a': { id: 'v-a', productId: 'p-a', ean: '111', gtin: null, images: null },
        'v-b': { id: 'v-b', productId: 'p-b', ean: null, gtin: '222', images: null },
      };
      productsService.getVariant.mockImplementation((id: string) =>
        Promise.resolve((byId[id] ?? defaultVariant) as ProductVariant)
      );
      productsService.getVariantsByIds.mockResolvedValue(Object.values(byId) as ProductVariant[]);
      productsService.getVariantsByProductIds.mockResolvedValue(Object.values(byId) as ProductVariant[]);
      productsService.getProduct.mockImplementation((id: string) =>
        Promise.resolve({ id, name: `Name ${id}`, images: id.startsWith('p-') ? [`https://x/${id}.jpg`] : [] } as never)
      );

      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'A test product description.',
        price: 49.99,
        currency: 'PLN',
        images: [],
      });
      const result = await service.buildCreateOfferCommand({ ...input, overrides: undefined });

      expect(result.overrides?.imageUrls).toEqual(['https://x/p-a.jpg', 'https://x/p-b.jpg']);
    });

    it('refuses a bundle whose component no longer exists', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [{ variantId: 'gone', productId: 'p-gone', quantity: 1 }],
      });
      productsService.getVariant.mockImplementation((id: string) =>
        Promise.resolve(id === VARIANT_ID ? defaultVariant : null)
      );
      await expect(service.buildCreateOfferCommand(input)).rejects.toBeInstanceOf(
        OfferBuilderValidationException
      );
    });

    it('resolves components concurrently and keeps definition order', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [
          { variantId: 'v-a', productId: 'p-a', quantity: 1 },
          { variantId: 'v-b', productId: 'p-b', quantity: 1 },
        ],
      });
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v-a', productId: 'p-a', ean: '1', gtin: null },
        { id: 'v-b', productId: 'p-b', ean: '2', gtin: null },
      ] as unknown as ProductVariant[]);
      productsService.getProduct.mockImplementation((id: string) =>
        Promise.resolve({ id, name: `Name ${id}`, images: [] } as never)
      );
      // The first component's category resolution only settles after the second
      // has STARTED, which a sequential loop could never satisfy.
      let releaseFirst: () => void = () => undefined;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      categoryResolution.resolveCategory.mockImplementation(async (req: { barcode?: string | null }) => {
        if (req.barcode === '1') {
          await firstGate;
        } else if (req.barcode === '2') {
          releaseFirst();
        }
        return { destinationCategoryId: 'cat', provenance: 'owns', method: 'auto_detect' };
      });

      const result = await service.buildCreateOfferCommand(input);

      expect(result.productSet?.map((c) => c.variantId)).toEqual(['v-a', 'v-b']);
      expect(productsService.getVariantsByIds).toHaveBeenCalledTimes(1);
    });

    it('finds a live offer beyond the first page of mappings', async () => {
      bundleDefinitions.get.mockResolvedValue({
        variantId: VARIANT_ID,
        version: 1,
        components: [{ variantId: 'v-a', productId: 'p-a', quantity: 1 }],
      });
      offerMappings.countByConnectionAndVariants.mockResolvedValue(new Map([['v-a', 1]]));
      const deadIds = Array.from({ length: 50 }, (_, i) => `dead-${i}`);
      offerMappings.findDeadFailedCreationOfferIds.mockResolvedValue(deadIds);
      offerMappings.findMappingPage.mockImplementation((_f: unknown, page: { offset: number }) =>
        Promise.resolve(
          page.offset === 0
            ? { items: deadIds.map((externalId) => ({ externalId })), total: 51 }
            : { items: [{ externalId: 'live-51' }], total: 51 }
        )
      );
      productsService.getVariantsByIds.mockResolvedValue([
        { id: 'v-a', productId: 'p-a', ean: '1', gtin: null },
      ] as unknown as ProductVariant[]);
      productsService.getProduct.mockImplementation((id: string) =>
        Promise.resolve({ id, name: `Name ${id}`, images: [] } as never)
      );

      const result = await service.buildCreateOfferCommand(input);

      expect(result.productSet?.[0].existingOfferExternalId).toBe('live-51');
      expect(offerMappings.findMappingPage).toHaveBeenCalledTimes(2);
    });
  });

  describe('category resolution', () => {
    it('skips CategoryResolutionService when overrides.categoryId is provided', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(categoryResolution.resolveCategory).not.toHaveBeenCalled();
      expect(result.overrides?.categoryId).toBe('explicit-cat');
    });

    it('prefers overrides.ean over the variant barcode at BOTH the self-link and category-resolution sites (#1741)', async () => {
      // Variant carries its own barcode, but the operator supplied a corrected
      // per-offer EAN - the builder must use the override at category resolution
      // (EanCategoryMatcher) AND on the top-level variantBarcode self-link.
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { ean: '4006381333931' },
      });

      expect(categoryResolution.resolveCategory).toHaveBeenCalledWith(
        expect.objectContaining({ barcode: '4006381333931' })
      );
      expect(result.variantBarcode).toBe('4006381333931');
    });

    it('resolves and self-links by the override EAN when the variant has no barcode (rescued sibling, #1741)', async () => {
      productsService.getVariant.mockResolvedValue({
        ...(defaultVariant as unknown as Record<string, unknown>),
        ean: undefined,
        gtin: undefined,
      } as unknown as ProductVariant);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { ean: '4006381333931' },
      });

      expect(categoryResolution.resolveCategory).toHaveBeenCalledWith(
        expect.objectContaining({ barcode: '4006381333931' })
      );
      expect(result.variantBarcode).toBe('4006381333931');
    });

    it('uses no barcode and no catalogue card when overrides.ean is explicitly empty, even though the variant has one (#4036)', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { ean: '', categoryId: 'explicit-cat', productCardId: 'card-1' },
      });

      expect(result.variantBarcode).toBeNull();
      expect(result.productCardId).toBeNull();
      expect(categoryResolution.resolveCategory).not.toHaveBeenCalled();
    });

    it('throws OfferBuilderValidationException when no barcode and no override', async () => {
      productsService.getVariant.mockResolvedValue({
        ...(defaultVariant as unknown as Record<string, unknown>),
        ean: undefined,
        gtin: undefined,
      } as unknown as ProductVariant);

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
      expect(categoryResolution.resolveCategory).not.toHaveBeenCalled();
    });

    it('throws OfferBuilderValidationException when resolution returns null', async () => {
      categoryResolution.resolveCategory.mockResolvedValue({
        destinationCategoryId: null,
        provenance: null,
        method: 'manual',
      });

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
    });

    it('does NOT require a category for a borrows destination and threads source-shop categories (#1096)', async () => {
      // Destination resolves as a borrows taxonomy: no EanCategoryMatcher /
      // CategoryBrowser → category optional, resolved server-side at submit.
      integrationsService.getCapabilityAdapter.mockImplementation((_connId: string, capability: string) =>
        Promise.resolve(
          capability === 'OfferManager'
            ? ({ updateOfferQuantity: jest.fn() } as unknown as OfferManagerPort)
            : (productMaster as unknown as OfferManagerPort)
        )
      );
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        categories: ['12', '34'],
      });
      categoryResolution.resolveCategory.mockResolvedValue({
        destinationCategoryId: null,
        provenance: 'borrows',
        method: 'manual',
      });

      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(command.overrides?.categoryId).toBeUndefined();
      expect(command.sourceCategories).toEqual([{ id: '12' }, { id: '34' }]);
    });

    it('threads the destination-declared borrowed taxonomy into resolution and projection (#1045)', async () => {
      // Destination is a TaxonomyBorrower (ERLI → 'allegro') with source categories
      // that resolve to a reused Allegro category, so projection runs too.
      integrationsService.getCapabilityAdapter.mockImplementation((_connId: string, capability: string) =>
        Promise.resolve(
          capability === 'OfferManager'
            ? ({
                updateOfferQuantity: jest.fn(),
                getBorrowedTaxonomy: () => 'allegro',
              } as unknown as OfferManagerPort)
            : (productMaster as unknown as OfferManagerPort)
        )
      );
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        categories: ['12'],
      });
      categoryResolution.resolveCategory.mockResolvedValue({
        destinationCategoryId: 'allegro-cat-258066',
        provenance: 'borrows',
        method: 'category_mapping',
      });

      await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(categoryResolution.resolveCategory).toHaveBeenCalledWith(
        expect.objectContaining({
          borrowedTaxonomy: 'allegro',
          sourceConnectionId: MASTER_CONN_ID,
        })
      );
      expect(attributeProjection.project).toHaveBeenCalledWith(
        expect.objectContaining({ borrowedTaxonomy: 'allegro' })
      );
    });
  });

  describe('source-shop features & category path (#1096 F2/F3)', () => {
    it('threads product features as sourceAttributes with slugged ids (F2)', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        features: [
          { name: 'Material', value: 'Ceramic' },
          { name: 'Country of Origin', value: 'PL' },
        ],
      });

      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(command.sourceAttributes).toEqual([
        { id: 'material', name: 'Material', value: 'Ceramic' },
        { id: 'country-of-origin', name: 'Country of Origin', value: 'PL' },
      ]);
    });

    it('drops features with empty name or value and omits sourceAttributes when none survive (F2)', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        features: [
          { name: '', value: 'x' },
          { name: 'Material', value: '' },
        ],
      });

      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(command.sourceAttributes).toBeUndefined();
    });

    it('omits sourceAttributes when the product carries no features (F2)', async () => {
      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(command.sourceAttributes).toBeUndefined();
    });

    it('prefers the full category breadcrumb over bare ids for sourceCategories (F3)', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        categories: ['34'],
        categoryBreadcrumb: [
          { id: '12', name: 'Home & Garden' },
          { id: '34', name: 'Mugs' },
        ],
      });

      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(command.sourceCategories).toEqual([
        { id: '12', name: 'Home & Garden' },
        { id: '34', name: 'Mugs' },
      ]);
    });

    it('falls back to bare category ids when no breadcrumb is present (F3)', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'd',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        categories: ['12', '34'],
      });

      const command = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { categoryId: 'explicit-cat' },
      });

      expect(command.sourceCategories).toEqual([{ id: '12' }, { id: '34' }]);
    });
  });

  describe('variant and connection lookup', () => {
    it('throws OfferBuilderValidationException when variant is missing', async () => {
      productsService.getVariant.mockResolvedValue(null);

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: 'missing',
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
      expect(connectionPort.get).not.toHaveBeenCalled();
    });

    it('throws MasterCatalogConnectionNotConfiguredException when config missing the key', async () => {
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: {},
      } as Connection);

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(MasterCatalogConnectionNotConfiguredException);
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalled();
    });
  });

  describe('price and currency resolution', () => {
    it('uses input.price when provided, ignoring master product price', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        price: { amount: 99.99, currency: 'EUR' },
      });

      expect(result.price).toEqual({ amount: 99.99, currency: 'EUR' });
    });

    it("uses the variant's own price over the product price when no input.price (#4039)", async () => {
      productsService.getVariant.mockResolvedValue({
        ...defaultVariant,
        price: 84.99,
      } as ProductVariant);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.price).toEqual({ amount: 84.99, currency: 'PLN' });
    });

    it("applies the pricing rule to the variant's own price (#4039)", async () => {
      productsService.getVariant.mockResolvedValue({
        ...defaultVariant,
        price: 100,
      } as ProductVariant);
      connectionPort.get.mockResolvedValue({
        ...defaultConnection,
        config: {
          masterCatalogConnectionId: MASTER_CONN_ID,
          pricingRule: { type: 'markup', percent: 10 },
        },
      } as Connection);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.price).toEqual({ amount: 110, currency: 'PLN' });
    });

    it('lets an explicit input.price win over the variant price (#4039)', async () => {
      productsService.getVariant.mockResolvedValue({
        ...defaultVariant,
        price: 84.99,
      } as ProductVariant);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        price: { amount: 10, currency: 'PLN' },
      });

      expect(result.price).toEqual({ amount: 10, currency: 'PLN' });
    });

    it('throws when no input.price and master product has no currency', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test',
        sku: 'SKU-1',
        price: 49.99,
        // no currency
      });

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
    });

    it('throws when no input.price and master product has no positive price', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test',
        sku: 'SKU-1',
        price: 0,
        currency: 'PLN',
      });

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
    });
  });

  describe('passthrough fields', () => {
    it('forwards overrides.platformParams untouched', async () => {
      const platformParams = {
        deliveryPolicyId: 'deliv-1',
        returnPolicyId: 'ret-1',
        warrantyId: 'war-1',
      };

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { platformParams },
      });

      expect(result.overrides?.platformParams).toBe(platformParams);
    });

    it('forwards idempotencyKey untouched', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        idempotencyKey: 'idem-abc',
      });

      expect(result.idempotencyKey).toBe('idem-abc');
    });

    it('defaults publishImmediately to false when not set', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.publishImmediately).toBe(false);
    });
  });

  describe('title/description/imageUrls overrides', () => {
    it('prefers overrides.title/description/imageUrls over master product values', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: {
          title: 'Custom Title',
          description: 'Custom desc',
          imageUrls: ['https://example.com/custom.jpg'],
        },
      });

      expect(result.overrides?.title).toBe('Custom Title');
      // The operator's override wins over the master value, and is then shaped
      // for the destination like any other description (ADR-046) - hence the
      // block wrapper from the fallback format.
      expect(result.overrides?.description).toBe('<p>Custom desc</p>');
      expect(result.overrides?.imageUrls).toEqual(['https://example.com/custom.jpg']);
    });

    it('should use the master name when overrides.title is blank', async () => {
      // The bulk editor sends `title: ''` for a variant whose title field was
      // cleared; publishing that would create an offer with no title.
      for (const blank of ['', '   ']) {
        const result = await service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
          overrides: { title: blank },
        });

        expect(result.overrides?.title).toBe('Test Product');
      }
    });

    it('shapes the description with the format the destination DECLARES, not the fallback', async () => {
      // The point of ADR-046: the destination's own declaration drives the
      // shaping. This format allows `h3`, which the conservative fallback does
      // not, so a passing assertion proves the declared value was used and not
      // the default.
      integrationsService.getCapabilityAdapter.mockImplementation(
        (_connId: string, capability: string) =>
          Promise.resolve(
            capability === 'OfferManager'
              ? ({
                  updateOfferQuantity: jest.fn(),
                  getDescriptionFormat: () => ({
                    shape: 'html',
                    allowedTags: ['h3', 'p', 'b'],
                    allowedAttributes: {},
                    contentModel: null,
                    rewrites: [{ from: 'strong', action: 'rename', to: 'b' }],
                    requiresBlockOpener: false,
                    maxBytes: null,
                  }),
                } as unknown as OfferManagerPort)
              : (productMaster as unknown as OfferManagerPort)
          )
      );

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { description: '<h3>Kept</h3><p><strong>bold</strong></p>' },
      });

      expect(result.overrides?.description).toBe('<h3>Kept</h3><p><b>bold</b></p>');
    });

    it('strips description and imageUrls from command when product has null values and no overrides', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: null,
        price: 49.99,
        currency: 'PLN',
        images: null,
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.overrides).not.toBeUndefined();
      expect(result.overrides).not.toHaveProperty('description');
      expect(result.overrides).not.toHaveProperty('imageUrls');
      // Title + categoryId still populated, so overrides object still exists.
      expect(result.overrides?.title).toBe('Test Product');
      expect(result.overrides?.categoryId).toBe('allegro-cat-999');
    });

    it('treats null overrides.description/imageUrls as "no override" and falls back to product values', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: {
          description: null,
          imageUrls: null,
        },
      });

      expect(result.overrides?.description).toBe('<p>A test product description.</p>');
      expect(result.overrides?.imageUrls).toEqual([
        'https://example.com/img1.jpg',
        'https://example.com/img2.jpg',
      ]);
    });
  });

  describe('attribute projection (#1039)', () => {
    it('forwards the master product categories as sourceCategoryIds to resolution', async () => {
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'Test Product',
        sku: 'SKU-1',
        description: 'desc',
        price: 49.99,
        currency: 'PLN',
        images: ['https://example.com/img1.jpg'],
        categories: ['ps-cat-15', 'ps-cat-22'],
      });

      await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(categoryResolution.resolveCategory).toHaveBeenCalledWith({
        connectionId: MARKETPLACE_CONN_ID,
        barcode: '5901234123457',
        sourceCategoryIds: ['ps-cat-15', 'ps-cat-22'],
        sourceConnectionId: MASTER_CONN_ID,
      });
    });

    it('projects against the resolved category and puts the parameters on the command', async () => {
      productsService.getVariant.mockResolvedValue({
        ...(defaultVariant as unknown as Record<string, unknown>),
        attributes: { Color: 'Red' },
      } as unknown as ProductVariant);
      attributeProjection.project.mockResolvedValue({
        parameters: [{ id: '224017', valuesIds: ['11954'], section: 'product' }],
        unmappedSourceKeys: [],
        unresolvedRequired: [], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(attributeProjection.project).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceConnectionId: MASTER_CONN_ID,
          destinationConnectionId: MARKETPLACE_CONN_ID,
          destinationCategoryId: 'allegro-cat-999',
          attributes: { Color: 'Red' },
          metadata: expect.objectContaining({ productName: 'Test Product' }),
        })
      );
      expect(result.parameters).toEqual([
        { id: '224017', valuesIds: ['11954'], section: 'product' },
      ]);
    });

    it('omits the parameters field when projection yields none', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result).not.toHaveProperty('parameters');
    });

    it('business_failures when an OFFER-section required param is unresolved', async () => {
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [{ id: 'cond-1', name: 'Stan', section: 'offer' }], restrictionIssues: [], origins: [],
      });

      const error = await service
        .buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OfferBuilderValidationException);
      expect((error as OfferBuilderValidationException).issues).toEqual([
        expect.objectContaining({ field: 'parameters.Stan', code: 'PARAMETER_REQUIRED' }),
      ]);
    });

    // #1934/F1 - "Stan" is required + offer-section in effectively every Allegro
    // category, and the adapter synthesises it from `command.condition` (which
    // this builder always sets). The gate ran first and rejected the offer for
    // "missing" a parameter the pipeline guarantees, so an operator who never
    // hand-mapped a parameter the wizard never showed them lost the whole batch.
    it('does NOT gate an offer-section param the destination adapter supplies itself', async () => {
      integrationsService.getCapabilityAdapter.mockResolvedValue({
        ...(productMaster as unknown as OfferManagerPort),
        getAdapterSuppliedParameterIds: () => ['cond-1'],
      } as unknown as OfferManagerPort);
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [{ id: 'cond-1', name: 'Stan', section: 'offer' }], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.internalVariantId).toBe(VARIANT_ID);
    });

    it('still gates an offer-section param the adapter does NOT supply', async () => {
      integrationsService.getCapabilityAdapter.mockResolvedValue({
        ...(productMaster as unknown as OfferManagerPort),
        getAdapterSuppliedParameterIds: () => ['cond-1'],
      } as unknown as OfferManagerPort);
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [
          { id: 'cond-1', name: 'Stan', section: 'offer' },
          { id: 'qty-1', name: 'Liczba sztuk w ofercie', section: 'offer' },
        ],
        restrictionIssues: [], origins: [],
      });

      const error = await service
        .buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(OfferBuilderValidationException);
      expect((error as OfferBuilderValidationException).issues).toEqual([
        expect.objectContaining({
          field: 'parameters.Liczba sztuk w ofercie',
          code: 'PARAMETER_REQUIRED',
        }),
      ]);
    });

    it('does NOT gate PRODUCT-section required params (deferred to adapter / card inheritance)', async () => {
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [{ id: 'brand-1', name: 'Marka', section: 'product' }], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.internalVariantId).toBe(VARIANT_ID);
    });

    it('merges operator overrides.parameters with projected (operator wins by id) (#1071)', async () => {
      attributeProjection.project.mockResolvedValue({
        parameters: [
          { id: 'cond-1', valuesIds: ['proj'], section: 'offer' },
          { id: 'brand-1', valuesIds: ['canon'], section: 'product' },
        ],
        unmappedSourceKeys: [],
        unresolvedRequired: [], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: {
          parameters: [{ id: 'cond-1', values: ['Operator'], section: 'offer' }],
        },
      });

      expect(result.parameters).toEqual([
        // operator wins for cond-1; projected brand-1 retained.
        { id: 'cond-1', values: ['Operator'], section: 'offer' },
        { id: 'brand-1', valuesIds: ['canon'], section: 'product' },
      ]);
      // S1 — operator params are consumed into command.parameters, not leaked
      // onto command.overrides (the adapter reads only cmd.parameters).
      expect(result.overrides).not.toHaveProperty('parameters');
    });

    it('satisfies Gate 2 from an operator overrides.parameters offer-section param (#1071)', async () => {
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [{ id: 'cond-1', name: 'Stan', section: 'offer' }], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: { parameters: [{ id: 'cond-1', values: ['Nowy'], section: 'offer' }] },
      });

      expect(result.internalVariantId).toBe(VARIANT_ID);
    });

    it('hoists legacy platformParams params for pre-#1071 snapshots (fallback, I3)', async () => {
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: [],
        unresolvedRequired: [{ id: 'cond-1', name: 'Stan', section: 'offer' }], restrictionIssues: [], origins: [],
      });

      // No overrides.parameters → fallback reads platformParams.{parameters,productParameters}.
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        overrides: {
          platformParams: {
            parameters: [{ id: 'cond-1', values: ['Nowy'] }],
            productParameters: [{ id: 'brand-1', valuesIds: ['canon'] }],
          },
        },
      });

      // Gate 2 satisfied (cond-1 hoisted) AND both hoisted into command.parameters.
      expect(result.parameters).toEqual([
        { id: 'cond-1', values: ['Nowy'], section: 'offer' },
        { id: 'brand-1', valuesIds: ['canon'], section: 'product' },
      ]);
    });

    it('builds and warns (no throw) when there are unmapped source keys', async () => {
      const warnSpy = jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      attributeProjection.project.mockResolvedValue({
        parameters: [],
        unmappedSourceKeys: ['Material', 'Pattern'],
        unresolvedRequired: [], restrictionIssues: [], origins: [],
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.internalVariantId).toBe(VARIANT_ID);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Material, Pattern'));
    });

    it('propagates a projection infra error (not swallowed → job retries)', async () => {
      attributeProjection.project.mockRejectedValue(new Error('Allegro category-params fetch failed'));

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toThrow('Allegro category-params fetch failed');
    });

    it('does not project when the category is unresolved (Gate 1 throws first)', async () => {
      categoryResolution.resolveCategory.mockResolvedValue({
        destinationCategoryId: null,
        provenance: null,
        method: 'manual',
      });

      await expect(
        service.buildCreateOfferCommand({
          internalVariantId: VARIANT_ID,
          connectionId: MARKETPLACE_CONN_ID,
          stock: 1,
        })
      ).rejects.toBeInstanceOf(OfferBuilderValidationException);
      expect(attributeProjection.project).not.toHaveBeenCalled();
    });
  });

  describe('variant grouping (#1065)', () => {
    const siblingVariant = {
      id: 'ol_variant_sibling',
      productId: 'ol_product_456',
    } as unknown as ProductVariant;

    function multiVariant(attributes: Record<string, string> | null): void {
      productsService.getVariant.mockResolvedValue({
        ...(defaultVariant as unknown as Record<string, unknown>),
        attributes,
      } as unknown as ProductVariant);
      productsService.getVariantsByProductId.mockResolvedValue([
        defaultVariant,
        siblingVariant,
      ]);
    }

    it('should populate variantGroup when the product has more than one variant', async () => {
      multiVariant({ Color: 'Red', Size: 'M' });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.variantGroup).toEqual({
        groupId: 'ol_product_456',
        attributes: [
          { name: 'Color', value: 'Red' },
          { name: 'Size', value: 'M' },
        ],
      });
    });

    it('should leave variantGroup absent when the product has a single variant', async () => {
      // beforeEach default already returns one sibling.
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.variantGroup).toBeUndefined();
    });

    it('should leave variantGroup absent when the only sibling was deleted at the master', async () => {
      productsService.getVariantsByProductId.mockResolvedValue([
        defaultVariant,
        { ...siblingVariant, isStale: true } as ProductVariant,
      ]);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.variantGroup).toBeUndefined();
    });

    it('should populate the group ref with empty attributes when variant attributes are null', async () => {
      multiVariant(null);

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.variantGroup).toEqual({ groupId: 'ol_product_456', attributes: [] });
    });

    it('should drop empty attribute names/values and sort the survivors by name', async () => {
      multiVariant({ Size: 'M', Color: 'Red', '': 'x', Empty: '' });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.variantGroup?.attributes).toEqual([
        { name: 'Color', value: 'Red' },
        { name: 'Size', value: 'M' },
      ]);
    });

    it('should give sibling variants the same groupId when built independently', async () => {
      productsService.getVariantsByProductId.mockResolvedValue([defaultVariant, siblingVariant]);
      productsService.getVariant
        .mockResolvedValueOnce(defaultVariant)
        .mockResolvedValueOnce({
          ...(siblingVariant as unknown as Record<string, unknown>),
          ean: '5901234123457',
        } as unknown as ProductVariant);

      const first = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });
      const second = await service.buildCreateOfferCommand({
        internalVariantId: 'ol_variant_sibling',
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(first.variantGroup?.groupId).toBe('ol_product_456');
      expect(second.variantGroup?.groupId).toBe('ol_product_456');
    });
  });

  describe('catalogue tax rate (#2249, ADR-077)', () => {
    it('should stamp taxRate and taxRateCountry from the shared catalogue resolver when a rate exists', async () => {
      productsService.getEffectiveTaxRate.mockResolvedValue({
        code: '23',
        countryIso2: 'PL',
        readAt: new Date('2026-10-01T00:00:00Z'),
      });

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(productsService.getEffectiveTaxRate).toHaveBeenCalledWith('ol_product_456', VARIANT_ID);
      expect(result.taxRate).toBe('23');
      expect(result.taxRateCountry).toBe('PL');
    });

    it('should leave the rate absent when the catalogue holds none', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result).not.toHaveProperty('taxRate');
      expect(result).not.toHaveProperty('taxRateCountry');
    });

    it('should build the command without a rate and warn when the rate read throws', async () => {
      productsService.getEffectiveTaxRate.mockRejectedValue(new Error('rate read failed'));
      const warnSpy = jest.spyOn(
        (service as unknown as { logger: { warn: (message: string) => void } }).logger,
        'warn'
      );

      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result).not.toHaveProperty('taxRate');
      expect(result.price).toEqual({ amount: 49.99, currency: 'PLN' });
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Could not read the catalogue tax rate')
      );
    });
  });

  describe('gpsr', () => {
    const input = { internalVariantId: VARIANT_ID, connectionId: MARKETPLACE_CONN_ID, stock: 1 };
    const gpsr = {
      producer: { name: 'Acme Sp. z o.o.' },
      safetyInformation: { text: 'Keep away from children.' },
    };

    it('should thread the live master gpsr onto the command when the master reports it', async () => {
      const live = await productMaster.getProduct();
      productMaster.getProduct.mockResolvedValue({ ...live, gpsr });

      const result = await service.buildCreateOfferCommand(input);

      expect(result.gpsr).toEqual(gpsr);
      expect(productsService.getProduct).not.toHaveBeenCalled();
    });

    it('should leave gpsr absent without a fallback read when the master reports none', async () => {
      const live = await productMaster.getProduct();
      productMaster.getProduct.mockResolvedValue({ ...live, gpsr: null });

      const result = await service.buildCreateOfferCommand(input);

      expect(result).not.toHaveProperty('gpsr');
      expect(productsService.getProduct).not.toHaveBeenCalled();
    });

    it('should fall back to the stored gpsr when the live master did not report it', async () => {
      productsService.getProduct.mockResolvedValue({ gpsr } as never);

      const result = await service.buildCreateOfferCommand(input);

      expect(productsService.getProduct).toHaveBeenCalledWith('ol_product_456');
      expect(result.gpsr).toEqual(gpsr);
    });

    it('should build the command without gpsr when the fallback read throws', async () => {
      productsService.getProduct.mockRejectedValue(new Error('db down'));

      const result = await service.buildCreateOfferCommand(input);

      expect(result).not.toHaveProperty('gpsr');
      expect(result.price).toEqual({ amount: 49.99, currency: 'PLN' });
    });
  });

  describe('condition default (#1500)', () => {
    it('defaults condition to "new" when the operator supplies none', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
      });

      expect(result.condition).toBe('new');
    });

    it('uses an explicit operator-supplied condition over the default', async () => {
      const result = await service.buildCreateOfferCommand({
        internalVariantId: VARIANT_ID,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        condition: 'used',
      });

      expect(result.condition).toBe('used');
    });
  });
  describe('per-variant default images', () => {
    const gfx = (id: number): string => `https://sklep729770.shoparena.pl/userdata/public/gfx/${id}.jpg`;
    const variant = (id: string, images: string[] | null, isStale = false): ProductVariant =>
      ({ ...defaultVariant, id, images, isStale }) as ProductVariant;
    /** Product 161: stale base stock, red + yellow share 314, green 315, navy none. */
    const P161 = {
      base: variant('ol_variant_264', null, true),
      red: variant('ol_variant_265', [gfx(314)]),
      green: variant('ol_variant_266', [gfx(315)]),
      navy: variant('ol_variant_267', null),
      yellow: variant('ol_variant_268', [gfx(314)]),
    };

    async function imagesFor(
      target: ProductVariant,
      siblings: ProductVariant[],
      gallery: string[],
      overrideImages?: string[]
    ): Promise<string[] | null | undefined> {
      productsService.getVariant.mockResolvedValue(target);
      productsService.getVariantsByProductId.mockResolvedValue(siblings);
      productMaster.getProduct.mockResolvedValue({
        id: 'ol_product_456',
        name: 'OLE2E Kieliszek wariantowy',
        sku: 'OLE2E-P1',
        description: null,
        price: 49.99,
        currency: 'PLN',
        images: gallery,
      });
      const result = await service.buildCreateOfferCommand({
        internalVariantId: target.id,
        connectionId: MARKETPLACE_CONN_ID,
        stock: 1,
        ...(overrideImages ? { overrides: { imageUrls: overrideImages } } : {}),
      });
      return result.overrides?.imageUrls;
    }

    const all161 = Object.values(P161);
    const gallery161 = [gfx(312), gfx(313), gfx(314), gfx(315)];

    it.each([
      ['red', P161.red, [gfx(314), gfx(312), gfx(313)]],
      ['yellow (shares 314 with red)', P161.yellow, [gfx(314), gfx(312), gfx(313)]],
      ['green', P161.green, [gfx(315), gfx(312), gfx(313)]],
      ['navy (no own image)', P161.navy, [gfx(312), gfx(313)]],
    ])('lists %s with its own picture first and no sibling picture', async (_l, target, expected) => {
      await expect(imagesFor(target, all161, gallery161)).resolves.toEqual(expected);
    });

    it('lists a simple product with the whole gallery (product 163)', async () => {
      const only = variant('ol_variant_271', null);
      await expect(imagesFor(only, [only], [gfx(318), gfx(319)])).resolves.toEqual([
        gfx(318),
        gfx(319),
      ]);
    });

    it('lists the single variant of product 162 with its own picture first', async () => {
      const v270 = variant('ol_variant_270', [gfx(317)]);
      await expect(
        imagesFor(v270, [variant('ol_variant_269', null, true), v270], [gfx(316), gfx(317)])
      ).resolves.toEqual([gfx(317), gfx(316)]);
    });

    it('lets an operator image override win unchanged', async () => {
      await expect(
        imagesFor(P161.red, all161, gallery161, ['https://example.com/mine.jpg'])
      ).resolves.toEqual(['https://example.com/mine.jpg']);
    });
  });
});
