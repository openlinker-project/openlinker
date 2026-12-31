/**
 * Order Record Types
 *
 * Type definitions for order record read operations. Defines filters,
 * pagination, and paginated result types for querying order records.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { OrderRecord } from '../entities/order-record.entity';
import type { SlaState } from './order-sla.types';
import type { FulfillmentRollupState } from './order-fulfillment.types';
import type { DisplayStatusKind } from './display-status.types';
import type { PaymentStatus } from './payment-status.types';
import type { HoldReason, OrderLifecyclePhase } from '@openlinker/core/order-lifecycle';
import type { AuthorityAttentionReason } from '@openlinker/core/fulfillment-authority';

/**
 * Per-destination sync status values (#2284).
 *
 * The single source of truth for the vocabulary: the persisted jsonb payload
 * (`OrderSyncStatus` / `SyncAttempt`, `OrderSyncStatusJson` / `SyncAttemptJson`),
 * the `/orders` query filter, and the response DTO all type off this one const —
 * so the persisted set and the queryable set can never drift.
 *
 * `'skipped_cancelled'` (#2284) is **terminal**: the source cancelled the order
 * before any destination order existed, so provisioning was deliberately
 * withheld. It is never retried (`OrderDestinationRetryService` retries only
 * `'failed'`) and must never read as a failure — nothing went wrong. Two
 * consequences of typing the query filter off the same const, both intended:
 * the response DTO widens with no edit, and `GET /orders?syncStatus=…`
 * legitimately accepts the new value.
 *
 * Health partitioning is deliberately unchanged: a cancelled-and-skipped order
 * falls into the residual `awaiting_dispatch` bucket. A dedicated bucket needs
 * the SQL twin plus the FE KPI cards and is out of scope for #2284.
 *
 * `'skipped_unmapped'` (#4455) is NOT terminal: the destination has no mapping
 * for any of the order's lines, so it cannot create the order and none was
 * attempted. Coverage is re-checked on every sync of the order, but mapping or
 * publishing a product starts no such sync: the order is picked up again only
 * when the source order changes, or when the operator uses "Check again"
 * (`OrderDestinationRetryService` accepts `'skipped_unmapped'` as well as
 * `'failed'`). Like `'skipped_cancelled'` it is never a failure.
 */
export const OrderSyncStatusFilterValues = [
  'pending',
  'syncing',
  'synced',
  'failed',
  'skipped_cancelled',
  'skipped_unmapped',
] as const;

/**
 * Sync status filter type
 */
export type OrderSyncStatusFilter = (typeof OrderSyncStatusFilterValues)[number];

/**
 * Record status values — tracks whether all item refs have been resolved.
 *
 * `'source_deleted'` (#1689): at least one item ref failed resolution because
 * the mapped variant is `isStale` — deleted at its master (#1599). Distinct
 * from `'awaiting_mapping'` (an ordinary "not synced yet" gap that resolves
 * itself once the mapping lands): a deleted source item never resolves on its
 * own.
 */
export const OrderRecordStatusValues = ['ready', 'awaiting_mapping', 'source_deleted'] as const;

/**
 * Record status type
 */
export type OrderRecordStatus = (typeof OrderRecordStatusValues)[number];

/**
 * Derived order-health buckets (#929).
 *
 * A single operator-facing classification reconciling `recordStatus` with the
 * per-destination `syncStatus[]`. The four buckets **partition** the order set
 * (every record maps to exactly one) so the list KPI cards sum to the total —
 * fixing the prior bug where empty-`syncStatus[]` and `awaiting_mapping` orders
 * fell into no bucket.
 *
 * CANONICAL PRECEDENCE (highest wins) — this comment is the single source of
 * truth; the FE `deriveOrderHealth` helper and the SQL in
 * `OrderRecordRepository.countByHealth` / `applyHealthFilter` must both encode
 * exactly this order:
 *   1. `source_deleted`   — `recordStatus = 'source_deleted'` (permanently
 *                            unresolvable — the source item was deleted at
 *                            its master, #1689)
 *   2. `awaiting_mapping`  — `recordStatus = 'awaiting_mapping'` (can't sync yet)
 *   3. `needs_attention`   — not awaiting_mapping/source_deleted AND any destination `failed`
 *   4. `synced`            — not awaiting_mapping/source_deleted, no failed, AND
 *                            (any `synced`, OR - #3482 - OpenLinker handles the
 *                            order itself (a live pack-bench work) and it has
 *                            shipped: `fulfillmentState` dispatched / delivered)
 *   5. `awaiting_dispatch` — the residual: everything else (no failed, no
 *                            synced: empty `syncStatus[]` / pending / syncing,
 *                            and a handled order still on the bench)
 *
 * Buckets 3–5 gate on `NOT awaiting_mapping AND NOT source_deleted` (not
 * `recordStatus = 'ready'`) so the five remain a complete partition for ANY
 * `recordStatus` value — a future status can't silently leave rows uncounted
 * and break the cards' sum-to-total.
 */
