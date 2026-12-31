/**
 * Stock Source Service Tests (#4775)
 *
 * A variant has no stock source when it has no position at all and no active
 * InventoryMaster claims its product; a bundle has none when any component
 * has none.
 *
 * @module libs/core/src/inventory/application/services/__tests__
 */
import { StockSourceService } from '../stock-source.service';
import type { InventoryRepositoryPort } from '../../../domain/ports/inventory-repository.port';
import type { IBundleDefinitionService, IProductsService } from '@openlinker/core/products';
import type { IIdentifierMappingService } from '@openlinker/core/identifier-mapping';
import type { IIntegrationsService } from '@openlinker/core/integrations';

describe('StockSourceService', () => {
  let positions: { findPositionsByVariantIds: jest.Mock };
  let bundles: { findCurrentByVariantIds: jest.Mock };
  let products: { getVariantsByIds: jest.Mock };
  let mappings: { getExternalIds: jest.Mock };
  let integrations: { listCapabilityAdapters: jest.Mock };
  let service: StockSourceService;

  const position = (
    variantId: string,
    isStale = false
  ): { productVariantId: string; isStale: boolean } => ({ productVariantId: variantId, isStale });

  beforeEach(() => {
    positions = { findPositionsByVariantIds: jest.fn().mockResolvedValue([]) };
    bundles = { findCurrentByVariantIds: jest.fn().mockResolvedValue([]) };
    products = {
      getVariantsByIds: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id, productId: `product-of-${id}` })))
      ),
    };
    mappings = { getExternalIds: jest.fn().mockResolvedValue([]) };
    integrations = {
      listCapabilityAdapters: jest.fn().mockResolvedValue([{ connectionId: 'stock-master' }]),
    };
    service = new StockSourceService(
      positions as unknown as InventoryRepositoryPort,
      bundles as unknown as IBundleDefinitionService,
      products as unknown as IProductsService,
      mappings as unknown as IIdentifierMappingService,
      integrations as unknown as IIntegrationsService
    );
  });

  it('should treat a variant with a position, even a stale one, as having a source', async () => {
    positions.findPositionsByVariantIds.mockResolvedValue([position('v-live'), position('v-stale', true)]);

    const result = await service.findVariantsWithoutStockSource(['v-live', 'v-stale']);

    expect(result.size).toBe(0);
    expect(integrations.listCapabilityAdapters).not.toHaveBeenCalled();
  });

  it('should report a variant with no position whose product no stock master claims', async () => {
    mappings.getExternalIds.mockResolvedValue([{ connectionId: 'catalogue-only' }]);

    const result = await service.findVariantsWithoutStockSource(['v-1']);

    expect([...result]).toEqual(['v-1']);
    expect(integrations.listCapabilityAdapters).toHaveBeenCalledWith({
      capability: 'InventoryMaster',
      lazy: true,
    });
  });

  it('should keep a variant whose product an active stock master claims', async () => {
    mappings.getExternalIds.mockResolvedValue([{ connectionId: 'stock-master' }]);

    const result = await service.findVariantsWithoutStockSource(['v-1']);

    expect(result.size).toBe(0);
  });

  it('should report every variant without a position when there is no stock master at all', async () => {
    integrations.listCapabilityAdapters.mockResolvedValue([]);

    const result = await service.findVariantsWithoutStockSource(['v-1', 'v-2']);

    expect([...result]).toEqual(['v-1', 'v-2']);
    expect(mappings.getExternalIds).not.toHaveBeenCalled();
  });

  it('should report a bundle when one of its components has no source', async () => {
    bundles.findCurrentByVariantIds.mockResolvedValue([
      { variantId: 'bundle-1', components: [{ variantId: 'c-ok' }, { variantId: 'c-none' }] },
    ]);
    positions.findPositionsByVariantIds.mockImplementation((ids: string[]) =>
      Promise.resolve(ids.includes('c-ok') ? [position('c-ok')] : [])
    );
    integrations.listCapabilityAdapters.mockResolvedValue([]);

    const result = await service.findVariantsWithoutStockSource(['bundle-1']);

    expect([...result]).toEqual(['bundle-1']);
  });

  it('should treat variants as having a source when the stock master listing fails', async () => {
    integrations.listCapabilityAdapters.mockRejectedValue(new Error('registry down'));

    const result = await service.findVariantsWithoutStockSource(['v-1']);

    expect(result.size).toBe(0);
  });
});
