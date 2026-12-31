/**
 * Shop Product Link Check Repository Port (#4729)
 *
 * The state of the check of one shop, and the rows while they are read and compared.
 *
 * Every write names the check it belongs to and does nothing once another check has
 * replaced it, so a late job cannot write into a newer one.
 *
 * @module libs/core/src/listings/domain/ports
 */
import type {
  LinkableVariant,
  ShopProductLinkCheck,
  ShopProductLinkDecision,
  UncomparedShopProduct,
} from '../types/shop-product-link.types';
import type { ShopProductPage } from '../types/shop-product-list.types';

export interface ShopProductLinkCheckKey {
  connectionId: string;
  checkId: string;
}

export interface ShopProductLinkCheckRepositoryPort {
  find(connectionId: string): Promise<ShopProductLinkCheck | null>;

  /**
   * Replace the check of the connection. Refused (`null`) while another one runs, unless
   * it failed or was last written before `stalledBefore`.
   */
  begin(key: ShopProductLinkCheckKey, stalledBefore: Date): Promise<ShopProductLinkCheck | null>;

  /** Continue a failed or stalled check where it stopped. `null` when there is none. */
  resume(connectionId: string, stalledBefore: Date): Promise<ShopProductLinkCheck | null>;

  /** `ready` to `linking`. `null` when the shop is not `ready`. */
  beginLinking(connectionId: string, userId: string | null): Promise<ShopProductLinkCheck | null>;

  /** Take the check up again, failed or not. `null` when it was replaced or is `ready`. */
  claim(key: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null>;

  /** Count one more job. `null` when the check was replaced. */
  nextStep(key: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null>;

  fail(key: ShopProductLinkCheckKey): Promise<void>;

  /**
   * Store one page and the position after it in one transaction. The last page moves the
   * check to `comparing` and removes the rows of products the shop no longer has.
   */
  savePage(
    key: ShopProductLinkCheckKey,
    page: ShopProductPage
  ): Promise<ShopProductLinkCheck | null>;

  /** Rows not compared yet. A saved decision takes a row out of this set. */
  listUncompared(key: ShopProductLinkCheckKey, limit: number): Promise<UncomparedShopProduct[]>;

  /** Live variants of the master that carry one of the codes. */
  findLinkableVariants(
    masterConnectionId: string,
    codes: { skus: string[]; barcodes: string[] }
  ): Promise<LinkableVariant[]>;

  saveDecisions(decisions: { id: string; decision: ShopProductLinkDecision }[]): Promise<void>;

  /**
   * End the comparison: turn suggestions that would harm each other into `unclear`, then
   * move the check to `ready`.
   */
  finishComparing(key: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null>;

  finishLinking(key: ShopProductLinkCheckKey): Promise<ShopProductLinkCheck | null>;

  /** Checks finished since `since` that still have suggestions. */
  listWithSuggestions(
    since: Date
  ): Promise<{ connectionId: string; checkId: string; suggested: number }[]>;
}