export const OrderHealthValues = [
  'source_deleted',
  'awaiting_mapping',
  'needs_attention',
  'synced',
  'awaiting_dispatch',
] as const;

/**
 * Derived order-health type
 */
export type OrderHealth = (typeof OrderHealthValues)[number];

/**
 * Aggregate count of order records per derived health bucket (#929).
 * `total` equals the sum of the four buckets for the same filter scope.
 */
export interface OrderHealthSummary {
  total: number;
  sourceDeleted: number;
  awaitingMapping: number;
  needsAttention: number;
  synced: number;
  awaitingDispatch: number;
  /**
   * Orders with a persisted sales-document block (#2100). ORTHOGONAL to the five
   * buckets above and DELIBERATELY NOT part of the partition: an invoicing block
   * says nothing about sync health, so a blocked order is also counted in exactly
   * one of the five (it is typically `synced`). `total` therefore still equals the
   * sum of the FIVE buckets, and this count must never be added to them.
   *
   * It rides on this summary rather than a sixth `OrderHealth` value because
   * `deriveOrderHealth` returns exactly one bucket per order and its SQL twins
   * partition the set — a sixth value would either double-count or hide a sync
   * failure behind an invoicing one.
   */
  salesDocumentBlocked: number;

  /**
   * #2703 / #2704 - orders whose routing decision narrowed the destination
   * fan-out in a way that needs attention. ORTHOGONAL to the five health
   * buckets and NOT part of the partition, exactly like `salesDocumentBlocked`
   * above: such an order is also counted in one of them, so this number must
   * never be added to their sum.
   *
   * Counts the ATTENTION-WORTHY subset only - a deliberate
   * `'routed-to-no-destination'` decision is rendered as a neutral per-order
   * badge and never aggregated here.
   */
  destinationRoutingBlocked: number;
  /**
   * #3482 - orders OpenLinker holds because of a fact about the order or the
   * stock (`WaitingFulfillmentBlockReasonValues`: out of stock, no address,
   * routing error). ORTHOGONAL to the health partition, like its neighbours.
   */
  waitingInOpenLinker: number;
  /** When the oldest of those orders started waiting, or `null` when none waits. */
  waitingInOpenLinkerOldestAt: Date | null;
  /**
   * #3482 - orders with a live pack-bench work whose box is not shut yet
   * (To pack or Packing). ORTHOGONAL to the health partition.
   */
  onPackBench: number;
  /**
   * Orders where the shop and the channel named DIFFERENT tax rates (#2254).
   *
   * Its OWN count, not part of `salesDocumentBlocked`. A conflict does not stop
   * the invoice, so an order can be in conflict and perfectly healthy - and
   * folding it into the blocked count would print one number twice on the same
   * screen while making its badge unreachable (epic F1).
   */
  taxRateConflict: number;
  /**
   * Orders carrying at least one COUNTED OMS inert state (#2352/#2353).
   *
   * A THIRD orthogonal axis, beside `salesDocumentBlocked` and
   * `taxRateConflict` and never inside either: an order can be invoicing-blocked
   * AND short on stock, and printing one number under two labels is exactly what
   * the separate fields avoid. Like both of those it deliberately carries no
   * `notMappingOrDeleted` guard, so it is counted here AND in whichever health
   * bucket the order belongs to - `total` still equals the sum of the five
   * buckets.
   *
   * The ORDER half only. Return-scoped states (RB-L, OR-P) are counted on the
   * returns side; a surface wanting both adds them.
   */
  omsAttention: number;
  /**
   * Orders where a shop still shows the order unpaid and OpenLinker gave up
   * sending the payment (#3963). Its own axis, never a health bucket - the
   * same shape as `salesDocumentBlocked`.
   */
  paymentNotSent: number;
  /**
   * When the OLDEST still-held order was held (#2254), or `null` when nothing
   * is held. Lets the blocked chip carry an age inside its label rather than
   * adding a third dotted badge to a row that already has two SLA badges.
   */
  salesDocumentBlockedOldestAt: Date | null;
  /**
   * Orders whose sales document is issued ONLY on request — the
   * `'trigger-model-manual'` gate reason (#2554). Its OWN count, deliberately
   * NOT part of `salesDocumentBlocked`: manual is `parseTriggerModel`'s
   * default, so on a manual install every uninvoiced order carries it, and
   * folding it into the blocked count would put a large red number on a
   * healthy install (ADR-041 §54 — the exact regression the attention-reason
   * subset exists to prevent). Reported neutrally so the operator can see the
   * queue without reading it as a problem.
   */
  salesDocumentIssuedOnRequest: number;
  /**
   * #4025 - orders with an open return. Built from the SAME id list the
   * `hasOpenReturn` list filter uses (`OrderHealthSummaryFilters.openReturnOrderIds`,
   * resolved by the caller because `orders` may not import `returns`), so the
   * count and the rows it reveals cannot disagree. 0 when no list was supplied.
   */
  openReturn: number;
  /** #4025 - orders with a buyer note an operator can act on (the `hasBuyerNote` filter's predicate). */
  hasBuyerNote: number;
  /** #3608 - orders with an unread buyer message (the `hasUnreadBuyerMessages` filter's predicate). Never a health bucket (D22). */
  hasUnreadBuyerMessages: number;
  /** #3935 - orders carrying a gift line (the `withGift` filter's predicate). Orthogonal to the health partition. */
  withGift: number;
  /** #3935 - orders carrying a bundle (the `withBundle` filter's predicate). Orthogonal to the health partition. */
  withBundle: number;
  /** #3935 - orders whose promotion gift was not added (ids resolved by the caller). 0 when no list was supplied. */
  giftNotAdded: number;
  /** #3935 - orders with a gift line that the shop refused (a failed destination sync). */
  giftShopRejected: number;
  /**
   * #4025 - orders with a ship-by deadline inside the next 24 hours or already
   * past (the `dueBefore` list filter's predicate, evaluated at now + 24 h).
   */
  dueWithin24h: number;
  /**
   * #4025 - order count per source connection id. Counted with every summary
   * scope applied EXCEPT `sourceConnectionId` itself, so the Source filter can
   * show a number beside each option while one of them is selected.
   * Connections with no orders in scope are absent, never `0`.
   */
  bySource: Record<string, number>;
  /**
   * #3597 - orders with an open hold, per `HoldReason`. The `hold` list filter's
   * predicate. A reason holding no order is absent, never `0`.
   */
  byHoldReason: Record<string, number>;
  /** #4025 - the three "Needs a look" group totals. */
  attention: OrderAttentionSummary;
}

