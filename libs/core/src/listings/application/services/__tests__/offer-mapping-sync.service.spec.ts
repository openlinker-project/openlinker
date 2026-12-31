/**
 * Offer Mapping Sync Service Tests
 *
 * @module libs/core/src/listings/application/services/__tests__
 */
import { OfferMappingSyncService } from '../offer-mapping-sync.service';
import { OfferLinkingService } from '../offer-linking.service';
import type { OfferManagerPort, OfferLister, OfferEventReader } from '@openlinker/core/listings';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import { IdentifierMappingConflictException } from '@openlinker/core/identifier-mapping';
import type { IProductsService } from '@openlinker/core/products';
import type { ProductVariant } from '@openlinker/core/products';
import type { ISyncCursorsService, ISyncJobsService } from '@openlinker/core/sync';
import { UnlinkedOffer } from '../../../domain/entities/unlinked-offer.entity';
import type { UnlinkedOfferRepositoryPort } from '../../../domain/ports/unlinked-offer-repository.port';
import type { UnlinkedOfferProps } from '../../../domain/types/unlinked-offer.types';

function makeVariant(overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: overrides.id ?? 'variant-1',
    productId: overrides.productId ?? 'product-1',
    sku: overrides.sku ?? 'SKU-1',
    attributes: overrides.attributes ?? null,
    ean: overrides.ean ?? null,
    gtin: overrides.gtin ?? null,
    createdAt: overrides.createdAt ?? new Date(),
    updatedAt: overrides.updatedAt ?? new Date(),
  };
}

