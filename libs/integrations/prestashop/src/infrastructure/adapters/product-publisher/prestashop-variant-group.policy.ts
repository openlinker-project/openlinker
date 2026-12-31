/**
 * PrestaShop Variant Group Policy
 *
 * How a variant of a product with a choice is identified and priced in
 * PrestaShop. Pure rules, no requests.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */

/** A shop record OpenLinker published: a product, or one combination of it. */
export interface PrestashopShopId {
  productId: string;
  combinationId?: string;
}

const RATE_TOLERANCE = 0.000001;

/**
 * PrestaShop numbers products and combinations separately, so product 25 and
 * combination 25 can both exist. The id of a variant names both numbers.
 */
export function formatPrestashopVariantId(productId: string, combinationId: string): string {
  return `${productId}:${combinationId}`;
}

/** The record behind a stored external id, or `null` when nothing is linked. */
export function parsePrestashopShopId(
  externalId: string | null | undefined
): PrestashopShopId | null {
  if (externalId == null || externalId === '') return null;
  const [productId, combinationId] = String(externalId).split(':');
  return combinationId === undefined || combinationId === ''
    ? { productId }
    : { productId, combinationId };
}

/**
 * What a combination stores for its price or weight: the difference to the value
 * its product has now, at the 6 decimals PrestaShop keeps.
 */
export function formatShopDifference(value: string | number, base: unknown): string {
  const difference = (Number(value) - (Number(base) || 0)).toFixed(6);
  return Number(difference) === 0 ? '0.000000' : difference;
}

/** Whether two tax rates, as fractions, are the same rate. */
export function isSameTaxRate(a: number, b: number): boolean {
  return Math.abs(a - b) <= RATE_TOLERANCE;
}