/**
 * The three "Needs a look" group totals on the orders list (#4025, #4026).
 *
 * Each is the number of DISTINCT orders matching ANY filter in its group - a
 * union, which is why it lives here and not in the browser: summing the
 * per-filter counts would count an order that is both overdue and due within
 * 24 h twice. Every member predicate is the one its own list filter uses.
 */
export interface OrderAttentionSummary {
  /** SLA overdue OR SLA at risk OR ship-by within 24 h (`dueBefore`). */
  lateToShip: number;
  /** Sales document blocked OR OpenLinker stopped OR routing blocked OR waiting in OpenLinker OR tax rate conflict. */
  stuck: number;
  /** On pack bench OR buyer note OR open return. */
  toHandle: number;
}

/**
 * "Value stuck in failed syncs" — the needs-attention aggregate (#1983) over
 * the same `HAS_FAILED` bucket `countByHealth` already partitions on. Reports
 * both the count and the summed order value so an operator can judge urgency
 * by money, not just by ticket count. `mixedCurrency` is `true` when the
 * failed orders span more than one currency — the sum is currency-naive in
 * that case, and the caller should say so rather than presenting a single
 * misleadingly-precise total.
 */
export interface FailedSyncValueSummary {
  count: number;
  totalValue: number;
  mixedCurrency: boolean;
  oldestFailedAt: Date | null;
}

