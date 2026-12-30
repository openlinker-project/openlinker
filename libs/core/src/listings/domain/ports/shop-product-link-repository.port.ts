/**
 * Shop Product Link Repository Port (#4729)
 *
 * The compared rows of a shop, as an operator works with them. The mapping itself is
 * written through `IIdentifierMappingService`; a row only remembers the decision.
 *
 * @module libs/core/src/listings/domain/ports
 */
import type {
  ShopProductLink,
  ShopProductLinkCounts,
  ShopProductLinkFilter,
  ShopProductLinkReason,
  ShopProductLinkVariant,
} from '../types/shop-product-link.types';

export interface ShopProductLinkRepositoryPort {
  list(connectionId: string, filter: ShopProductLinkFilter): Promise<ShopProductLink[]>;

  count(connectionId: string): Promise<ShopProductLinkCounts>;

  findByIds(connectionId: string, ids: readonly string[]): Promise<ShopProductLink[]>;

  /** Only variants that are still in the catalogue. */
  describeVariants(variantIds: readonly string[]): Promise<ShopProductLinkVariant[]>;

  /**
   * Why this row must not be linked to `variantId` now, or `null`. The same rule the
   * comparison ends with, asked again because both sides may have changed since.
   */
  findObstacle(
    link: Pick<ShopProductLink, 'id' | 'connectionId'>,
    variantId: string
  ): Promise<ShopProductLinkReason | null>;

  markLinked(linkId: string, variantId: string, userId: string | null): Promise<void>;

  /** The row cannot be linked to `variantId`. No reason means the variant is gone. */
  refuse(linkId: string, reason: ShopProductLinkReason | null, variantId: string): Promise<void>;

  /** Back to what the row was before the approval. */
  markUnlinked(linkId: string): Promise<void>;

  /** Another variant of the product is in this shop. */
  hasLinkedSibling(connectionId: string, productId: string, variantId: string): Promise<boolean>;

  /**
   * An operator linked a variant of this product to a shop product of its own, so the
   * shop keeps the variants as separate products and a publish must not group them.
   */
  keepsVariantsSeparate(connectionId: string, productId: string): Promise<boolean>;
}
