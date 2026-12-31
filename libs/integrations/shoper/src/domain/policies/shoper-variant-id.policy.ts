/**
 * Shoper Variant Id Policy (#4731)
 *
 * How OpenLinker names a Shoper record it published. Pure rules, no requests.
 *
 * Shoper numbers products (`product_id`) and their stock rows (`stock_id`)
 * separately, so product 25 and stock row 25 can both exist. A variant of a
 * product with choices is one stock row, and its `ShopProduct` id names both
 * numbers (`{productId}:{stockId}`), so it can never equal the bare id of the
 * parent product, which is stored under the same entity type. The bare stock id
 * goes to `ShopProductVariant`, which the order-line lookup reads (#4728 uses
 * the same scheme for PrestaShop combinations).
 *
 * @module libs/integrations/shoper/src/domain/policies
 */

/** A Shoper record OpenLinker published: a product, or one stock row (variant) of it. */
export interface ShoperShopId {
  readonly productId: string;
  readonly stockId?: string;
}

const SHOPER_NUMERIC_ID = /^\d+$/;

/** The `ShopProduct` id of one variant of a product with choices. */
export function formatShoperVariantId(productId: string, stockId: string): string {
  return `${productId}:${stockId}`;
}

/**
 * The record behind a stored external id: `"130"` is a product, `"130:418"` is
 * stock row 418 of product 130. `null` when nothing is linked, or when the id
 * is not one this policy wrote (not numeric), so a caller never sends a guessed
 * id to Shoper.
 */
export function parseShoperShopId(externalId: string | null | undefined): ShoperShopId | null {
  if (externalId === null || externalId === undefined) {
    return null;
  }
  const raw = String(externalId).trim();
  if (raw.length === 0) {
    return null;
  }
  const parts = raw.split(':');
  if (parts.length === 1) {
    return SHOPER_NUMERIC_ID.test(parts[0]) ? { productId: parts[0] } : null;
  }
  if (parts.length === 2 && SHOPER_NUMERIC_ID.test(parts[0]) && SHOPER_NUMERIC_ID.test(parts[1])) {
    return { productId: parts[0], stockId: parts[1] };
  }
  return null;
}
