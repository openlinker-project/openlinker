/**
 * Shop Variant Group Publisher Capability (#4711)
 *
 * Optional sub-capability of `ShopProductManagerPort`: the shop publishes the
 * variants of a product as ONE product with choices (a WooCommerce variable
 * product, Shopify product options, PrestaShop combinations), so `PublishProductCommand.variantGroup`
 * already tells the shop what makes each variant different.
 *
 * An adapter that does not declare it publishes each variant as a product of its
 * own and ignores `variantGroup`. Core then sends the axes of the
 * variant as ordinary parameters, because they reach that shop no other way.
 *
 * Guard-only: not in a manifest and not in `CoreCapabilityValues`.
 *
 * @module libs/core/src/listings/domain/ports/capabilities
 */
import type { ShopProductManagerPort } from '../shop-product-manager.port';

export interface ShopVariantGroupPublisher {
  /** Whether a publish with a `variantGroup` becomes one product with choices. Pure, no I/O. */
  publishesVariantGroups(): boolean;
}

export function isShopVariantGroupPublisher(
  adapter: ShopProductManagerPort
): adapter is ShopProductManagerPort & ShopVariantGroupPublisher {
  return (
    typeof (adapter as Partial<ShopVariantGroupPublisher>).publishesVariantGroups === 'function'
  );
}
