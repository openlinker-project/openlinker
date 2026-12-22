/**
 * Return line price (#4624)
 *
 * What the buyer paid for a returned unit, gross, read from the order line it
 * came from. One rule for every return screen, so the list, the receive view
 * and the settle card can never price one line two ways.
 *
 * @module apps/api/src/returns/http
 */
import type { OrderItem, OrderRecord } from '@openlinker/core/orders';

/**
 * What the buyer paid per unit, gross, for display: the source's own gross
 * figure, else `price` when the order is gross-priced. A net-priced order with
 * no reported gross shows no price rather than a net one dressed as gross.
 */
export function grossUnitPrice(
  item: OrderItem | undefined,
  taxTreatment: string | null,
  taxIsZero = false
): number | null {
  if (item === undefined) return null;
  if (item.unitPriceGross !== undefined) return item.unitPriceGross;
  return taxTreatment === 'exclusive' && !taxIsZero ? null : item.price;
}

/**
 * A net-priced order whose channel reported a tax of exactly 0 added nothing on
 * top of its prices, so net and gross are the same figure. An absent tax is
 * not zero: that order still shows no price.
 */
export function orderTaxIsZero(order: OrderRecord | null | undefined): boolean {
  const totals = order?.orderSnapshot?.['totals'];
  return typeof totals === 'object' && totals !== null && (totals as { tax?: unknown }).tax === 0;
}