/**
 * Filter scope for the health-summary count (#929). A deliberate subset of
 * `OrderRecordFilters` — it intentionally omits `health` (and the sync-status /
 * destination JSONB filters) so the aggregate can't be self-filtered into a
 * contradiction (counting all buckets while filtering to one).
 */
export interface OrderHealthSummaryFilters {
  /** #4289: same default as the list - hidden orders are excluded unless `true`. */
  hidden?: boolean;
  sourceConnectionId?: string;
  /** Orders of every account of this sales space (ADR-093). */
  salesSpaceId?: string;
  customerId?: string;
  createdFrom?: Date;
  createdTo?: Date;
  /**
   * Cancellation scope (#2306). The summary twin of `OrderRecordFilters.cancelled`
   * — omitted means unscoped (byte-identical to pre-#2306 behaviour), `false`
   * means `cancelledAt IS NULL`, `true` means `cancelledAt IS NOT NULL`.
   *
   * Honoured by `countBySla` ONLY. A cancelled order that never shipped still
   * satisfies the `NOT_SHIPPED` guard, so without this scope its past deadline
   * counts as `overdue` — the dispatch-risk surface passes `cancelled: false` to
   * both the list read and this summary so rows and counts agree by construction.
   * `countByHealth` deliberately ignores it: health is an orthogonal axis and
   * silently re-scoping it would move numbers on surfaces not in scope here.
   */
  cancelled?: boolean;
  /**
   * #4025 - internal ids of orders with an open return, resolved by the caller
   * from the `returns` context exactly as for `OrderRecordFilters.openReturnOrderIds`.
   * NOT a scope: it only feeds `countByHealth`'s `openReturn` and
   * `attention.toHandle` counts, so omitting it reports both without the open
   * returns rather than narrowing anything.
   */
  openReturnOrderIds?: string[];
  /**
   * #3935 - internal ids of orders whose gift was not added and nobody handled
   * it, resolved by the caller from the promotions context. Feeds only the
   * `giftNotAdded` count; omitted means the count is unknown and is left out.
   */
  giftNotAddedOrderIds?: string[];
}

/**
 * Aggregate count of order records per derived lifecycle phase (#2309,
 * ADR-059). One field per `OrderLifecyclePhaseValues` member, in that
 * vocabulary's own precedence order.
 *
 * **`total` equals the sum of the nine buckets, by construction** — unlike
 * `OrderHealthSummary`, whose bucket predicates are hand-composed, every bucket
 * here tests the SAME single `CASE` expression for equality with a different
 * phase, so no row can be counted twice or missed.
 *
 * **Three buckets are structurally zero in Wave 1a.** `vendor_authoritative`
 * has no producer until posture-B columns land (Wave 4), and `held` /
 * `amending` have no persisted source until Wave 2 — their SQL arms are
 * documented `FALSE` placeholders, so a count of 0 is a correct report about a
 * fact OL does not yet record, not a bug.
 *
 * Scope reuses `OrderHealthSummaryFilters`, whose `cancelled` arm this summary
 * deliberately IGNORES — see `countByLifecyclePhase`.
 */
export interface OrderLifecyclePhaseSummary {
  total: number;
  cancelled: number;
  vendorAuthoritative: number;
  delivered: number;
  inTransit: number;
  fulfillmentFailed: number;
  held: number;
  amending: number;
  blocked: number;
  ready: number;
}

/**
 * Order record filters for list queries
 */
