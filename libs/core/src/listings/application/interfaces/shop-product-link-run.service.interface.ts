/**
 * Shop Product Link Run Service Interface (#4729)
 *
 * The background half of `IShopProductLinkService`: reads the shop, compares it with the
 * catalogue and links the approved pairs, a bounded piece per job.
 *
 * @module libs/core/src/listings/application/interfaces
 */
import type { ShopProductLinkCheckKey } from '../../domain/ports/shop-product-link-check-repository.port';

export const ShopProductLinkRunOutcomeValues = ['done', 'continues', 'replaced'] as const;
/** `replaced`: another check took over, or this one is finished already. */
export type ShopProductLinkRunOutcome = (typeof ShopProductLinkRunOutcomeValues)[number];

export interface IShopProductLinkRunService {
  /**
   * Work until the check is done or `maxDurationMs` has passed, then queue the next job.
   * The position is stored after every page, so a run that throws loses at most one. It
   * marks the check as failed first, so the operator sees that the shop did not answer.
   */
  run(
    key: ShopProductLinkCheckKey,
    options: { maxDurationMs: number }
  ): Promise<ShopProductLinkRunOutcome>;
}