describe('OfferMappingSyncService', () => {
  let service: OfferMappingSyncService;
  let integrationsService: jest.Mocked<IIntegrationsService>;
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  // Only the two products-service methods the SUT actually calls — keeps the
  // mock surface tight per #718 review.
  let productsService: jest.Mocked<Pick<IProductsService, 'getVariantsBySkus' | 'getVariantsByBarcodes'>>;
  let marketplace: jest.Mocked<OfferManagerPort & OfferLister & OfferEventReader>;
  let unlinkedOffers: jest.Mocked<UnlinkedOfferRepositoryPort>;
  let cursors: { getCursor: jest.Mock };
  let syncJobs: { findJobs: jest.Mock };

  beforeEach(() => {
    marketplace = {
      listOrderFeed: jest.fn(),
      getOrder: jest.fn(),
      updateOfferQuantity: jest.fn(),
      listOffers: jest.fn(),
      listOfferEvents: jest.fn(),
    } as unknown as jest.Mocked<OfferManagerPort & OfferLister & OfferEventReader>;

    integrationsService = {
      getCapabilityAdapter: jest.fn().mockResolvedValue(marketplace),
      getAdapter: jest.fn().mockResolvedValue({
        connection: {
          id: 'connection-1',
          platformType: 'allegro',
          name: 'Allegro',
          status: 'active',
          config: { masterCatalogConnectionId: 'master-1' },
          credentialsRef: 'cred',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        adapter: marketplace,
        metadata: {
          adapterKey: 'allegro',
          supportedCapabilities: ['OfferManager'],
          platformType: 'allegro',
        },
      }),
      listCapabilityAdapters: jest.fn(),
    } as unknown as jest.Mocked<IIntegrationsService>;

    identifierMapping = {
      getOrCreateInternalId: jest.fn(),
      getInternalId: jest.fn(),
      getExternalIds: jest.fn(),
      createMapping: jest.fn(),
      batchGetOrCreateInternalIds: jest.fn(),
      getOrCreateExactMapping: jest.fn(),
      deleteMapping: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    productsService = {
      getVariantsBySkus: jest.fn(),
      getVariantsByBarcodes: jest.fn(),
    };

    cursors = { getCursor: jest.fn().mockResolvedValue('2026-01-01T00:00:00.000Z') };
    syncJobs = { findJobs: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    unlinkedOffers = {
      record: jest.fn(),
      remove: jest.fn(),
      removeNotSeenSince: jest.fn().mockResolvedValue(0),
      updateReason: jest.fn(),
      findPage: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      findMany: jest.fn(),
      countMany: jest.fn(),
    };

    service = new OfferMappingSyncService(
      integrationsService,
      identifierMapping,
      productsService as unknown as IProductsService,
      new OfferLinkingService(),
      unlinkedOffers,
      cursors as unknown as ISyncCursorsService,
      syncJobs as unknown as ISyncJobsService
    );
  });

  it('no-ops for an adapter that supports neither listOffers nor listOfferEvents (#1096)', async () => {
    // Reconciliation-first adapter (e.g. Erli) — offer mappings are created at
    // offer-creation time, so a scheduled offers-sync must skip, not throw.
    const bareAdapter = { updateOfferQuantity: jest.fn() } as unknown as OfferManagerPort;
    (integrationsService.getCapabilityAdapter as jest.Mock).mockResolvedValue(bareAdapter);

    const result = await service.sync('connection-1', { limit: 50 });

    expect(result).toEqual({ scanned: 0, linked: 0, skipped: 0, nextCursor: null });
    expect(identifierMapping.getOrCreateExactMapping).not.toHaveBeenCalled();
  });

  it('links offers deterministically and upserts mappings', async () => {
    (marketplace.listOffers as jest.Mock).mockResolvedValue({
      items: [
        { offerId: 'offer-1', externalRef: 'SKU-1' },
        { offerId: 'offer-2', sku: 'SKU-2' },
      ],
      nextCursor: null,
    });

    productsService.getVariantsBySkus.mockResolvedValue([
      makeVariant({ id: 'variant-1', productId: 'product-1', sku: 'SKU-1' }),
      makeVariant({ id: 'variant-2', productId: 'product-2', sku: 'SKU-2' }),
    ]);

    productsService.getVariantsByBarcodes.mockResolvedValue([]);

    const result = await service.sync('connection-1', { limit: 50, cursor: null });

    expect(result).toEqual({ scanned: 2, linked: 2, skipped: 0, nextCursor: null });
    expect(identifierMapping.getOrCreateExactMapping).toHaveBeenCalledTimes(2);
  });

  it('skips conflicting mappings and continues', async () => {
    (marketplace.listOffers as jest.Mock).mockResolvedValue({
      items: [{ offerId: 'offer-1', externalRef: 'SKU-1' }],
      nextCursor: null,
    });

    productsService.getVariantsBySkus.mockResolvedValue([
      makeVariant({ id: 'variant-1', productId: 'product-1', sku: 'SKU-1' }),
    ]);
    productsService.getVariantsByBarcodes.mockResolvedValue([]);

    identifierMapping.getOrCreateExactMapping.mockRejectedValue(
      new IdentifierMappingConflictException('Offer', 'offer-1', 'connection-1', 'old', 'new')
    );

    const result = await service.sync('connection-1', { limit: 50, cursor: null });

    expect(result).toEqual({ scanned: 1, linked: 0, skipped: 1, nextCursor: null });
  });

  it('skips barcode lookup when masterCatalogConnectionId is missing', async () => {
    integrationsService.getAdapter.mockResolvedValueOnce({
      connection: {
        id: 'connection-1',
        platformType: 'allegro',
        name: 'Allegro',
        status: 'active',
        config: {},
        credentialsRef: 'cred',
        adapterKey: undefined,
        enabledCapabilities: ['OfferManager'],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      metadata: {
        adapterKey: 'allegro',
        supportedCapabilities: ['OfferManager'],
        platformType: 'allegro',
      },
    });

    (marketplace.listOffers as jest.Mock).mockResolvedValue({
      items: [{ offerId: 'offer-1', ean: '5901234123457' }],
      nextCursor: null,
    });

    productsService.getVariantsBySkus.mockResolvedValue([]);
    productsService.getVariantsByBarcodes.mockResolvedValue([]);

    const result = await service.sync('connection-1', { limit: 50, cursor: null });

    expect(result).toEqual({ scanned: 1, linked: 0, skipped: 1, nextCursor: null });
    expect(productsService.getVariantsByBarcodes).not.toHaveBeenCalled();
  });

  it('uses masterCatalogConnectionId for barcode lookup', async () => {
    (marketplace.listOffers as jest.Mock).mockResolvedValue({
      items: [{ offerId: 'offer-1', ean: '5901234123457' }],
      nextCursor: null,
    });

    productsService.getVariantsBySkus.mockResolvedValue([]);
    productsService.getVariantsByBarcodes.mockResolvedValue([
      makeVariant({
        id: 'variant-1',
        productId: 'product-1',
        sku: 'SKU-1',
        ean: '5901234123457',
      }),
    ]);

    const result = await service.sync('connection-1', { limit: 50, cursor: null });

    expect(result).toEqual({ scanned: 1, linked: 1, skipped: 0, nextCursor: null });
    expect(productsService.getVariantsByBarcodes).toHaveBeenCalledWith(
      'master-1',
      ['5901234123457'],
      'ean'
    );
  });

  describe('offers without a product (#4749)', () => {
    const storedOffer = (overrides: Partial<UnlinkedOfferProps> = {}): UnlinkedOffer =>
      new UnlinkedOffer({
        id: 'row-1',
        connectionId: 'connection-1',
        externalOfferId: 'offer-1',
        name: 'T-shirt',
        externalRef: 'SKU-1',
        sku: null,
        ean: null,
        gtin: null,
        publicationStatus: 'active',
        reason: 'no_match',
        firstSeenAt: new Date('2026-12-01T10:00:00Z'),
        lastSeenAt: new Date('2026-12-01T10:00:00Z'),
        ...overrides,
      });

    beforeEach(() => {
      productsService.getVariantsBySkus.mockResolvedValue([]);
      productsService.getVariantsByBarcodes.mockResolvedValue([]);
    });

    it('should store what it could not link and drop what it linked', async () => {
      marketplace.listOffers.mockResolvedValue({
        items: [
          { offerId: 'offer-1', externalRef: 'SKU-1', sku: null, ean: null, gtin: null },
          {
            offerId: 'offer-2',
            externalRef: 'SKU-2',
            sku: null,
            ean: null,
            gtin: null,
            name: 'Mug',
            publicationStatus: 'active',
          },
        ],
        nextCursor: null,
      });
      productsService.getVariantsBySkus.mockResolvedValue([
        makeVariant({ id: 'variant-1', sku: 'SKU-1' }),
      ]);

      const result = await service.sync('connection-1', { limit: 50 });

      expect(result).toEqual({ scanned: 2, linked: 1, skipped: 1, nextCursor: null });
      expect(unlinkedOffers.record).toHaveBeenCalledWith(
        'connection-1',
        [
          {
            externalOfferId: 'offer-2',
            name: 'Mug',
            externalRef: 'SKU-2',
            sku: null,
            ean: null,
            gtin: null,
            publicationStatus: 'active',
            reason: 'no_match',
          },
        ],
        expect.any(Date)
      );
      expect(unlinkedOffers.remove).toHaveBeenCalledWith('connection-1', ['offer-1']);
    });

    it('should not call an offer that belongs to another product an offer without one', async () => {
      marketplace.listOffers.mockResolvedValue({
        items: [{ offerId: 'offer-1', externalRef: 'SKU-1' }],
        nextCursor: null,
      });
      productsService.getVariantsBySkus.mockResolvedValue([makeVariant({ sku: 'SKU-1' })]);
      identifierMapping.getOrCreateExactMapping.mockRejectedValue(
        new IdentifierMappingConflictException('Offer', 'offer-1', 'connection-1', 'a', 'b')
      );

      const result = await service.sync('connection-1', { limit: 50 });

      expect(result).toMatchObject({ linked: 0, skipped: 1 });
      expect(unlinkedOffers.record).toHaveBeenCalledWith('connection-1', [], expect.any(Date));
      expect(unlinkedOffers.remove).toHaveBeenCalledWith('connection-1', ['offer-1']);
    });

    it('should drop offers the channel no longer has only on the last page of a full scan', async () => {
      const scanStartedAt = new Date('2026-12-30T12:00:00Z');
      marketplace.listOffers.mockResolvedValue({ items: [], nextCursor: '100' });
      await service.sync('connection-1', { limit: 50, scanStartedAt });
      expect(unlinkedOffers.removeNotSeenSince).not.toHaveBeenCalled();

      marketplace.listOffers.mockResolvedValue({ items: [], nextCursor: null });
      await service.sync('connection-1', { limit: 50 });
      expect(unlinkedOffers.removeNotSeenSince).not.toHaveBeenCalled();

      await service.sync('connection-1', { limit: 50, scanStartedAt });
      expect(unlinkedOffers.removeNotSeenSince).toHaveBeenCalledWith(
        'connection-1',
        new Date('2026-12-30T11:00:00Z')
      );
    });

    it('should link a stored offer after its product was imported, without the marketplace', async () => {
      unlinkedOffers.findPage.mockResolvedValue([storedOffer()]);
      productsService.getVariantsBySkus.mockResolvedValue([
        makeVariant({ id: 'variant-1', sku: 'SKU-1' }),
      ]);

      const result = await service.relink('connection-1');

      expect(result).toEqual({ checked: 1, linkedOfferIds: ['offer-1'] });
      expect(identifierMapping.getOrCreateExactMapping).toHaveBeenCalledWith(
        'Offer',
        'offer-1',
        'variant-1',
        'connection-1',
        { metadata: { linkMethod: 'externalRef', source: 'marketplace.offers.relink' } }
      );
      expect(unlinkedOffers.remove).toHaveBeenCalledWith('connection-1', ['offer-1']);
      expect(integrationsService.getCapabilityAdapter).not.toHaveBeenCalled();
    });

    it('should not link a stored offer that two products match, and say so', async () => {
      unlinkedOffers.findPage.mockResolvedValue([storedOffer()]);
      productsService.getVariantsBySkus.mockResolvedValue([
        makeVariant({ id: 'variant-1', sku: 'SKU-1' }),
        makeVariant({ id: 'variant-2', sku: 'SKU-1' }),
      ]);

      await expect(service.relink('connection-1')).resolves.toEqual({
        checked: 1,
        linkedOfferIds: [],
      });

      expect(identifierMapping.getOrCreateExactMapping).not.toHaveBeenCalled();
      expect(unlinkedOffers.updateReason).toHaveBeenCalledWith(['row-1'], 'ambiguous_sku');
    });

    it('should ask for nothing else when every offer has a product', async () => {
      await expect(service.relink('connection-1')).resolves.toEqual({
        checked: 0,
        linkedOfferIds: [],
      });

      expect(integrationsService.getAdapter).not.toHaveBeenCalled();
      expect(productsService.getVariantsBySkus).not.toHaveBeenCalled();
    });

    describe('while a product catalogue is imported for the first time', () => {
      beforeEach(() => {
        integrationsService.listCapabilityAdapters.mockResolvedValue([
          { connection: { id: 'master-1' } },
          { connection: { id: 'master-2' } },
        ] as unknown as Awaited<ReturnType<IIntegrationsService['listCapabilityAdapters']>>);
        productsService.getVariantsBySkus.mockResolvedValue([
          makeVariant({ id: 'variant-1', sku: 'SKU-1' }),
        ]);
        unlinkedOffers.findPage.mockResolvedValue([storedOffer()]);
        marketplace.listOffers.mockResolvedValue({
          items: [{ offerId: 'offer-1', externalRef: 'SKU-1', sku: null, ean: null, gtin: null }],
          nextCursor: null,
        });
      });

      it('should link nothing, because a second product with this SKU may still arrive', async () => {
        cursors.getCursor.mockImplementation((connectionId: string) =>
          Promise.resolve(connectionId === 'master-1' ? '2026-01-01T00:00:00.000Z' : null)
        );

        await service.sync('connection-1', { limit: 50 });
        await expect(service.relink('connection-1')).resolves.toEqual({
          checked: 1,
          linkedOfferIds: [],
        });

        expect(identifierMapping.getOrCreateExactMapping).not.toHaveBeenCalled();
        expect(unlinkedOffers.record).toHaveBeenCalledWith(
          'connection-1',
          [expect.objectContaining({ externalOfferId: 'offer-1', reason: 'import_running' })],
          expect.any(Date)
        );
        expect(unlinkedOffers.updateReason).toHaveBeenCalledWith(['row-1'], 'import_running');
      });

      it('should not hide during an import that the channel did not give the details', async () => {
        cursors.getCursor.mockResolvedValue(null);
        marketplace.listOffers.mockResolvedValue({
          items: [{ offerId: 'offer-1', externalRef: 'SKU-1' }],
          nextCursor: null,
        });

        await service.sync('connection-1', { limit: 50 });

        expect(unlinkedOffers.record).toHaveBeenCalledWith(
          'connection-1',
          [expect.objectContaining({ externalOfferId: 'offer-1', reason: 'details_not_read' })],
          expect.any(Date)
        );
      });

      it('should wait for the last product batches, but not for ever', async () => {
        const now = Date.now();
        syncJobs.findJobs.mockImplementation(({ status }: { status: string }) =>
          Promise.resolve({ items: status === 'running' ? [{}] : [], total: 0 })
        );

        cursors.getCursor.mockResolvedValue(new Date(now - 60_000).toISOString());
        await expect(service.relink('connection-1')).resolves.toMatchObject({ linkedOfferIds: [] });

        cursors.getCursor.mockResolvedValue(new Date(now - 16 * 60_000).toISOString());
        await expect(service.relink('connection-1')).resolves.toMatchObject({
          linkedOfferIds: ['offer-1'],
        });
      });

      it('should link at once when the import has just finished and no batch is open', async () => {
        cursors.getCursor.mockResolvedValue(new Date().toISOString());

        await expect(service.relink('connection-1')).resolves.toMatchObject({
          linkedOfferIds: ['offer-1'],
        });
      });
    });

    it('should keep the reason of an offer whose details were never read', async () => {
      unlinkedOffers.findPage.mockResolvedValue([
        storedOffer({ externalRef: null, reason: 'details_not_read' }),
      ]);

      await service.relink('connection-1');

      expect(unlinkedOffers.updateReason).not.toHaveBeenCalled();
    });
  });
});