export interface OrderRecordFilters {
  sourceConnectionId?: string;
  /** Orders of every account of this sales space (ADR-093). */
  salesSpaceId?: string;
  syncStatus?: OrderSyncStatusFilter;
  customerId?: string;
  createdFrom?: Date;
  createdTo?: Date;
  recordStatus?: OrderRecordStatus;
  /**
   * Filter to a single derived health bucket (#929). Translated to a SQL
   * predicate by `OrderRecordRepository.applyHealthFilter` using the canonical
   * precedence documented on {@link OrderHealthValues}. Used by the list page's
   * clickable status segments.
   */
  health?: OrderHealth;
  /** The status the row shows (#4664). Composes with every other filter. */
  displayStatus?: DisplayStatusKind;
  /**
   * Match records whose `syncStatus[]` contains an entry for this destination
   * connection (#834). JSONB containment — same idiom as the existing
   * `syncStatus` enum filter. Consumed by the shipping context's branch-1
   * status-sync service to enumerate "OL Orders mirrored to this destination".
   */
  destinationConnectionId?: string;
  /**
   * Inclusive lower bound on `updatedAt` (#834). Bounds the branch-1 scan
   * window — records that haven't been re-touched in `updatedSince` aren't
   * worth re-checking the destination OMP for. Note: `updatedAt` shifts on
   * every `updateSyncStatus` call, so a record that re-syncs stays in the
   * window even if it's been around for months.
   */
  updatedSince?: Date;
  /**
   * Dispatch-SLA "breaching / overdue" filter (#927): keep only records with a
   * known ship-by deadline at or before this instant (`dispatchByAt IS NOT NULL
   * AND dispatchByAt <= dueBefore`). The list passes `now` (overdue) or
   * `now + window` (breaching soon); records without a deadline are excluded.
   */
  dueBefore?: Date;
  /**
   * Ship-by SLA bucket filter (#1108). Encodes the {@link SlaState} rule in SQL
   * (incl. the "cleared once shipped" guard via `fulfillmentState`), evaluated
   * against the repository's server `now`. Matches the badge the FE renders from
   * the response `slaState` (single source of truth).
   */
  slaState?: SlaState;
  /**
   * Fulfillment-rollup filter (#1108). NULL column ≡ `not-shipped`, so the
   * `not-shipped` filter also matches rows with no stored value.
   */
  fulfillmentState?: FulfillmentRollupState;
  /**
   * Cancellation filter (#1984). Maps directly to `cancelledAt IS [NOT] NULL`
   * — `true` keeps only cancelled orders, `false` excludes them. Queryable
   * without parsing `orderSnapshot`; not yet wired into any HTTP query param
   * or FE control — that is the aggregate endpoints' job (#1987/#1988).
   */
  cancelled?: boolean;
  /**
   * Sales-document block filter (#2100). `true` keeps only orders carrying an
   * ATTENTION-WORTHY block, `false` keeps only the rest; omitted does not filter.
   *
   * "Attention-worthy" is `SalesDocumentAttentionReasonValues`, i.e. every reason
   * EXCEPT `'trigger-model-manual'` — so `true` deliberately does **not** return
   * manual-only orders even though OpenLinker did decline to invoice them, and
   * `false` includes them. That is the same subset the `salesDocumentBlocked`
   * count reports, so the chip's number always matches the rows the filter yields;
   * a filter that returned more than its own count would be worse than one that
   * omits a deliberate operator setting. The per-order badge still renders manual.
   *
   * An INDEPENDENT axis, not an `OrderHealth` value: a blocked order still sits
   * in exactly one health bucket, so this filter composes with `health` rather
   * than competing with it (an operator can ask for "synced AND invoicing
   * blocked", which is the most common shape of the problem).
   */
  salesDocumentBlocked?: boolean;
  /**
   * #2703 / #2704 - orders whose destination fan-out a routing decision narrowed
   * in a way that needs attention. An INDEPENDENT axis, ANDed with `health`
   * rather than folded into it: such an order is usually also `needs_attention`
   * (its sync failed), so folding would hide one behind the other.
   *
   * `true` keeps only orders carrying an attention-worthy reason, `false` only
   * the rest, omitted does not filter. Attention-worthy EXCLUDES
   * `'routed-to-no-destination'` - a working router deciding an order goes
   * nowhere is a decision rather than a fault - so `true` does not return those
   * and `false` does. Same subset the `destinationRoutingBlocked` count reports,
   * so the chip's number and its rows always agree.
   */
  destinationRoutingBlocked?: boolean;
  /**
   * #3482 - orders OpenLinker holds as waiting (the same subset the
   * `waitingInOpenLinker` count reports). `true` keeps them, `false` the rest,
   * omitted does not filter. ANDed with every other axis, never folded into
   * `health`.
   */
  waitingInOpenLinker?: boolean;
  /**
   * #3482 - orders with a live pack-bench work whose box is not shut yet (the
   * `onPackBench` count). Not `packed` (#2997), which reads `packedAt`.
   */
  onPackBench?: boolean;
  /**
   * Derived lifecycle-phase filter (#2309, ADR-059). Translated to a SQL
   * predicate by `OrderRecordRepository.applyLifecyclePhaseFilter`, which tests
   * the ONE `CASE` expression the phase count also tests — so the chip's number
   * and the rows it yields agree by construction.
   *
   * The SQL is the **twin** of the pure `deriveOrderLifecyclePhase` (#2307),
   * which stays authoritative per row and is what the response `lifecyclePhase`
   * carries. Unlike `slaState`, the phase is CLOCK-FREE (ADR-059), so the row
   * value and this filter can never disagree by milliseconds.
   *
   * A SECOND ORTHOGONAL PARTITION beside `health`, never a sixth health bucket
   * (the #2100 trap): a held order is usually also `synced`, so this filter
   * composes with `health` rather than competing with it.
   */
  lifecyclePhase?: OrderLifecyclePhase;
  /**
   * Restrict to orders where the shop and the channel named different tax rates
   * (#2254). `undefined` means "don't filter".
   *
   * A separate axis from `salesDocumentBlocked`, and it has to be: the rows it
   * finds are usually INVOICED, which is exactly why they are invisible in
   * every other view.
   */
  taxRateConflict?: boolean;
  /**
   * Restrict to orders carrying at least one COUNTED OMS inert state
   * (#2352/#2353). `undefined` means "don't filter"; both `true` and `false`
   * are meaningful predicates.
   *
   * **Not the `needs_attention` HEALTH bucket.** That bucket is a member of a
   * partition and means a sync failure; this is an orthogonal axis over the
   * `omsAttention` jsonb and means OpenLinker stopped deciding something. The
   * two populations overlap freely and neither implies the other - which is why
   * this is ANDed with `health` rather than folded into it (the #2100 trap).
   *
   * A reason this build does not recognise never matches, because the predicate
   * is an explicit list built from `AuthorityAttentionCountedReasonValues`
   * rather than "the column is not empty" (spec §4.4 S2-5).
   */
  omsAttention?: boolean;
  /**
   * "With a gift" filter (#3940). `true` keeps orders that carry at least one gift
   * line: one the channel or the shop sent (`gift` on a channel line) or one an
   * OpenLinker rule or an operator added (`orderEdits.addedLines`, gifts only).
   * `false` keeps the rest, absent does not filter. A plain jsonb test over the
   * two columns, ANDed with every other axis; not a health bucket.
   */
  withGift?: boolean;
  /** "With a bundle" filter (#3935): orders that froze a bundle definition at ingestion. */
  withBundle?: boolean;
  /** "Gift not added" filter (#3935): ids of such orders resolved by the caller; `true` keeps only them. */
  giftNotAdded?: boolean;
  giftNotAddedOrderIds?: string[];
  /** "Shop rejected the gift" filter (#3935): an order with a gift line whose destination sync failed. */
  giftShopRejected?: boolean;
  /**
   * Restrict to orders carrying an attention entry with exactly this reason
   * (#3961 - the "Changed by the shop" filter). Composes with `omsAttention`;
   * `undefined` means "don't filter".
   */
  omsAttentionReason?: AuthorityAttentionReason;
  /**
   * Restrict to orders where a shop still shows the order unpaid and
   * OpenLinker gave up sending the payment (#3963). ANDed with `health`, never
   * folded into it. Reads the denormalised `paymentWritebackProblem` flag.
   */
  paymentNotSent?: boolean;
  /**
   * Restrict to orders whose effective payment state is one of these (#4440).
   * Cash on delivery follows `isCashOnDeliveryOrder`: `cod` also matches an
   * order whose `paymentMethod` is `cash_on_delivery`. An order whose source
   * reported no payment state matches no value. `undefined` or empty means
   * "don't filter".
   */
  paymentStatus?: readonly PaymentStatus[];
  /**
   * Restrict to orders whose OPEN hold carries this reason (#2342).
   * `undefined` means "don't filter".
   *
   * Reads `order_records.activeHoldReason`, #2340's denormalised projection —
   * the same column the lifecycle `CASE`'s `held` arm already tests. That is
   * legitimate here for the same reason it is there: a filter is a display
   * query over a display cache with an hourly repair window, never a gate.
   * Whether an order is really held is decided against `order_holds`, which is
   * what `OrderHoldService` does on both write paths.
   *
   * A REASON axis, deliberately not a boolean: `lifecyclePhase: 'held'` already
   * answers "is it held", so a boolean here would be the same predicate twice.
   * ANDed with every other axis, like its neighbours.
   */
  activeHoldReason?: HoldReason;
  /**
   * "Is it packed" filter (#2997, #2072's missing acceptance criterion).
   * `true` -> `packedAt IS NOT NULL`, `false` -> `packedAt IS NULL`, absent ->
   * no arm. ANDed with `health`, never folded into it — `OrderHealthValues` is
   * a documented partition summing to the KPI cards, and packed is orthogonal
   * (an order is routinely packed AND `needs_attention`), the same rule
   * `salesDocumentBlocked` and `taxRateConflict` already follow.
   */
  packed?: boolean;
  /**
   * "Has a buyer note" filter (#3538). `true` -> `hasBuyerNote = true` AND
   * `recordStatus = 'ready'` (N-20), `false` -> `hasBuyerNote = false`, absent -> no arm. A plain indexed boolean test
   * over a denormalized column; ANDed with every other axis.
   */
  hasBuyerNote?: boolean;
  /**
   * "Has an unread buyer message" filter (#3608). `true` -> `unreadBuyerMessages > 0`,
   * `false` -> `= 0`, absent -> no arm. Separate from health (D22).
   */
  hasUnreadBuyerMessages?: boolean;
  /**
   * Buyer data retention (#4289). Absent or `false` -> only orders that are NOT
   * hidden (the default list); `true` -> only hidden ones. A hidden order is
   * out of lists and search but is never deleted, and a direct read by id still
   * returns it.
   */
  hidden?: boolean;
  /**
   * Free-text search (#3527). Matches order number, buyer name, buyer email
   * and any line SKU via the denormalized, diacritic-folded `searchText`
   * column (GIN trigram index). `undefined` means "don't filter"; a query
   * that normalizes to nothing (blank, or stripped entirely by diacritic
   * folding) is treated the same way rather than as "match nothing".
   */
  search?: string;
  /**
   * Internal order ids to ADDITIONALLY match when `search` is set (#3528).
   * ORed with `search`'s `searchText LIKE` predicate — never ANDed, and never
   * applied when `search` itself is absent, since there is then nothing to
   * widen. Populated by the caller (the orders interface layer) from a
   * tracking-number lookup against the shipping context, which `orders` may
   * not import directly — see `docs/architecture-overview.md § Cross-context
   * dependencies in core` ("shipping" already depends on "orders").
   */
  searchTrackingOrderIds?: string[];
  /**
   * "Has an open return" filter (#2998). `true` restricts to orders whose
   * internal id appears in `openReturnOrderIds`; `false` excludes them;
   * `undefined` means "don't filter". `openReturnOrderIds` is the id list the
   * caller (the orders interface layer) resolved from `IReturnsService.
   * listOpenReturnOrderIds()` BEFORE this filter runs — `orders` may not
   * import `returns`, mirroring the tracking-number composition above. An
   * EMPTY array is a legitimate "no orders currently have one", not "don't
   * filter" — the caller supplies it whenever `hasOpenReturn` is set.
   *
   * ANDed with `health` like every other axis on this filter object, never a
   * sixth `OrderHealthValues` member — the #2100 trap.
   */
  hasOpenReturn?: boolean;
  openReturnOrderIds?: string[];
  /**
   * Tag filter (#3532, D34). `tagId` restricts to orders carrying that one
   * tag; `untagged: true` restricts to orders carrying NONE (the "No tags"
   * picker option). The two are mutually exclusive by convention — a caller
   * sends one or the other, never both. `order_tags`/`order_tag_assignments`
   * live in THIS context, so this is a plain same-context SQL join, unlike
   * the tracking-number / open-return axes above.
   */
  tagId?: string;
  untagged?: boolean;
  /**
   * Order-placement date range (#3534, D35) — filters `placedAt`, the
   * buyer's true order time, as OPPOSED to `createdFrom`/`createdTo` which
   * filter `createdAt` (when OpenLinker received the order). Added for the
   * export feature, whose default date field is `placedAt` while the list's
   * own filter stays `createdAt` (unchanged, D35's own "backend gaps" note:
   * "the list filters by createdAt... while accounting wants placedAt").
   * An order with no `placedAt` (a source that reports none) never matches
   * either bound.
   */
  placedFrom?: Date;
  placedTo?: Date;
  /**
   * Result ordering (#927/#944/#1108). Maps to a SQL `ORDER BY` by
   * `OrderRecordRepository.applySort`. `dispatchBy` (ship-by deadline, NULLs
   * last) is the list's triage default; the JSONB-derived keys (`customer`,
   * `items`, `status`, `total`) back the clickable sortable columns (#944);
   * `fulfillment` orders by the rollup ordinal (#1108).
   */
  sort?: OrderRecordSort;
  /**
   * Sort direction for `sort` (#944). Defaults per-key in `applySort` when
   * absent (the FE supplies an explicit direction once a header is clicked).
   */
  dir?: OrderRecordSortDirection;
}

