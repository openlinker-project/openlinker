/**
 * Return line -> order line resolution (#3171)
 *
 * Answers, for one returned line, WHICH order line it came from — so
 * `ReturnLine.resolvedOrderLineId` can hold the `orderSnapshot.items[].id` the
 * rest of the platform already keys on (`reservations.orderLineId`,
 * `shipment_lines.lineId`, `FulfillmentWorkLine.orderLineId`).
 *
 * Why this exists at all: the credit-note correction path matched disposed
 * return lines against the issued invoice **by product name** — the one axis
 * guaranteed to collide — and then escalated the collision to the operator as
 * an `ambiguous` line with a two-option picker. That question is unanswerable
 * (the operator holds a parcel; `InvoiceLine` carries no id and no SKU, and
 * both candidates carry the same name) and it is manufactured: OpenLinker
 * builds the invoice itself from `order.items` in order, so invoice line N is
 * `order.items[N-1]`, and the return line arrives carrying `sku` and
 * `unitPrice`. Resolving here removes the collision instead of delegating it.
 *
 * Pure by contract: no I/O, no injected dependency, no argument mutation — the
 * shape `return-correction-matching.domain-service.ts` and
 * `evaluateSalesDocumentRules` already hold, and what makes this rule testable
 * against a table of fixtures rather than a database.
 *
 * **It refuses rather than guesses.** `NrWierszaFa` is mandatory in every
 * permitted FA(3) correction method, so a guessed line is an unauditable entry
 * in a document filed with the tax office. An unresolved line is a reported
 * state, never a default.
 *
 * @module libs/core/src/returns/domain/domain-services
 */

/**
 * The subset of an order line this rule needs, supplied by the CALLER.
 *
 * Structurally satisfied by `OrderItem` (`@openlinker/core/orders`), which is
 * how the order's data reaches this context without `returns` importing an
 * orders service — ADR-053's "order data enters as arguments" discipline,
 * applied to a context that would otherwise take a 14-module edge for one read.
 *
 * `sku` is the ONE identity field an order line carries, and it is
 * source-shape-dependent: a shop order line holds a genuine catalogue SKU,
 * while `AllegroOrderSourceAdapter` populates it from the offer id
 * (`sku: lineItem.offer.id`). The `offerId` axis below compares against this
 * SAME field for exactly that reason — on Allegro it IS the offer id.
 */
export interface ResolvableOrderLine {
  /** `orderSnapshot.items[].id` — the value that gets persisted. */
  id: string;
  quantity: number;
  price: number;
  sku?: string;
  /**
   * Already-resolved catalogue identity (#3450) — `OrderItem.productId` /
   * `OrderItem.variantId`, carried through so a successful resolution can
   * denormalize them onto the return line (`resolvedProductId` /
   * `resolvedVariantId`). This is STILL a caller-supplied value, not a
   * catalogue lookup — the rule stays pure. `variantId` is optional because
   * `OrderItem.variantId` itself is optional; a resolution with no variant id
   * is persisted product-only and restock target resolution falls back to sku.
   */
  productId?: string;
  variantId?: string;
}

/**
 * The order lines a return line can be tied to, read straight from an order
 * snapshot's `items`. Lenient on purpose: a line on an order still awaiting a
 * catalogue mapping has no `productId`, and `OrderRecord.orderItems` drops it,
 * yet the tie needs only the line's id, quantity, price and SKU. Without this
 * such a return got no order line, and so no price (#4624).
 */
export function readResolvableOrderLines(items: unknown): ResolvableOrderLine[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): ResolvableOrderLine[] => {
    if (typeof item !== 'object' || item === null) return [];
    const { id, quantity, price, sku, productId, variantId } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || typeof quantity !== 'number' || !Number.isFinite(quantity)) return [];
    if (typeof price !== 'number' || !Number.isFinite(price)) return [];
    return [
      {
        id,
        quantity,
        price,
        ...(typeof sku === 'string' ? { sku } : {}),
        ...(typeof productId === 'string' ? { productId } : {}),
        ...(typeof variantId === 'string' ? { variantId } : {}),
      },
    ];
  });
}

