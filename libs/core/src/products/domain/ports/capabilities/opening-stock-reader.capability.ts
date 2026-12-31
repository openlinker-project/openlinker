/**
 * Opening Stock Reader Capability (#4710)
 *
 * Optional sub-capability of `ProductMasterPort`: the master can say how many units
 * of a variant are for sale right now, for ONE purpose - the quantity a new shop
 * product opens with. It is for a master whose stock OpenLinker does not follow,
 * so it keeps no stock positions for its products (Base, where `InventoryMaster`
 * is opt-in). With `InventoryMaster` on, the publish reads that instead.
 *
 * It is not a stock sync. Nothing stores the answer, nothing reads it again, and a
 * later change of stock at the master reaches no shop through it.
 *
 * Guard-only: not in a manifest and not in `CoreCapabilityValues`, for the reason
 * `modified-product-lister.capability.ts` states.
 *
 * @module libs/core/src/products/domain/ports/capabilities
 */
import type { ProductMasterPort } from '../product-master.port';

export interface ReadOpeningStockInput {
  /** OpenLinker product id. */
  productId: string;
  /** OpenLinker variant id. */
  variantId: string;
}

export interface OpeningStockReader {
  /**
   * Units for sale now, reservations already taken off, never negative. `null` when
   * the master states no quantity for the variant. A failed read throws: `null` would
   * open the product with zero units, and nothing would correct it later.
   */
  readOpeningStock(input: ReadOpeningStockInput): Promise<number | null>;
}

export function isOpeningStockReader(
  adapter: ProductMasterPort
): adapter is ProductMasterPort & OpeningStockReader {
  return typeof (adapter as Partial<OpeningStockReader>).readOpeningStock === 'function';
}
