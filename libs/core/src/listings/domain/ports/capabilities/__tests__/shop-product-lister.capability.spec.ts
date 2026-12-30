/**
 * Shop Product Lister Capability - unit spec
 *
 * Coverage for `isShopProductLister(adapter)`: true when
 * `listShopProducts` is a function, false when it is absent or not callable.
 *
 * @module libs/core/src/listings/domain/ports/capabilities/__tests__
 */
import type { ShopProductManagerPort } from '../../shop-product-manager.port';
import { isShopProductLister } from '../shop-product-lister.capability';

function makeAdapter(extra: Record<string, unknown> = {}): ShopProductManagerPort {
  return {
    publishProduct: jest.fn(),
    getDescriptionFormat: jest.fn(),
    ...extra,
  } as unknown as ShopProductManagerPort;
}

describe('isShopProductLister', () => {
  it('should return true when the adapter has listShopProducts', () => {
    expect(
      isShopProductLister(makeAdapter({ listShopProducts: jest.fn() }))
    ).toBe(true);
  });

  it('should return false when the adapter does not have it', () => {
    expect(isShopProductLister(makeAdapter())).toBe(false);
  });

  it('should return false when listShopProducts is not a function', () => {
    expect(isShopProductLister(makeAdapter({ listShopProducts: true }))).toBe(false);
  });
});