/** The subset of a returned line this rule reads. */
export interface ResolvableReturnLine {
  sku: string | null;
  /**
   * The source's own product/offer identifier for this line — on Allegro,
   * `AllegroCustomerReturnItemWire.offerId` (the return payload carries no
   * SKU at all). Compared against the SAME `ResolvableOrderLine.sku` field
   * the `sku` axis reads, because on that source the order line's `sku` IS
   * the offer id: the two sides are reporting one identifier under two
   * names, not two different identifiers.
   *
   * A distinct field from `sku` rather than folded into it, because a
   * `matchedOn: 'sku'` result would otherwise claim the source reported a
   * SKU it did not — the resolution stays auditable about which axis
   * actually settled it.
   */
  offerId: string | null;
  /**
   * Per-unit price as the source reported it. The tie-breaker, and the field
   * `returns.service.ts` already persists into `rawPayload` and never reads.
   */
  unitPrice: number | null;
}

/**
 * Why a line could not be resolved. A closed vocabulary, because the caller
 * reports these and a free-form string cannot be counted or acted on.
 *
 * No `assertNever` reads this union today — `resolveOrderLinesForReturn`
 * folds every reason into a `Record<string, number>` and only counts and
 * logs it (#3171 review, SUGGESTION 3). That is fine while nothing branches
 * on a specific reason; the day something does, add the exhaustiveness check
 * there rather than assuming a fourth member here would be caught.
 */
export const ReturnOrderLineUnresolvedReasonValues = [
  /** The return line carries neither an identity axis nor a unit price — nothing to match on. */
  'no-axis',
  /** Matched nothing on any available axis. */
  'no-candidate',
  /** Several order lines survived every axis. Never collapsed into a pick. */
  'ambiguous',
] as const;

export type ReturnOrderLineUnresolvedReason =
  (typeof ReturnOrderLineUnresolvedReasonValues)[number];

/** Which axis settled it — carried so the resolution is auditable, not just correct. */
export const ReturnOrderLineMatchAxisValues = [
  'sku',
  'sku+price',
  'offerId',
  'offerId+price',
  'price',
] as const;
export type ReturnOrderLineMatchAxis = (typeof ReturnOrderLineMatchAxisValues)[number];

export type ReturnOrderLineResolution =
  | {
      status: 'resolved';
      orderLineId: string;
      matchedOn: ReturnOrderLineMatchAxis;
      /** Carried straight from the winning `ResolvableOrderLine` (#3450). */
      productId?: string;
      variantId?: string;
    }
  | { status: 'unresolved'; reason: ReturnOrderLineUnresolvedReason };

/**
 * Identifiers are operator- or platform-authored, not prose: trimmed, but NOT
 * case-folded and NOT diacritic-folded. The folding argument that applies to a
 * product name (`normalizeCorrectionLineName`) is about display text; a SKU or
 * offer id that differs in case is a different identifier in every catalogue
 * this platform reads. Shared by the `sku` and `offerId` axes, which is
 * exactly why both compare against `ResolvableOrderLine.sku` — see that
 * field's docblock.
 */
