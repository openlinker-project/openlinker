/**
 * Order -> SalesDocumentOrderFacts mapper (#2173, ADR-041 decision 5)
 *
 * Pure function (no NestJS, no I/O) that builds the reduced projection
 * `ISalesDocumentRulesService.resolveRouting` / `evaluateSalesDocumentRules`
 * consume, from the clean core `Order` `AutoIssueTriggerService` already has
 * in hand. Never reaches for `Order` fields the rule engine was not designed
 * to see (see `SalesDocumentOrderFacts`'s own doc comment).
 *
 * - `country` — the DELIVERY address's country (`order.shippingAddress.country`),
 *   per ADR-041 decision 5's own stated choice of which address decides
 *   jurisdiction (delivery, not billing) — not re-litigated here. An order
 *   with no delivery country (pickup, digital, POS) reads as `'*'`, so it is
 *   decided by `★ Rest of world` alone rather than by a guessed country (#4521
 *   review: before #4488 the lone or primary connection issued these, and the
 *   retire migration turned that connection into the `'*'` default).
 * - `totalGross` / `currency` — read verbatim from `order.totals`.
 * - `taxTreatment` — `order.totals.totalTaxTreatment ?? order.totals.taxTreatment`
 *   (#2829). `totals.taxTreatment` is source-uniform and also governs the
 *   per-line/subtotal net-conversion path (`convertGrossToNet`, the ADR-063
 *   net-sales tax-rate resolution), so a source whose line prices are net but
 *   whose `total` is genuinely gross (PrestaShop, WooCommerce) cannot flip it
 *   without breaking those. `totalTaxTreatment` is the narrower, `total`-only
 *   signal such a source may set instead; every other source leaves it unset
 *   and falls back to `taxTreatment` unchanged. The evaluator itself is what
 *   turns an `exclusive` (or absent) result into the terminal
 *   `net-priced-order` signal; this mapper never re-derives or converts
 *   anything.
 * - `buyerHasTaxId` - read from the order's own buyer tax id (#2599), which
 *   closed the prerequisite ADR-041 decision 5 was waiting on. It stays
 *   `undefined` whenever the source asserted nothing, and is `false` only when
 *   a source positively said the buyer has none: "unknown" and "known to have
 *   no tax id" are different facts, and defaulting the first to `false` would
 *   let a `buyerHasTaxId` rule condition misfire on exactly the orders OL is
 *   honest about not knowing. Still no heuristic inference - no company-name
 *   guessing, no VAT-looking free-text scraping - and the value itself is not
 *   validated here.
 * - `sourceConnectionId` / `paymentMethod` / `buyerWantsInvoice` / `placedAt`
 *   (#4437) - the order's own facts, each left absent when unknown. A system
 *   placeholder source reads as unknown, and a `'unknown'` payment method as
 *   absent, so neither can satisfy a rule condition.
 *
 * @module libs/core/src/invoicing/application/mappers
 * @see docs/architecture/adrs/041-sales-document-routing-policy.md
 */
// Value imports come from the `@openlinker/core/orders/types` cycle-breaker
// sub-barrel, never the main barrel: that one re-exports `OrdersModule`, whose
// own module file value-imports `@openlinker/core/invoicing`, so a value import
// here would close an `invoicing -> orders -> invoicing` CJS load cycle. `Order`
// is type-only and erases, so it may come from either.
import type { Order } from '@openlinker/core/orders';
import { buyerHasTaxId, readBuyerTaxId } from '@openlinker/core/orders/types';
import {
  SALES_DOCUMENT_REST_OF_WORLD_COUNTRY,
  toSalesDocumentSourceConnectionId,
  type SalesDocumentOrderFacts,
} from '@openlinker/core/sales-documents';

/**
 * Build the rule-engine's order-facts projection from `order`.
 *
 * `sourceConnectionId` is required (pass `null` when there is no source) so a
 * caller cannot forget it and silently disable every channel rule.
 */
export function toSalesDocumentOrderFacts(
  order: Order,
  sourceConnectionId: string | null,
): SalesDocumentOrderFacts {
  const country = order.shippingAddress?.country;

  return {
    country:
      country === undefined || country.trim().length === 0 ? SALES_DOCUMENT_REST_OF_WORLD_COUNTRY : country,
    totalGross: order.totals.total,
    currency: order.totals.currency,
    taxTreatment: order.totals.totalTaxTreatment ?? order.totals.taxTreatment,
    // Stays `undefined` when the source asserted nothing — see the module doc
    // comment. Never defaulted to `false`.
    buyerHasTaxId: buyerHasTaxId(readBuyerTaxId(order)),
    sourceConnectionId: toSalesDocumentSourceConnectionId(sourceConnectionId),
    ...(order.paymentMethod !== undefined && order.paymentMethod !== 'unknown'
      ? { paymentMethod: order.paymentMethod }
      : {}),
    ...(order.buyerWantsInvoice !== undefined ? { buyerWantsInvoice: order.buyerWantsInvoice } : {}),
    // #4488: a rule's dates are compared with this instant; the record's own
    // creation stands in when the source reported no placement time.
    placedAt: order.placedAt ?? order.createdAt,
  };
}
