/**
 * Shop Variant Group Publisher Capability - unit spec
 *
 * Coverage for `isShopVariantGroupPublisher(adapter)`: true when
 * `publishesVariantGroups` is a function, false when it is absent or not callable.
 *
 * @module libs/core/src/listings/domain/ports/capabilities/__tests__
 */
import type { ShopProductManagerPort } from '../../shop-product-manager.port';
import { isShopVariantGroupPublisher } from '../shop-variant-group-publisher.capability';

function makeAdapter(extra: Record<string, unknown> = {}): ShopProductManagerPort {
  return {
    publishProduct: jest.fn(),
    getDescriptionFormat: jest.fn(),
    ...extra,
  } as unknown as ShopProductManagerPort;
}

describe('isShopVariantGroupPublisher', () => {
  it('should return true when the adapter has publishesVariantGroups', () => {
    expect(
      isShopVariantGroupPublisher(makeAdapter({ publishesVariantGroups: () => true }))
    ).toBe(true);
  });

  it('should return false when the adapter does not have it', () => {
    expect(isShopVariantGroupPublisher(makeAdapter())).toBe(false);
  });

  it('should return false when publishesVariantGroups is not a function', () => {
    expect(isShopVariantGroupPublisher(makeAdapter({ publishesVariantGroups: true }))).toBe(false);
  });
});