function normalizeIdentifier(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Money compared at minor units, so 189 and 189.00 are the same price. */
function samePrice(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/**
 * Narrow `orderLines` to the ones whose `sku` field equals `identity`
 * (order lines carry only one identity field, `sku`), and break a multi-way
 * tie on the reported unit price. Shared by the `sku` and `offerId` axes,
 * which differ only in which return-line field supplies `identity` and which
 * `ReturnOrderLineMatchAxis` value the answer is stamped with.
 *
 * Falling through to price when NOTHING matches would resolve a line this
 * identity positively excluded — a wrong answer rather than a missing one —
 * so a `no-candidate` here is final for this axis, never a retry onto price.
 */
function resolveByIdentity(
  identity: string,
  orderLines: readonly ResolvableOrderLine[],
  unitPrice: number | null,
  axis: ReturnOrderLineMatchAxis,
  tieBreakAxis: ReturnOrderLineMatchAxis
): ReturnOrderLineResolution {
  // On Erli the source's offer id IS OpenLinker's variant id (the product is published under it) and the
  // order line carries no SKU, so the offerId axis also matches the line's resolved variant. An offer id
  // from any other source never equals an `ol_variant_*` id, so this adds no false match there.
  const matches = orderLines.filter(
    (candidate) =>
      normalizeIdentifier(candidate.sku) === identity ||
      (axis === 'offerId' && normalizeIdentifier(candidate.variantId) === identity)
  );

  if (matches.length === 1) {
    return {
      status: 'resolved',
      orderLineId: matches[0].id,
      matchedOn: axis,
      productId: matches[0].productId,
      variantId: matches[0].variantId,
    };
  }

  if (matches.length > 1) {
    if (unitPrice === null) {
      return { status: 'unresolved', reason: 'ambiguous' };
    }
    const byPrice = matches.filter((candidate) => samePrice(candidate.price, unitPrice));
    return byPrice.length === 1
      ? {
          status: 'resolved',
          orderLineId: byPrice[0].id,
          matchedOn: tieBreakAxis,
          productId: byPrice[0].productId,
          variantId: byPrice[0].variantId,
        }
      : { status: 'unresolved', reason: byPrice.length === 0 ? 'no-candidate' : 'ambiguous' };
  }

  return { status: 'unresolved', reason: 'no-candidate' };
}

/**
 * Resolve one returned line to at most one order line.
 *
 * Axis order is strongest-first, and each axis only ever NARROWS the survivors
 * from the previous one — so a price match can settle a same-identity tie
 * without ever being able to select a line that identity already excluded.
 *
 * 1. **SKU**, exact after trim. One survivor ⇒ resolved.
 * 2. **Unit price**, as the tie-break among same-SKU survivors. This is exactly
 *    the duplicate-line case the picker existed for.
 * 3. **Offer id** (only when the line carries no SKU), matched against the
 *    same `ResolvableOrderLine.sku` field — the identifier Allegro's return
 *    payload actually reports (see `ResolvableReturnLine.offerId`).
 * 4. **Offer-id + unit price**, the offer-id tie-break, mirroring (2).
 * 5. Price alone, when the return line carries neither a SKU nor an offer id.
 *
 * Product NAME is deliberately not an axis: its collisions are what this rule
 * exists to remove, and reintroducing it as a fallback would reintroduce the
 * ambiguity one layer down.
 */
export function resolveReturnLineOrderLine(
  line: ResolvableReturnLine,
  orderLines: readonly ResolvableOrderLine[]
): ReturnOrderLineResolution {
  const sku = normalizeIdentifier(line.sku);
  const offerId = normalizeIdentifier(line.offerId);
  const unitPrice =
    typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : null;

  if (sku !== null) {
    return resolveByIdentity(sku, orderLines, unitPrice, 'sku', 'sku+price');
  }

  if (offerId !== null) {
    return resolveByIdentity(offerId, orderLines, unitPrice, 'offerId', 'offerId+price');
  }

  // Neither identity axis is present. Without a price either there is no
  // axis at all — narrowing here rather than up front is what keeps the
  // price branch cast-free.
  if (unitPrice === null) {
    return { status: 'unresolved', reason: 'no-axis' };
  }

  const byPrice = orderLines.filter((candidate) => samePrice(candidate.price, unitPrice));
  if (byPrice.length === 1) {
    return {
      status: 'resolved',
      orderLineId: byPrice[0].id,
      matchedOn: 'price',
      productId: byPrice[0].productId,
      variantId: byPrice[0].variantId,
    };
  }
  return { status: 'unresolved', reason: byPrice.length === 0 ? 'no-candidate' : 'ambiguous' };
}

/**
 * A SUGGESTION for a return line whose automatic resolution stayed ambiguous
 * (#3933): the same offer appears on several order lines, typically because one
 * of them sits inside an offer-bundle discount. The automatic pass refuses to
 * guess; this proposes one candidate and says on what basis, and the operator
 * confirms it. Nothing here writes.
 *
 * Basis, in order: the candidate whose price equals the price the source
 * reported for the return line (`price-match`, only when exactly one does), else
 * the candidate with the highest unit price (`highest-price`, the line a full
 * price return is most likely to belong to; labelled as a guess).
 */
export interface ReturnOrderLineSuggestion {
  candidates: ResolvableOrderLine[];
  suggestedOrderLineId: string | null;
  basis: 'price-match' | 'highest-price' | null;
}

export function suggestReturnLineOrderLine(
  line: ResolvableReturnLine,
  orderLines: readonly ResolvableOrderLine[]
): ReturnOrderLineSuggestion {
  const identity = normalizeIdentifier(line.sku) ?? normalizeIdentifier(line.offerId);
  const candidates =
    identity === null
      ? []
      : orderLines.filter((candidate) => normalizeIdentifier(candidate.sku) === identity);
  if (candidates.length < 2) {
    return { candidates: [...candidates], suggestedOrderLineId: null, basis: null };
  }

  const unitPrice =
    typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : null;
  if (unitPrice !== null) {
    const byPrice = candidates.filter((candidate) => samePrice(candidate.price, unitPrice));
    if (byPrice.length === 1) {
      return {
        candidates: [...candidates],
        suggestedOrderLineId: byPrice[0].id,
        basis: 'price-match',
      };
    }
  }

  const highest = candidates.reduce((best, candidate) =>
    candidate.price > best.price ? candidate : best
  );
  return { candidates: [...candidates], suggestedOrderLineId: highest.id, basis: 'highest-price' };
}
