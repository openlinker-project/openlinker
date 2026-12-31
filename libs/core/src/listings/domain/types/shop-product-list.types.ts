/**
 * Shop Product List Types (#4729)
 *
 * One page of what a shop already sells, as `ShopProductLister` returns it.
 *
 * The three ids are the ones a publish of the same product would report
 * (`PublishProductResult`). A link stores them as they are, so a linked product and a
 * published one look the same to every later publish, stock write and order.
 *
 * @module libs/core/src/listings/domain/types
 */

/** One thing a buyer can order: a product without choices, or one choice of a product. */
export interface ShopProductListItem {
  /** What a publish stores as `ShopProduct` for this variant. Unique on the connection. */
  externalProductId: string;
  /** The product this is a choice of. `null` for a product without choices. */
  externalParentProductId: string | null;
  /** The shop's own variant id, where its orders name that instead. */
  externalVariantId: string | null;
  /** Name of the product, without the choice. */
  name: string;
  /** The choice in words, e.g. `Red, M`. `null` for a product without choices. */
  variantName: string | null;
  sku: string | null;
  barcode: string | null;
  /** The product in the shop, or in its panel. */
  url: string | null;
}

export interface ShopProductPage {
  items: ShopProductListItem[];
  /** Opaque to core. `null` after the last page. */
  nextCursor: string | null;
}
