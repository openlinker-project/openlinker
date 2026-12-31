/**
 * Orders — types sub-barrel (cycle-breaker seam).
 *
 * Exports pure, dependency-free constants and types from the orders context
 * WITHOUT pulling in `OrdersModule`. This sub-barrel exists because the main
 * `@openlinker/core/orders` barrel re-exports `OrdersModule`, which imports
 * `InvoicingModule` — so any value-import from the main barrel inside
 * `InvoicingModule` would close a CJS module-load cycle. This seam lets
 * `InvoicingModule` import `PAYMENT_STATUS` safely.
 *
 * Only add exports here when: (a) they are dependency-free leaves (no
 * `@nestjs/common`, no other context imports, no ORM entities), AND (b) there
 * is a concrete consumer inside a context that cannot use the main barrel
 * due to the cycle described above.
 *
 * `Order` (#2155, ADR-041 decision 2) is exported TYPE-ONLY: the router
 * (`@openlinker/core/sales-documents`) takes an `Order` as a caller-supplied
 * VALUE PARAMETER, typed via `import type`, so it depends on `orders` for
 * types alone — never an injected `OrdersModule` token. That is what keeps
 * the candidate `orders -> invoicing -> sales-documents -> orders`
 * three-node cycle from ever existing. `Order`'s own domain-types file
 * (`order.types.ts`) carries one further `import type` from
 * `@openlinker/core/shipping`; both erase at build time, so re-exporting
 * `Order` here adds NO runtime edge beyond `PAYMENT_STATUS`'s existing one.
 *
 * `OrderStatus` / `OrderStatusValues` (#2305, ADR-059) are exported for the
 * `order-lifecycle` vocabulary leaf, which projects its derived phase one-way
 * onto the transport vocabulary via `phaseToOrderStatus`. The leaf satisfies
 * both gate conditions above: `OrderStatusValues` is a dependency-free `as
 * const` leaf, and the leaf cannot use the main `@openlinker/core/orders`
 * barrel without acquiring the very sibling-context value edge ADR-053 forbids
 * it. `phaseToOrderStatus` imports the TYPE only (erasing at build time, so no
 * runtime edge is added); the runtime `OrderStatusValues` array is exported for
 * the leaf's totality spec, which iterates it — specs are walker-exempt.
 *
 * `FulfillmentRollupState` / `FulfillmentRollupStateOrNull` /
 * `OrderRecordStatus` (#2307, ADR-059) are exported TYPE-ONLY for the same
 * leaf, whose pure `deriveOrderLifecyclePhase` takes both as caller-supplied
 * VALUE PARAMETERS and switches exhaustively over them. Both satisfy the gate
 * conditions: each is an `as const`-derived union in a dependency-free
 * domain-types file, and the leaf cannot reach the main `@openlinker/core/orders`
 * barrel without acquiring the sibling-context value edge ADR-053 forbids it.
 * `import type` erases at build time, so no runtime edge is added. Restating
 * the four rollup values and three record statuses inside the leaf was
 * considered and rejected: the SQL `CASE` twin (#2309) must match these
 * vocabularies exactly, and a local copy would make the derivation's
 * `never`-typed default arms — the whole point of which is to fail the build
 * when a value is added here — vacuous.
 *
 * `RefundReason` / `RefundReasonValues` (#2327, ADR-060) are exported for the
 * new `returns` context, whose `ReturnLine.reason` reuses the refund vocabulary
 * VERBATIM so returns-by-reason and refunds-by-reason report on one axis. Both
 * gate conditions hold: `refund-record.types.ts` is a dependency-free `as
 * const` leaf, and `returns` would otherwise have to reach the main
 * `@openlinker/core/orders` barrel — which re-exports `OrdersModule` — to read
 * back a stored reason. The runtime array is exported because the read
 * coercion (`ReturnRepository.toRefundReason`, the `RefundRecordRepository`
 * narrow-or-fallback precedent) iterates it; restating the five values inside
 * `returns` was rejected for the same reason `order-lifecycle` rejected
 * restating `OrderStatusValues` — two sources of truth for one reporting axis
 * is exactly the drift the verbatim reuse exists to prevent.
 *
 * @module libs/core/src/orders/types
 */
export {
  PaymentStatusValues,
  PAYMENT_STATUS,
} from './domain/types/payment-status.types';
export type { PaymentStatus } from './domain/types/payment-status.types';
// Type-only (#3294): a runtime export here needs a registered reason and a concrete
// consumer in `scripts/check-types-sub-barrels.mjs`; add the values when invoicing
// actually value-imports them.
export type { PaymentMethod } from './domain/types/payment-method.types';
// Type-only (#3929): the bundles/gifts work in a sibling context names a gift line
// without reaching the main barrel, which re-exports `OrdersModule`. The value list
// stays on the main barrel until a consumer needs it here.
export type { LineGift, GiftSource, GiftDocumentForm } from './domain/types/incoming-order.types';
export type { Order } from './domain/types/order.types';
export { OrderStatusValues } from './domain/types/order.types';
export type { OrderStatus } from './domain/types/order.types';
export type {
  FulfillmentRollupState,
  FulfillmentRollupStateOrNull,
} from './domain/types/order-fulfillment.types';
export type { OrderRecordStatus } from './domain/types/order-record.types';
export { RefundReasonValues } from './domain/types/refund-record.types';
export type { RefundReason } from './domain/types/refund-record.types';
export type { BuyerTaxId } from './domain/types/buyer-tax-id.types';
export {
  readBuyerTaxId,
  buyerHasTaxId,
  // #3224: the auto-issue gate holds the raw three-state column and must
  // decode it without reaching the main `orders` barrel, which re-exports
  // `OrdersModule` and would close the CJS cycle this sub-barrel exists to
  // break. Dependency-free leaf, same as its two siblings above.
  decodeBuyerTaxIdColumn,
} from './domain/types/buyer-tax-id.types';

/**
 * `CoverageResolutionStatus` (epic #2452) — the `analytics_remediation_runs`
 * ledger's lifecycle reuses this union rather than minting a parallel one, so
 * the ledger and the orders-side detector it reports on cannot drift (see
 * `AnalyticsRemediationRunRepository`). `analytics` has zero outbound edges
 * to sibling core contexts otherwise, and this sub-barrel is what keeps that
 * edge from pulling in `OrdersModule` — the value export is still a real
 * `require()` (the runtime `isCoverageResolutionStatus` guard needs the
 * array), so the `analytics --> orders` edge is narrower than type-only, not
 * absent.
 */
export { CoverageResolutionStatusValues } from './domain/types/coverage-detection.types';
export type { CoverageResolutionStatus } from './domain/types/coverage-detection.types';
// #4739: `mappings` reads the order source's parcel-link declaration and may not
// value-import the main barrel (`orders` value-imports `mappings`).
export { readChannelParcelLink } from './domain/types/channel-parcel-link.types';
export type { ChannelParcelLink } from './domain/types/channel-parcel-link.types';
