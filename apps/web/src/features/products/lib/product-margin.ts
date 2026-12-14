/**
 * Product margin (#4561)
 *
 * The margin the product page shows under the gross price. The catalogue price
 * is gross and the purchase cost is net, so the price is brought to net with
 * the VAT rate the shop reported before the cost is taken off. Without a usable
 * rate there is no honest net price, so there is no margin either.
 *
 * @module apps/web/src/features/products/lib
 */

export interface ProductMargin {
  /** Net price minus net cost, in the price currency. */
  amount: number;
  /** Margin as a whole percent of the net price. */
  percent: number;
}

/**
 * `null` when any input is missing or unusable: an exemption code like `zw`
 * is not a number, and a non-positive net price has no meaningful percent.
 */
export function computeProductMargin(
  grossPrice: number | null,
  vatRate: string | number | null,
  netCost: number | null
): ProductMargin | null {
  if (grossPrice === null || vatRate === null || netCost === null) return null;
  const vat = Number(vatRate);
  if (
    !Number.isFinite(vat) ||
    vat < 0 ||
    !Number.isFinite(grossPrice) ||
    !Number.isFinite(netCost)
  ) {
    return null;
  }
  const netPrice = grossPrice / (1 + vat / 100);
  if (netPrice <= 0) return null;
  const amount = netPrice - netCost;
  return { amount, percent: Math.round((amount / netPrice) * 100) };
}
