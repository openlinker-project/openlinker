/**
 * Shop Product Link Service Interface (#4729)
 *
 * Links products that are in a shop already to catalogue variants, so a publish updates
 * them instead of adding them again. Nothing is linked without an operator's approval,
 * and nothing here writes to the shop.
 *
 * @module libs/core/src/listings/application/interfaces
 */
import type {
  ShopProductLinkApproval,
  ShopProductLinkApprovalResult,
  ShopProductLinkAttention,
  ShopProductLinkFilter,
  ShopProductLinkOverview,
  ShopProductLinkView,
} from '../../domain/types/shop-product-link.types';

export interface IShopProductLinkService {
  getOverview(connectionId: string): Promise<ShopProductLinkOverview>;

  /** Compared shop products by name, each with the variants it matches. */
  list(connectionId: string, filter: ShopProductLinkFilter): Promise<ShopProductLinkView[]>;

  /**
   * Read the shop again from the beginning, or continue a check that stopped.
   *
   * @throws ShopProductLinkBlockedException when this shop cannot be checked.
   * @throws ShopProductLinkBusyException when a check or the linking runs, or when there
   *   is nothing to continue.
   */
  startCheck(connectionId: string, options: { resume: boolean }): Promise<void>;

  /**
   * Link the given rows. A row that cannot be linked any more is marked and counted, and
   * the others go on.
   *
   * @throws ShopProductLinkBusyException while a check or the linking runs.
   */
  approve(
    connectionId: string,
    approvals: ShopProductLinkApproval[],
    userId: string | null
  ): Promise<ShopProductLinkApprovalResult>;

  /** Link every suggested pair in the background. Unclear ones are left alone. */
  approveAllSuggested(connectionId: string, userId: string | null): Promise<void>;

  /** One page of {@link approveAllSuggested}. `0` when no suggestion is left. */
  linkNextSuggested(connectionId: string, limit: number, userId: string | null): Promise<number>;

  /**
   * Remove a link an operator approved. The product stays in the shop.
   *
   * @throws ShopProductLinkNotFoundException when no approved link has this id.
   */
  unlink(connectionId: string, linkId: string): Promise<void>;

  /** Shops whose last check found pairs that wait, for the operator's notification. */
  listAttention(): Promise<ShopProductLinkAttention[]>;
}