/**
 * Sort fields for order-record list queries (#927, extended #944).
 *
 * - `createdAt` / `dispatchBy` — top-level timestamp columns.
 * - `placedAt` (#4025) — when the BUYER placed the order, as the source reports
 *   it. Distinct from `createdAt`, which is when OpenLinker first stored the
 *   record: after an import of older orders the two differ by days, so "newest
 *   first" by `createdAt` puts the import on top. A source that reports no
 *   placement time (WooCommerce) leaves it NULL, and NULLs sort LAST in both
 *   directions so an unknown date never jumps to the top of the list.
 * - `customer` / `items` / `status` / `total` / `payment` — derived from
 *   `orderSnapshot` JSONB (and the health `CASE` for `status`); back the
 *   sortable table columns.
 */
export const OrderRecordSortValues = [
  'createdAt',
  'placedAt',
  'dispatchBy',
  'customer',
  'items',
  'status',
  'total',
  'fulfillment',
  'payment',
] as const;
export type OrderRecordSort = (typeof OrderRecordSortValues)[number];

/**
 * Sort direction for order-record list queries (#944).
 */
export const OrderRecordSortDirectionValues = ['asc', 'desc'] as const;
export type OrderRecordSortDirection = (typeof OrderRecordSortDirectionValues)[number];

