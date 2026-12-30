/**
 * Shop Product Lister Capability (#4729)
 *
 * Optional sub-capability of `ShopProductManagerPort`: the adapter can read the products
 * a shop already has, one page at a time, so they can be linked to the catalogue instead
 * of being published a second time.
 *
 * Rules for an implementation:
 * - A page is complete: every choice of a product it contains is in the same page.
 * - The cursor survives a restart and a change in the shop. A product added or deleted
 *   between two pages must not make the read step over another one.
 * - Reading changes nothing in the shop.
 *
 * Guard-only: not in a manifest and not in `CoreCapabilityValues`.
 *
 * @module libs/core/src/listings/domain/ports/capabilities
 */
import type { ShopProductPage } from '../../types/shop-product-list.types';
import type { ShopProductManagerPort } from '../shop-product-manager.port';

export interface ShopProductLister {
  /** `cursor` is `null` for the first page, then the `nextCursor` of the page before. */
  listShopProducts(input: { cursor: string | null }): Promise<ShopProductPage>;
}

export function isShopProductLister(
  adapter: ShopProductManagerPort
): adapter is ShopProductManagerPort & ShopProductLister {
  return typeof (adapter as Partial<ShopProductLister>).listShopProducts === 'function';
}
