import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import type { ExternalIdMapping } from '@openlinker/core/identifier-mapping';

import { resolveDestinationLineIds } from '../destination-line-ids';

const SHOP = 'conn-shop';
const OTHER = 'conn-other';

interface Row {
  entityType: string;
  internalId: string;
  externalId: string;
  connectionId: string;
}

function mappingsOf(rows: Row[]): { getExternalIds: jest.Mock } {
  return {
    getExternalIds: jest.fn((entityType: string, internalId: string) =>
      Promise.resolve(
        rows
          .filter((row) => row.entityType === entityType && row.internalId === internalId)
          .map(
            (row): ExternalIdMapping => ({
              entityType: row.entityType,
              externalId: row.externalId,
              connectionId: row.connectionId,
              platformType: 'shop',
            }),
          ),
      ),
    ),
  };
}

const row = (entityType: string, internalId: string, externalId: string, connectionId = SHOP): Row => ({
  entityType,
  internalId,
  externalId,
  connectionId,
});

describe('resolveDestinationLineIds', () => {
  it('should answer from the catalogue mappings when the shop is the product catalogue', async () => {
    const mappings = mappingsOf([
      row(CORE_ENTITY_TYPE.Product, 'p1', '10'),
      row(CORE_ENTITY_TYPE.ProductVariant, 'v1', '11'),
      row(CORE_ENTITY_TYPE.ShopProduct, 'v1', '99'),
    ]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({ source: 'catalogue', productId: '10', variantId: '11' });
  });

  it('should answer from the catalogue when only the variant mapping exists', async () => {
    const mappings = mappingsOf([row(CORE_ENTITY_TYPE.ProductVariant, 'v1', '11')]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({ source: 'catalogue', variantId: '11' });
  });

  it('should answer from the publish mappings when the shop has no catalogue mapping', async () => {
    const mappings = mappingsOf([
      row(CORE_ENTITY_TYPE.ShopProduct, 'v1', '201'),
      row(CORE_ENTITY_TYPE.ShopProduct, 'p1', '200'),
      row(CORE_ENTITY_TYPE.ShopProductVariant, 'v1', '7001'),
    ]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({
      source: 'published',
      listingId: '201',
      parentListingId: '200',
      variantGrainId: '7001',
    });
  });

  it('should answer from the publish when only the variant-grain mapping exists', async () => {
    const mappings = mappingsOf([row(CORE_ENTITY_TYPE.ShopProductVariant, 'v1', '7001')]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({ source: 'published', variantGrainId: '7001' });
  });

  it('should answer none when a line without a variant has no catalogue mapping', async () => {
    const mappings = mappingsOf([row(CORE_ENTITY_TYPE.ShopProduct, 'p1', '200')]);

    await expect(resolveDestinationLineIds(mappings, SHOP, { productId: 'p1' })).resolves.toEqual({
      source: 'none',
    });
  });

  it('should answer none when only a parent product was published', async () => {
    const mappings = mappingsOf([row(CORE_ENTITY_TYPE.ShopProduct, 'p1', '200')]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({ source: 'none' });
  });

  it('should ignore mappings of another connection', async () => {
    const mappings = mappingsOf([
      row(CORE_ENTITY_TYPE.Product, 'p1', '10', OTHER),
      row(CORE_ENTITY_TYPE.ShopProduct, 'v1', '201', OTHER),
    ]);

    await expect(
      resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' }),
    ).resolves.toEqual({ source: 'none' });
  });

  it('should not read the publish mappings when the catalogue answers', async () => {
    const mappings = mappingsOf([row(CORE_ENTITY_TYPE.Product, 'p1', '10')]);

    await resolveDestinationLineIds(mappings, SHOP, { productId: 'p1', variantId: 'v1' });

    const readTypes = mappings.getExternalIds.mock.calls.map((call: unknown[]) => call[0]);
    expect(readTypes).toEqual([CORE_ENTITY_TYPE.Product, CORE_ENTITY_TYPE.ProductVariant]);
  });
});
