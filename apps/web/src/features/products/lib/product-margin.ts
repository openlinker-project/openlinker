/**
 * Product margin (#4561)
 *
 * The margin the product page shows under the gross price. The catalogue price
 * is gross and the purchase cost is net, so the price is brought to net with
 * the VAT rate the shop reported before the cost is taken off. Without a usable
 * rate there is no honest net price, so there is no margin either.
 *
 * `resolveProductMargin` holds the one rule the product page and the peek
 * share: a margin only when every variant carries one cost in the price's
 * currency, since variants with different costs share one price there.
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
  // `Number('')` is 0: an empty rate is unknown, not 0%.
  if (typeof vatRate === 'string' && vatRate.trim() === '') return null;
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

export interface ResolvedProductMargin extends ProductMargin {
  /** The currency to show the amount in: the price's, else the shared cost's. */
  currency: string | null;
}

/**
 * The product's margin from its variant costs, or `null` when there is none to
 * show: not every variant has a cost, the costs differ, or the cost is in
 * another currency than the price (it cannot be taken off without a rate).
 * The rate is the product's, else the first variant's.
 */
export function resolveProductMargin(
  product: { price: number | null; currency: string | null; taxRate?: string | null },
  variants: ReadonlyArray<{ taxRate?: string | null }>,
  costs: ReadonlyArray<{ netUnitCost: string | null; costCurrency: string | null }>,
): ResolvedProductMargin | null {
  const recorded = costs.filter((row) => row.netUnitCost !== null);
  if (variants.length === 0 || recorded.length !== variants.length) return null;
  const amounts = new Set(recorded.map((row) => Number(row.netUnitCost)));
  const currencies = new Set(recorded.map((row) => row.costCurrency ?? product.currency));
  if (amounts.size !== 1 || currencies.size !== 1) return null;
  const [amount] = [...amounts];
  const [costCurrency] = [...currencies];
  if (product.currency !== null && costCurrency !== product.currency) return null;
  const taxRate = product.taxRate ?? variants[0]?.taxRate ?? null;
  const margin = computeProductMargin(product.price, taxRate, amount ?? null);
  return margin === null ? null : { ...margin, currency: product.currency ?? costCurrency ?? null };
}
