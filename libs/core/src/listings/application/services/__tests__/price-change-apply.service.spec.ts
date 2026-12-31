/**
 * Price Change Apply Service tests (#3144, ADR-072, #3161 review)
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import { Connection } from '@openlinker/core/identifier-mapping';
import { PriceChangeApplyService } from '../price-change-apply.service';
import { PriceChangeEpisode } from '../../../domain/entities/price-change-episode.entity';
import { ListingCreationRecord } from '../../../domain/entities/listing-creation-record.entity';
import { AvailabilityUnknownError } from '../../../domain/exceptions/availability-unknown.error';
import { ProductPublishTargetNotFoundException } from '../../../domain/exceptions/product-publish-target-not-found.exception';
import type { PriceChangeApplyInput } from '../../../domain/types/price-change-apply.types';

function buildConnection(overrides: Partial<Connection> = {}): Connection {
  const base = {
    id: 'dest-1',
    platformType: 'allegro',
    name: 'Allegro',
    status: 'active' as const,
    config: {},
    credentialsRef: 'ref',
    createdAt: new Date(),
    updatedAt: new Date(),
    adapterKey: undefined,
    enabledCapabilities: ['OfferManager'],
    ...overrides,
  };
  return new Connection(
    base.id,
    base.platformType,
    base.name,
    base.status,
    base.config,
    base.credentialsRef,
    base.createdAt,
    base.updatedAt,
    base.adapterKey,
    base.enabledCapabilities
  );
}

function buildEpisode(overrides: Partial<Record<string, unknown>> = {}): PriceChangeEpisode {
  const base = {
    id: 'ep-1',
    productVariantId: 'ol_variant_1',
    destinationConnectionId: 'dest-1',
    sourceConnectionId: 'src-1',
    sourceCurrency: 'PLN',
    sourceOldAmount: 350,
    sourceNewAmount: 327,
    computedOldAmount: 427 as number | null,
    computedNewAmount: 399,
    manualPriceOverride: null,
    manualPriceOverrideSetAt: null,
    blockReason: null as string | null,
    detectedAt: new Date(),
    refreshedAt: null,
    resolvedAt: null,
    resolution: null,
    resolvedByUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    claimedAt: null as Date | null,
    ...overrides,
  };
  return new PriceChangeEpisode(
    base.id,
    base.productVariantId,
    base.destinationConnectionId,
    base.sourceConnectionId,
    base.sourceCurrency,
    base.sourceOldAmount,
    base.sourceNewAmount,
    base.computedOldAmount,
    base.computedNewAmount,
    base.manualPriceOverride,
    base.manualPriceOverrideSetAt,
    base.blockReason as never,
    base.detectedAt,
    base.refreshedAt,
    base.resolvedAt,
    base.resolution as never,
    base.resolvedByUserId,
    base.createdAt,
    base.updatedAt,
    base.claimedAt
  );
}

describe('PriceChangeApplyService', () => {
  let connections: { get: jest.Mock };
  let integrationsService: { resolveAdapterMetadata: jest.Mock; getCapabilityAdapter: jest.Mock };
  let offerMappings: { findForVariant: jest.Mock };
  let inventoryQuery: { getAvailabilityByVariantIds: jest.Mock };
  let productPublishExecution: { executePublish: jest.Mock };
  let episodes: { findById: jest.Mock; resolve: jest.Mock; releaseClaim: jest.Mock };
  let autoAppliedLog: { record: jest.Mock };
  let bulkProgress: { advanceBatchStatus: jest.Mock };
  let listingRecords: { findLatestByVariantAndConnection: jest.Mock };
  let identifierMapping: { getExternalIds: jest.Mock };
  let syncLock: { acquire: jest.Mock; release: jest.Mock };
  let syncCursors: { getCursor: jest.Mock; advanceCursorIfNewer: jest.Mock };
  let marketplaceAdapter: { updateOfferFields: jest.Mock };
  let productsService: { getVariant: jest.Mock; getVariantsByProductId: jest.Mock };
  let service: PriceChangeApplyService;

  const validInput: PriceChangeApplyInput = {
    productVariantId: 'ol_variant_1',
    destinationConnectionId: 'dest-1',
    sourceConnectionId: 'src-1',
    amount: 399,
    currency: 'PLN',
    automatic: true,
  };

  beforeEach(() => {
    connections = { get: jest.fn().mockResolvedValue(buildConnection()) };
    marketplaceAdapter = { updateOfferFields: jest.fn().mockResolvedValue(undefined) };
    integrationsService = {
      resolveAdapterMetadata: jest.fn().mockResolvedValue({
        adapterKey: 'allegro.publicapi.v1',
        platformType: 'allegro',
        supportedCapabilities: ['OfferManager'],
      }),
      getCapabilityAdapter: jest.fn().mockResolvedValue(marketplaceAdapter),
    };
    offerMappings = {
      findForVariant: jest.fn().mockResolvedValue({ items: [{ externalId: 'ext-1' }], total: 1 }),
    };
    inventoryQuery = { getAvailabilityByVariantIds: jest.fn().mockResolvedValue([]) };
    productPublishExecution = { executePublish: jest.fn() };
    episodes = {
      findById: jest.fn().mockResolvedValue(null),
      resolve: jest.fn().mockResolvedValue(true),
      releaseClaim: jest.fn().mockResolvedValue(undefined),
    };
    autoAppliedLog = { record: jest.fn().mockResolvedValue(undefined) };
    bulkProgress = { advanceBatchStatus: jest.fn().mockResolvedValue(null) };
    listingRecords = { findLatestByVariantAndConnection: jest.fn().mockResolvedValue(null) };
    // Default: no `ShopProduct` mapping resolvable. Irrelevant to the
    // marketplace-branch tests above, which never call
    // `resolveShopProductExternalId`; the 'shop publish' describe block
    // below overrides this with a resolvable mapping in its own `beforeEach`
    // (#3161 round-3 review — a missing mapping is now a terminal refusal,
    // not an unguarded fallback, so shop-publish tests must not hit it
    // unintentionally).
    identifierMapping = { getExternalIds: jest.fn().mockResolvedValue([]) };
    syncLock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
    };
    syncCursors = {
      getCursor: jest.fn().mockResolvedValue(null),
      advanceCursorIfNewer: jest.fn().mockResolvedValue(true),
    };
    productsService = {
      getVariant: jest.fn().mockResolvedValue({ id: 'ol_variant_1', productId: 'ol_product_1' }),
      getVariantsByProductId: jest.fn().mockResolvedValue([{ id: 'ol_variant_1' }]),
    };

    service = new PriceChangeApplyService(
      connections as never,
      integrationsService as never,
      offerMappings as never,
      inventoryQuery as never,
      productPublishExecution as never,
      episodes as never,
      autoAppliedLog as never,
      bulkProgress as never,
      listingRecords as never,
      identifierMapping as never,
      syncLock as never,
      syncCursors as never,
      productsService as never
    );
  });

  describe('capability branch selection (#3161 review, BLOCKING)', () => {
    it('publishes to a marketplace when OfferManager is supported and enabled', async () => {
      const result = await service.applyPriceChange(validInput);

      expect(result).toEqual({ outcome: 'ok' });
      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledWith(
        expect.objectContaining({
          externalOfferId: 'ext-1',
          fields: { price: { amount: '399.00', currency: 'PLN' } },
        })
      );
    });

    it('never decides the branch by catching an exception — a disabled OfferManager falls through to a business_failure rather than being silently read as "this is a shop"', async () => {
      // WooCommerce shape: OfferManager is in the manifest but the operator
      // has not enabled it, AND ProductPublisher is not enabled either.
      connections.get.mockResolvedValue(
        buildConnection({ enabledCapabilities: [] })
      );
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: ['OfferManager', 'ProductPublisher'],
      });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalled();
      expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
    });

    it('resolves to the shop branch only when ProductPublisher is actually enabled, not merely because OfferManager is absent', async () => {
      connections.get.mockResolvedValue(
        buildConnection({ enabledCapabilities: ['ProductPublisher'] })
      );
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: ['OfferManager', 'ProductPublisher'],
      });
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'ol_variant_1', totalAvailable: 12, locationCount: 1, positionCount: 1, availableToPromise: 9 },
      ]);
      // This case asks which branch the CAPABILITY set selects, so it has to
      // reach the shop publish itself — the terminal no-mapping refusal is a
      // different question with its own case in the 'shop publish' block. The
      // suite-wide default resolves no mapping, so seed one here rather than
      // widening that default, which would hide the refusal from the case that
      // exists to assert it.
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ext-shop-1', platformType: 'woocommerce', connectionId: 'dest-1', entityType: 'ShopProduct' },
      ]);
      productPublishExecution.executePublish.mockResolvedValue({
        outcome: 'ok',
        listingCreationRecord: new ListingCreationRecord(
          'rec-1',
          'ol_variant_1',
          'dest-1',
          'ext-shop-1',
          'published',
          null,
          new Date(),
          new Date()
        ),
      });

      const result = await service.applyPriceChange(validInput);

      expect(result).toEqual({ outcome: 'ok' });
      // Only the ProductPublisher adapter is resolved (to test it for the
      // price-only capability, #3505) — never the OfferManager one.
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalledWith(
        expect.anything(),
        'OfferManager'
      );
      expect(productPublishExecution.executePublish).toHaveBeenCalledWith(
        expect.objectContaining({ stock: 9, status: 'published', price: { amount: 399, currency: 'PLN' } })
      );
    });

    it('returns business_failure when OfferManager is enabled but the adapter does not implement OfferFieldUpdater, and ProductPublisher is not enabled', async () => {
      integrationsService.getCapabilityAdapter.mockResolvedValue({
        // no updateOfferFields — e.g. WooCommerceOfferManagerAdapter, which
        // implements only updateOfferQuantity.
      });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
    });

    it('falls through to ProductPublisher when OfferManager is not an OfferFieldUpdater but ProductPublisher IS enabled (#3524)', async () => {
      // WooCommerce shape: OfferManager (stock write-back only, no
      // OfferFieldUpdater) AND ProductPublisher both enabled on one
      // connection — the only documented exclusivity is with InventoryMaster.
      connections.get.mockResolvedValue(
        buildConnection({ enabledCapabilities: ['OfferManager', 'ProductPublisher'] })
      );
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: ['OfferManager', 'ProductPublisher'],
      });
      integrationsService.getCapabilityAdapter.mockResolvedValue({
        // no updateOfferFields — the stock-only WooCommerce OfferManager shape.
      });
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'ol_variant_1', totalAvailable: 12, locationCount: 1, positionCount: 1, availableToPromise: 9 },
      ]);
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ext-shop-1', platformType: 'woocommerce', connectionId: 'dest-1', entityType: 'ShopProduct' },
      ]);
      productPublishExecution.executePublish.mockResolvedValue({
        outcome: 'ok',
        listingCreationRecord: new ListingCreationRecord(
          'rec-1',
          'ol_variant_1',
          'dest-1',
          'ext-shop-1',
          'published',
          null,
          new Date(),
          new Date()
        ),
      });

      const result = await service.applyPriceChange(validInput);

      expect(result).toEqual({ outcome: 'ok' });
      expect(productPublishExecution.executePublish).toHaveBeenCalledWith(
        expect.objectContaining({ price: { amount: 399, currency: 'PLN' } })
      );
      expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
    });

    it('is unaffected when the OfferManager adapter IS an OfferFieldUpdater, even with ProductPublisher also enabled (Allegro/Erli shape)', async () => {
      connections.get.mockResolvedValue(
        buildConnection({ enabledCapabilities: ['OfferManager', 'ProductPublisher'] })
      );
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'allegro.publicapi.v1',
        platformType: 'allegro',
        supportedCapabilities: ['OfferManager', 'ProductPublisher'],
      });
      // marketplaceAdapter (the default getCapabilityAdapter resolution) DOES
      // implement updateOfferFields — the Allegro/Erli shape.

      const result = await service.applyPriceChange(validInput);

      expect(result).toEqual({ outcome: 'ok' });
      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalled();
      expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
    });

    it('returns business_failure when neither capability is enabled', async () => {
      connections.get.mockResolvedValue(buildConnection({ enabledCapabilities: [] }));

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
    });
  });

  describe('marketplace publish', () => {
    it('returns business_failure when no offer mapping exists for the variant', async () => {
      offerMappings.findForVariant.mockResolvedValue({ items: [], total: 0 });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
      expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
    });

    it('treats a seller-frozen price field as business_failure, not success (#3161 review, IMPORTANT)', async () => {
      marketplaceAdapter.updateOfferFields.mockResolvedValue({
        frozenFields: [{ field: 'price', currentValue: '350.00' }],
      });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
      expect(autoAppliedLog.record).not.toHaveBeenCalled();
      expect(episodes.resolve).not.toHaveBeenCalled();
    });

    it('throws (transient, retryable) on a marketplace API failure, preserving the error', async () => {
      const cause = new Error('rate limited');
      marketplaceAdapter.updateOfferFields.mockRejectedValue(cause);

      await expect(service.applyPriceChange(validInput)).rejects.toBe(cause);
    });

    it('does NOT fail the whole episode when only SOME mapped offers are seller-frozen (#3161 re-review, IMPORTANT — a partial write is not a total failure)', async () => {
      offerMappings.findForVariant.mockResolvedValue({
        items: [{ externalId: 'ext-1' }, { externalId: 'ext-2' }],
        total: 2,
      });
      marketplaceAdapter.updateOfferFields.mockImplementation(
        ({ externalOfferId }: { externalOfferId: string }) =>
          Promise.resolve(
            externalOfferId === 'ext-2'
              ? { frozenFields: [{ field: 'price', currentValue: '350.00' }] }
              : undefined
          )
      );

      const result = await service.applyPriceChange(validInput);

      expect(result).toEqual({ outcome: 'ok' });
      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledTimes(2);
      // The successful offer's price change is still recorded as applied —
      // the whole point of the fix — via the ordinary success path.
      expect(episodes.resolve).not.toHaveBeenCalled(); // no episodeId on this input
    });

    it('still returns business_failure when EVERY mapped offer is seller-frozen', async () => {
      offerMappings.findForVariant.mockResolvedValue({
        items: [{ externalId: 'ext-1' }, { externalId: 'ext-2' }],
        total: 2,
      });
      marketplaceAdapter.updateOfferFields.mockResolvedValue({
        frozenFields: [{ field: 'price', currentValue: '350.00' }],
      });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
    });

    it('rounds the price to the currency\'s own minor-unit exponent rather than hardcoding two decimals (#3161 re-review, IMPORTANT)', async () => {
      await service.applyPriceChange({ ...validInput, amount: 500, currency: 'JPY' });

      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledWith(
        expect.objectContaining({ fields: { price: { amount: '500', currency: 'JPY' } } })
      );
    });

    it('derives the adapter idempotency key from the episode id, never from wall-clock time (#3161 re-review, SUGGESTION)', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ id: 'ep-42' }));

      await service.applyPriceChange({ ...validInput, episodeId: 'ep-42' });

      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: expect.stringContaining('episode:ep-42'),
        })
      );
      const [[call]] = marketplaceAdapter.updateOfferFields.mock.calls as [
        { idempotencyKey: string },
      ][];
      expect(call.idempotencyKey).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no ISO timestamp
    });
  });

  describe('shop publish', () => {
    beforeEach(() => {
      connections.get.mockResolvedValue(buildConnection({ enabledCapabilities: ['ProductPublisher'] }));
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'woocommerce.restapi.v3',
        platformType: 'woocommerce',
        supportedCapabilities: ['ProductPublisher'],
      });
      // A price-change episode only ever exists for an already-mapped,
      // already-live shop listing (#3161 round-3 review) — resolve a
      // `ShopProduct` mapping by default so every shop-publish test below
      // exercises the ordinary, mapped path rather than the terminal
      // no-mapping refusal, which has its own dedicated test.
      identifierMapping.getExternalIds.mockResolvedValue([
        { externalId: 'ext-shop-1', platformType: 'woocommerce', connectionId: 'dest-1', entityType: 'ShopProduct' },
      ]);
    });

    // #3505 (G01-10) — a full publish re-sends stock and content, which on
    // WooCommerce overwrote the shop's stock, name and description on every
    // price change. An adapter that can write the price alone gets exactly that.
    describe('price-only shop write (ShopProductPriceUpdater)', () => {
      let shopAdapter: { publishProduct: jest.Mock; updateShopProductPrice: jest.Mock };

      beforeEach(() => {
        shopAdapter = {
          publishProduct: jest.fn(),
          updateShopProductPrice: jest.fn().mockResolvedValue(undefined),
        };
        integrationsService.getCapabilityAdapter.mockResolvedValue(shopAdapter);
      });

      it('should write only the price and never publish, read stock or take the stock lock when the adapter can', async () => {
        const result = await service.applyPriceChange({ ...validInput, episodeId: undefined });

        expect(result).toEqual({ outcome: 'ok' });
        expect(shopAdapter.updateShopProductPrice).toHaveBeenCalledWith({
          externalProductId: 'ext-shop-1',
          price: { amount: '399.00', currency: 'PLN' },
          idempotencyKey: expect.stringContaining('pricing:apply:ol_variant_1:dest-1:ext-shop-1'),
        });
        expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
        expect(inventoryQuery.getAvailabilityByVariantIds).not.toHaveBeenCalled();
        expect(syncLock.acquire).not.toHaveBeenCalled();
        expect(syncCursors.advanceCursorIfNewer).not.toHaveBeenCalled();
      });

      it('should address the variation under its parent when the variant belongs to a grouped publish', async () => {
        productsService.getVariantsByProductId.mockResolvedValue([
          { id: 'ol_variant_1' },
          { id: 'ol_variant_2' },
        ]);
        identifierMapping.getExternalIds.mockImplementation((_entityType: string, internalId: string) =>
          Promise.resolve([
            {
              externalId: internalId === 'ol_product_1' ? 'ext-parent-1' : 'ext-shop-1',
              platformType: 'woocommerce',
              connectionId: 'dest-1',
              entityType: 'ShopProduct',
            },
          ])
        );

        await service.applyPriceChange(validInput);

        expect(shopAdapter.updateShopProductPrice).toHaveBeenCalledWith(
          expect.objectContaining({
            externalProductId: 'ext-shop-1',
            externalParentProductId: 'ext-parent-1',
          })
        );
      });

      it('should resolve to business_failure without creating a product when the shop product is gone', async () => {
        shopAdapter.updateShopProductPrice.mockRejectedValue(
          new ProductPublishTargetNotFoundException('woocommerce.restapi.v3', 'ext-shop-1')
        );

        const result = await service.applyPriceChange(validInput);

        expect(result.outcome).toBe('business_failure');
        expect(shopAdapter.publishProduct).not.toHaveBeenCalled();
        expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
      });

      it('should propagate a transient failure for the runner to retry', async () => {
        const cause = new Error('socket hang up');
        shopAdapter.updateShopProductPrice.mockRejectedValue(cause);

        await expect(service.applyPriceChange(validInput)).rejects.toBe(cause);
      });

      it('should refuse when no ShopProduct mapping exists, before touching the adapter', async () => {
        identifierMapping.getExternalIds.mockResolvedValue([]);

        const result = await service.applyPriceChange(validInput);

        expect(result.outcome).toBe('business_failure');
        expect(shopAdapter.updateShopProductPrice).not.toHaveBeenCalled();
      });
    });

    it('throws AvailabilityUnknownError (transient) rather than defaulting stock to 0 when ATP is null (#3161 review, BLOCKING)', async () => {
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'ol_variant_1', totalAvailable: 5, locationCount: 1, positionCount: 1, availableToPromise: null },
      ]);

      await expect(service.applyPriceChange(validInput)).rejects.toBeInstanceOf(
        AvailabilityUnknownError
      );
      expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
    });

    it('throws AvailabilityUnknownError when the variant has no availability row at all', async () => {
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([]);

      await expect(service.applyPriceChange(validInput)).rejects.toBeInstanceOf(
        AvailabilityUnknownError
      );
    });

    it('reuses the previous publish snapshot for category/content/parameters/commerce rather than re-deriving them on a price-only change (#3161 review, BLOCKING)', async () => {
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'ol_variant_1', totalAvailable: 12, locationCount: 1, positionCount: 1, availableToPromise: 9 },
      ]);
      listingRecords.findLatestByVariantAndConnection.mockResolvedValue(
        new ListingCreationRecord(
          'rec-0',
          'ol_variant_1',
          'dest-1',
          'ext-shop-1',
          'published',
          null,
          new Date(),
          new Date(),
          null,
          null,
          {
            internalVariantId: 'ol_variant_1',
            status: 'published',
            stock: 12,
            destinationCategoryIds: ['cat-9'],
            content: { title: 'Existing title' },
          }
        )
      );
      productPublishExecution.executePublish.mockResolvedValue({
        outcome: 'ok',
        listingCreationRecord: new ListingCreationRecord(
          'rec-1',
          'ol_variant_1',
          'dest-1',
          'ext-shop-1',
          'published',
          null,
          new Date(),
          new Date()
        ),
      });

      await service.applyPriceChange(validInput);

      expect(productPublishExecution.executePublish).toHaveBeenCalledWith(
        expect.objectContaining({
          destinationCategoryIds: ['cat-9'],
          content: { title: 'Existing title' },
        })
      );
    });

    it('surfaces a business_failure result from executePublish as this service\'s own business_failure', async () => {
      inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
        { productVariantId: 'ol_variant_1', totalAvailable: 12, locationCount: 1, positionCount: 1, availableToPromise: 9 },
      ]);
      productPublishExecution.executePublish.mockResolvedValue({
        outcome: 'business_failure',
        listingCreationRecord: new ListingCreationRecord(
          'rec-1',
          'ol_variant_1',
          'dest-1',
          null,
          'failed',
          [{ code: 'REJECTED', message: 'shop rejected the price' }],
          new Date(),
          new Date()
        ),
      });

      const result = await service.applyPriceChange(validInput);

      expect(result.outcome).toBe('business_failure');
    });

    describe('ADR-067/#2617 stock write-order guard (#3161 re-review, IMPORTANT)', () => {
      beforeEach(() => {
        inventoryQuery.getAvailabilityByVariantIds.mockResolvedValue([
          {
            productVariantId: 'ol_variant_1',
            totalAvailable: 12,
            locationCount: 1, positionCount: 1,
            availableToPromise: 9,
            stockUpdatedAt: new Date('2026-01-01T00:00:00.000Z'),
          },
        ]);
        identifierMapping.getExternalIds.mockResolvedValue([
          { externalId: 'ext-shop-1', platformType: 'woocommerce', connectionId: 'dest-1', entityType: 'ShopProduct' },
        ]);
        productPublishExecution.executePublish.mockResolvedValue({
          outcome: 'ok',
          listingCreationRecord: new ListingCreationRecord(
            'rec-1',
            'ol_variant_1',
            'dest-1',
            'ext-shop-1',
            'published',
            null,
            new Date(),
            new Date()
          ),
        });
      });

      it('takes the same per-(connection, offer) lock InventorySyncService uses, keyed by the ShopProduct external id, and releases it after a successful write', async () => {
        await service.applyPriceChange(validInput);

        expect(syncLock.acquire).toHaveBeenCalledWith(
          expect.stringContaining('ext-shop-1'),
          expect.any(Number)
        );
        expect(syncLock.release).toHaveBeenCalledWith(
          expect.stringContaining('ext-shop-1'),
          'lock-token'
        );
      });

      it('advances the shared observation cursor after a successful write, so a slower/earlier InventorySyncService write-back correctly refuses to overwrite it with a stale quantity', async () => {
        await service.applyPriceChange(validInput);

        expect(syncCursors.advanceCursorIfNewer).toHaveBeenCalledWith(
          'dest-1',
          expect.stringContaining('ext-shop-1'),
          '2026-01-01T00:00:00.000Z'
        );
      });

      it('releases the lock even when the publish rejects, and never advances the cursor on a rejection', async () => {
        productPublishExecution.executePublish.mockResolvedValue({
          outcome: 'business_failure',
          listingCreationRecord: new ListingCreationRecord(
            'rec-1',
            'ol_variant_1',
            'dest-1',
            null,
            'failed',
            [{ code: 'REJECTED', message: 'shop rejected the price' }],
            new Date(),
            new Date()
          ),
        });

        const result = await service.applyPriceChange(validInput);

        expect(result.outcome).toBe('business_failure');
        expect(syncLock.release).toHaveBeenCalled();
        expect(syncCursors.advanceCursorIfNewer).not.toHaveBeenCalled();
      });

      it('throws a retryable ContendedWriteError rather than proceeding unguarded when a peer holds the lock', async () => {
        syncLock.acquire.mockResolvedValue(null);

        await expect(service.applyPriceChange(validInput)).rejects.toMatchObject({
          name: 'ContendedWriteError',
        });
        expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
      });

      it('refuses as a terminal business_failure, never publishing unguarded, when no prior ShopProduct mapping is resolvable (#3161 round-3 review, IMPORTANT)', async () => {
        // A missing mapping means `executePublish` would resolve
        // `isUpsert = externalProductId != null` as false and CREATE a new
        // product rather than update the existing one — the exact defect
        // this refusal exists to prevent.
        identifierMapping.getExternalIds.mockResolvedValue([]);

        const result = await service.applyPriceChange(validInput);

        expect(result.outcome).toBe('business_failure');
        expect(syncLock.acquire).not.toHaveBeenCalled();
        expect(productPublishExecution.executePublish).not.toHaveBeenCalled();
      });
    });
  });

  describe('episode resolution vs the auto-applied log (#3161 review, BLOCKING — every prior write recorded oldAmount === newAmount)', () => {
    it('resolves the episode AND writes the auto-applied log for an automatic apply, using the episode\'s real computedOldAmount', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ computedOldAmount: 427 }));

      await service.applyPriceChange({ ...validInput, episodeId: 'ep-1', automatic: true });

      expect(episodes.resolve).toHaveBeenCalledWith('ep-1', 'accepted', null, null, expect.any(Date));
      expect(autoAppliedLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ oldAmount: 427, newAmount: 399 })
      );
    });

    it('resolves the episode but does NOT write the auto-applied log for a non-automatic (review-queue) accept', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ computedOldAmount: 427 }));

      await service.applyPriceChange({
        ...validInput,
        episodeId: 'ep-1',
        automatic: false,
        resolvedByUserId: 'user-1',
      });

      expect(episodes.resolve).toHaveBeenCalledWith(
        'ep-1',
        'accepted',
        'user-1',
        null,
        expect.any(Date)
      );
      expect(autoAppliedLog.record).not.toHaveBeenCalled();
    });

    it('resolves as accepted-custom and pins the override amount when manualPriceOverride is set', async () => {
      episodes.findById.mockResolvedValue(buildEpisode());

      await service.applyPriceChange({
        ...validInput,
        episodeId: 'ep-1',
        automatic: false,
        amount: 420,
        manualPriceOverride: true,
      });

      expect(episodes.resolve).toHaveBeenCalledWith(
        'ep-1',
        'accepted-custom',
        null,
        420,
        expect.any(Date)
      );
    });

    it('logs oldAmount as null rather than fabricating it as newAmount when the episode has no baseline', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ computedOldAmount: null }));

      await service.applyPriceChange({ ...validInput, episodeId: 'ep-1', automatic: true });

      expect(autoAppliedLog.record).toHaveBeenCalledWith(
        expect.objectContaining({ oldAmount: null, newAmount: 399 })
      );
    });

    it('returns business_failure without publishing when the episode is not found', async () => {
      episodes.findById.mockResolvedValue(null);

      const result = await service.applyPriceChange({ ...validInput, episodeId: 'missing' });

      expect(result.outcome).toBe('business_failure');
      expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
    });

    it('returns business_failure without publishing when the episode carries a blockReason', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ blockReason: 'currency-mismatch' }));

      const result = await service.applyPriceChange({ ...validInput, episodeId: 'ep-1' });

      expect(result.outcome).toBe('business_failure');
      expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
    });

    it('releases the accept/edit/bulk-item claim on a terminal business failure (#3162 re-review, IMPORTANT)', async () => {
      episodes.findById.mockResolvedValue(buildEpisode({ blockReason: 'currency-mismatch' }));

      await service.applyPriceChange({ ...validInput, episodeId: 'ep-1' });

      // Without this, the episode would stay claimed forever — every future
      // accept/edit/bulk-item on it would refuse as 'in-flight', since
      // `resolve()` (the OTHER thing that would make the claim moot) is
      // never reached on a terminal business-failure path.
      expect(episodes.releaseClaim).toHaveBeenCalledWith('ep-1');
    });

    describe('a job whose claim was replaced (#3152)', () => {
      const claim = new Date('2026-12-01T10:00:00.000Z');
      const job = {
        ...validInput,
        automatic: false,
        episodeId: 'ep-1',
        batchId: 'batch-1',
        claimedAt: claim.toISOString(),
      };

      it('should publish when the episode still carries the claim of the job', async () => {
        episodes.findById.mockResolvedValue(buildEpisode({ claimedAt: claim }));
        expect((await service.applyPriceChange(job)).outcome).toBe('ok');
        expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledTimes(1);
      });

      it('should finish its own retry when an earlier attempt already resolved the episode', async () => {
        episodes.findById.mockResolvedValue(
          buildEpisode({ claimedAt: claim, resolvedAt: new Date(), resolution: 'accepted' })
        );
        episodes.resolve.mockResolvedValue(false);
        expect((await service.applyPriceChange(job)).outcome).toBe('ok');
      });

      it.each([
        ['another decision took the claim over', { claimedAt: new Date('2026-12-03T11:00:00.000Z') }],
        ['the claim was released', { claimedAt: null }],
        [
          'the operator kept the current price',
          { claimedAt: claim, resolvedAt: new Date(), resolution: 'ignored' },
        ],
      ])('should publish nothing and leave the claim alone when %s', async (_name, overrides) => {
        episodes.findById.mockResolvedValue(buildEpisode(overrides));
        expect((await service.applyPriceChange(job)).outcome).toBe('business_failure');
        expect(marketplaceAdapter.updateOfferFields).not.toHaveBeenCalled();
        expect(episodes.resolve).not.toHaveBeenCalled();
        expect(episodes.releaseClaim).not.toHaveBeenCalled();
        expect(bulkProgress.advanceBatchStatus).toHaveBeenCalledWith('batch-1', 'ep-1', 'failed');
      });
    });

    it('does not fail the apply when resolve() reports a lost race (already resolved concurrently)', async () => {
      episodes.findById.mockResolvedValue(buildEpisode());
      episodes.resolve.mockResolvedValue(false);

      const result = await service.applyPriceChange({ ...validInput, episodeId: 'ep-1' });

      expect(result.outcome).toBe('ok');
    });
  });

  describe('bulk progress advancement', () => {
    it('advances succeeded when a batchId is present', async () => {
      await service.applyPriceChange({ ...validInput, batchId: 'batch-1' });

      expect(bulkProgress.advanceBatchStatus).toHaveBeenCalledWith(
        'batch-1',
        expect.stringContaining('automatic:'),
        'succeeded'
      );
    });

    it('advances failed on every business_failure exit, not just the blockReason branch', async () => {
      offerMappings.findForVariant.mockResolvedValue({ items: [], total: 0 });

      await service.applyPriceChange({ ...validInput, batchId: 'batch-1' });

      expect(bulkProgress.advanceBatchStatus).toHaveBeenCalledWith(
        'batch-1',
        expect.any(String),
        'failed'
      );
    });

    it('uses the episodeId as the childId when present', async () => {
      episodes.findById.mockResolvedValue(buildEpisode());

      await service.applyPriceChange({
        ...validInput,
        episodeId: 'ep-1',
        batchId: 'batch-1',
      });

      expect(bulkProgress.advanceBatchStatus).toHaveBeenCalledWith('batch-1', 'ep-1', 'succeeded');
    });
  });

  describe('batched apply (#4764)', () => {
    let batchAdapter: { updateOfferFields: jest.Mock; updateOfferPricesBatch: jest.Mock };

    const inputFor = (variant: string, extra: Partial<PriceChangeApplyInput> = {}): PriceChangeApplyInput => ({
      ...validInput,
      productVariantId: variant,
      ...extra,
    });

    beforeEach(() => {
      integrationsService.resolveAdapterMetadata.mockResolvedValue({
        adapterKey: 'inpost.vonhalsky.v1',
        platformType: 'inpost-vonhalsky',
        supportedCapabilities: ['OfferManager', 'OfferPriceBatchUpdater'],
      });
      batchAdapter = {
        updateOfferFields: jest.fn().mockResolvedValue(undefined),
        updateOfferPricesBatch: jest.fn((cmd: { items: Array<{ externalOfferId: string }> }) =>
          Promise.resolve({
            succeeded: cmd.items.map((item) => item.externalOfferId),
            frozen: [],
            failed: [],
          })
        ),
      };
      integrationsService.getCapabilityAdapter.mockResolvedValue(batchAdapter);
      offerMappings.findForVariant.mockImplementation((_connection: string, variant: string) =>
        Promise.resolve({ items: [{ externalId: `offer-${variant}` }], total: 1 })
      );
    });

    it('should say whether the destination writes prices in batches, from metadata only', async () => {
      expect(await service.supportsBatchedApply('dest-1')).toBe(true);
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalled();

      connections.get.mockResolvedValue(buildConnection({ enabledCapabilities: [] }));
      expect(await service.supportsBatchedApply('dest-1')).toBe(false);
    });

    it('should send every price in one call and finish each change', async () => {
      episodes.findById.mockImplementation((id: string) => Promise.resolve(buildEpisode({ id })));

      const results = await service.applyPriceChanges([
        inputFor('v1', { episodeId: 'ep-1', amount: 12.5 }),
        inputFor('v2', { episodeId: 'ep-2', amount: 20 }),
      ]);

      expect(results).toEqual([{ outcome: 'ok' }, { outcome: 'ok' }]);
      expect(batchAdapter.updateOfferPricesBatch).toHaveBeenCalledTimes(1);
      expect(batchAdapter.updateOfferPricesBatch).toHaveBeenCalledWith({
        items: [
          {
            externalOfferId: 'offer-v1',
            price: { amount: '12.50', currency: 'PLN' },
            idempotencyKey: 'pricing:apply:v1:dest-1:offer-v1:episode:ep-1',
          },
          {
            externalOfferId: 'offer-v2',
            price: { amount: '20.00', currency: 'PLN' },
            idempotencyKey: 'pricing:apply:v2:dest-1:offer-v2:episode:ep-2',
          },
        ],
      });
      expect(batchAdapter.updateOfferFields).not.toHaveBeenCalled();
      expect(episodes.resolve).toHaveBeenCalledTimes(2);
      expect(autoAppliedLog.record).toHaveBeenCalledTimes(2);
    });

    it('should send a later price for the same offer in a later call', async () => {
      await service.applyPriceChanges([
        inputFor('v1', { amount: 10 }),
        inputFor('v2', { amount: 11 }),
        inputFor('v1', { amount: 12 }),
      ]);

      const calls = batchAdapter.updateOfferPricesBatch.mock.calls.map(
        ([cmd]: [{ items: Array<{ externalOfferId: string; price: { amount: string } }> }]) =>
          cmd.items.map((item) => `${item.externalOfferId}=${item.price.amount}`)
      );
      expect(calls).toEqual([['offer-v1=10.00', 'offer-v2=11.00'], ['offer-v1=12.00']]);
    });

    it('should report a failed offer as an error and a frozen one as a business failure', async () => {
      const cause = new Error('InPost did not answer');
      batchAdapter.updateOfferPricesBatch.mockResolvedValue({
        succeeded: ['offer-v1'],
        frozen: [{ externalOfferId: 'offer-v2', currentValue: '9.99' }],
        failed: [{ externalOfferId: 'offer-v3', errorCode: 'write_failed', cause }],
      });

      const results = await service.applyPriceChanges([inputFor('v1'), inputFor('v2'), inputFor('v3')]);

      expect(results[0]).toEqual({ outcome: 'ok' });
      expect(results[1]).toMatchObject({ outcome: 'business_failure' });
      expect(results[2]).toEqual({ outcome: 'error', error: cause });
      expect(autoAppliedLog.record).toHaveBeenCalledTimes(1);
    });

    it('should end a change without an offer mapping and still send the others', async () => {
      offerMappings.findForVariant.mockImplementation((_connection: string, variant: string) =>
        Promise.resolve(
          variant === 'v-none' ? { items: [], total: 0 } : { items: [{ externalId: `offer-${variant}` }], total: 1 }
        )
      );

      const results = await service.applyPriceChanges([inputFor('v-none'), inputFor('v1')]);

      expect(results[0]).toMatchObject({ outcome: 'business_failure' });
      expect(results[1]).toEqual({ outcome: 'ok' });
    });

    it('should give every change of the call an error when the call throws', async () => {
      const error = new Error('database gone');
      batchAdapter.updateOfferPricesBatch.mockRejectedValue(error);

      expect(await service.applyPriceChanges([inputFor('v1'), inputFor('v2')])).toEqual([
        { outcome: 'error', error },
        { outcome: 'error', error },
      ]);
    });

    it('should write one by one when the adapter has no batch write', async () => {
      integrationsService.getCapabilityAdapter.mockResolvedValue(marketplaceAdapter);

      const results = await service.applyPriceChanges([inputFor('v1'), inputFor('v2')]);

      expect(results).toEqual([{ outcome: 'ok' }, { outcome: 'ok' }]);
      expect(marketplaceAdapter.updateOfferFields).toHaveBeenCalledTimes(2);
    });
  });
});