/**
 * Pagination parameters for order record queries.
 */
export interface OrderRecordPagination {
  limit: number;
  offset: number;
}

/**
 * Paginated order records result
 */
export interface PaginatedOrderRecords {
  items: OrderRecord[];
  total: number;
}

/**
 * What a caller SAYS about `order_records.salesDocumentMatchedRuleId` when it
 * writes the sales-document block (#3186 review).
 *
 * The block and the matched rule are two independent facts carried by one
 * narrow UPDATE, and only ONE caller re-decides both: the level-evaluated
 * auto-issue gate, which runs on every order transition. The manual-issue
 * clear path decides the block ALONE — it knows nothing about which rule chose
 * the document kind, so writing `null` there would erase an operator-visible
 * disclosure that the next unrelated transition then puts straight back, and a
 * surface fact that flaps on an unrelated action is worse than one that is
 * simply absent.
 *
 * Hence a REQUIRED, explicit instruction rather than a defaulted parameter: a
 * default is a silent decline, and lets a later call site keep compiling while
 * writing a cohort it never decided about — the rule
 * `ShipmentRepositoryPort`'s required `direction` states
 * (`docs/architecture-overview.md` § 23).
 *
 * - `set` — this caller re-decided the rule; the column is written, `null`
 *   included, which is what lets an edited or deleted rule stop being named.
 * - `preserve` — this caller has no opinion; the column is left out of the
 *   statement entirely, so there is no read-then-write and nothing to race.
 */
export type SalesDocumentMatchedRuleWrite =
  | { readonly action: 'set'; readonly matchedRuleId: string | null }
  | { readonly action: 'preserve' };
