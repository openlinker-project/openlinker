/**
 * Destination line ids (#4795)
 *
 * The ids a destination shop holds for one order line, read from the identifier
 * mappings on that shop's connection. A shop knows a product in one of two
 * ways, and `resolveDestinationLineIds` reports which one applies:
 *
 *   - `catalogue`: the shop is the product's catalogue, so its catalogue sync
 *     wrote `Product` / `ProductVariant` mappings.
 *   - `published`: OpenLinker published the product to the shop, so the publish
 *     wrote `ShopProduct` (and, where the shop has a separate variant id,
 *     `ShopProductVariant`) mappings, keyed on the variant.
 *   - `none`: the shop holds neither, so it cannot sell the line.
 *
 * The ids are the shop's own, as stored. What they mean (a WooCommerce
 * variation, a PrestaShop `{productId}:{combinationId}`, a Shopify variant, a
 * Shoper stock row) is for the shop's adapter to read.
 *
 * @module domain/types
 */

/** The part of an order line the lookup reads. */
export interface DestinationLine {
  productId: string;
  variantId?: string;
}

/** The shop's catalogue mappings. At least one of the two is set. */
export interface CatalogueDestinationLineIds {
  source: 'catalogue';
  /** `Product` mapping of the line's product. */
  productId?: string;
  /** `ProductVariant` mapping of the line's variant. */
  variantId?: string;
}

/** The mappings a publish wrote. At least one of `listingId` and `variantGrainId` is set. */
export interface PublishedDestinationLineIds {
  source: 'published';
  /** `ShopProduct` mapping of the line's variant: the shop product (or variation) it was published as. */
  listingId?: string;
  /** `ShopProduct` mapping of the line's product: the shop product that groups its variants, if any. */
  parentListingId?: string;
  /** `ShopProductVariant` mapping of the line's variant: the shop's own variant id, if it has a separate one. */
  variantGrainId?: string;
}

export interface UnknownDestinationLineIds {
  source: 'none';
}

export type DestinationLineIds =
  | CatalogueDestinationLineIds
  | PublishedDestinationLineIds
  | UnknownDestinationLineIds;
