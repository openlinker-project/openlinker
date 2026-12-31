/**
 * Order Record Repository Port
 *
 * Defines the contract for order record persistence operations.
 * This port interface specifies the persistence methods needed by application
 * services, without exposing infrastructure details (TypeORM, database, etc.).
 *
 * @module libs/core/src/orders/domain/ports
 */
import type { OrderActivity } from '../types/order-activity.types';
import type {
  BuyerDataAgeHistogramRows,
  BuyerDataRetentionCounts,
  BuyerDataRetentionSample,
  BuyerDataRetentionScope,
  ErasableOrderRow,
  PersonalDataErasure,
  PersonalDataErasureResult,
} from '../types/buyer-data-retention.types';
import type { LineExpansion } from '@openlinker/core/products';
import type { DisplayStatusKind } from '../types/display-status.types';
import type { OrderRecord } from '../entities/order-record.entity';
import type { OrderLineItemDraft } from '../order-analytics-projection';
import type {
  OrderRecordFilters,
  OrderRecordPagination,
  PaginatedOrderRecords,
  OrderHealthSummary,
  OrderHealthSummaryFilters,
  OrderLifecyclePhaseSummary,
  OrderRecordStatus,
  FailedSyncValueSummary,
  SalesDocumentMatchedRuleWrite,
} from '../types/order-record.types';
import type {
  ObservedSourcePaymentMethod,
  PaymentMethodFillCandidate,
} from '../types/observed-source-payment-method.types';
import type { OrderSlaSummary } from '../types/order-sla.types';
import type {
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
} from '../types/order-pipeline.types';
import type { FulfillmentRollupState } from '../types/order-fulfillment.types';
import type { SyncAttempt } from '../types/order-sync.types';
import type { FulfillmentBlock, FulfillmentBlockReason } from '@openlinker/core/fulfillment';
import type { DestinationRoutingBlock } from '../types/destination-routing-block.types';
import type { FulfillmentRoutingSkipReason } from '../types/fulfillment-routing-eligibility.types';
import type { SalesDocumentBlock } from '@openlinker/core/sales-documents';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';
import type { OrderFxIntent, OrderFxStamp } from '../types/order-fx.types';
import type { StampedReportingCurrencyCount } from '../types/order-fx-read.types';
import type { OrderAmendmentChange } from '../order-amendment-diff';
import type { DeliveryCountryFact } from '../types/delivery-country-facts.types';
import type {
  DailyOrderAggregateRow,
  HourlyOrderAggregateRow,
  SalesAnalyticsFilters,
} from '../types/order-sales-analytics.types';
import type { ApplyOrderEditInput } from '../types/order-edits.types';
import type {
  CoverageDetectionPagination,
  PaginatedCurrencyMismatchOrders,
  NetExcludedOrderCandidateCursor,
  NetExcludedOrderCandidatePage,
  PaginatedProductMatchingErrorOrders,
  CoverageConnectionAggregateRow,
} from '../types/coverage-detection.types';
import type { FxRestatementRemainingSummary } from '../types/order-fx-restatement.types';
import type { PaymentWritebackEntry } from '../types/payment-writeback.types';
import type { ShippingNoticeEntry } from '../types/shipping-notice.types';
import type {
  SalesDocumentOrderCheckCursor,
  SalesDocumentOrderCheckRow,
  SalesDocumentOrderCheckFilters,
} from '../types/sales-document-order-check.types';
import type {
  OrderSearchTextReindexRow,
  OrderSearchTextRewrite,
} from '../types/order-search-text-reindex.types';
import type {
  OrderBuyerDataRedaction,
  OrderBuyerDataRetentionCandidate,
} from '../types/order-buyer-data-retention.types';

/** Filter of {@link OrderRecordRepositoryPort.findHeldByReasonCode}. */
export interface HeldOrdersFilter {
  /**
   * The bracketless reason code stored as `[code]` inside `mappingFailureReason`.
   * Absent: every `awaiting_mapping` order, whatever the reason (#4461).
   */
  reasonCode?: string;
  /** Only orders with a raw line sold as exactly this many units. */
  packQuantity?: number;
  /** Only orders with a raw line referencing one of these offers on the order's source connection. */
  offerRefs?: readonly { connectionId: string; externalId: string }[];
}

/**
 * A held order and when its CURRENT hold began (#3485 review). The age bounds
 * how often the reroute sweep re-drives an order that stays refused.
 * `blockedAt` is `null` for a row held before the column existed: "not asserted",
 * never a guess.
 */
export interface HeldOrderRef {
  readonly orderId: string;
  readonly blockedAt: Date | null;
}

export interface OrderRecordRepositoryPort {
  /**
   * Orders created since `since` whose search text matches any of the given
   * terms (#3962: "N orders since deletion" on the product page). Same
   * normalisation and match as the orders list search, so the count equals
   * what the list shows for the same SKU search.
   */
  countOrdersMatchingSearchSince(terms: readonly string[], since: Date): Promise<number>;

  /**
   * Find order record by internal order ID
   */
  findById(internalOrderId: string): Promise<OrderRecord | null>;

  /**
   * Batch-find order records by internal order ID (#1995).
   *
   * A single query scoped to the given id set — the real batch a cross-context
   * list join (Shipments, Invoices) needs, as opposed to a de-duplicated
   * `Promise.all` fan-out over {@link findById}. Ids with no matching row are
   * silently omitted from the result (never throws, never pads with nulls);
   * callers join back onto their own rows via a `Map` keyed by
   * `internalOrderId`. Returns `[]` immediately for an empty `internalOrderIds`
   * input, without issuing a query.
   */
  findByIds(internalOrderIds: string[]): Promise<OrderRecord[]>;

  /**
   * Internal ids of the orders whose source order number is EXACTLY `orderNumber`
   * (#4416). The same number can exist on more than one connection, so this
   * answers a list. A trigram prefilter on `searchText` narrows the scan and the
   * snapshot value is then compared exactly, so a longer number that merely
   * contains the term never matches. Capped; blank input answers `[]`.
   */
  findInternalIdsByOrderNumber(orderNumber: string, limit: number): Promise<string[]>;

  /**
   * Batch earliest-order-date lookup by source connection (#2083).
   *
   * `MIN(COALESCE(placedAt, createdAt))` per `sourceConnectionId`, in one
   * `GROUP BY` query — the real batch analytics-trust's coverage-window
   * read needs, as opposed to one query per connection. A connection with
   * zero matching rows is simply absent from the returned Map (mirrors
   * {@link findByIds}); callers treat a missing key as "no orders yet",
   * distinct from a present key whose value is merely old.
   *
   * Deliberately unfiltered by `recordStatus`: every row this connection has
   * ever ingested — including `source_deleted` / `awaiting_mapping` /
   * `failed` rows — reflects a real order that was placed, so it counts
   * toward "how far back this connection's data goes". This is a
   * coverage/freshness fact, not a revenue or health figure — unlike
   * {@link getFailedSyncValueSummary}'s `NOT_MAPPING_OR_DELETED` gate, which
   * exists to keep administrative buckets out of a *value* sum, no such gate
   * applies here. Mirrors the already-documented decision to also include
   * cancelled orders.
   */
  findEarliestOrderDateByConnection(connectionIds: string[]): Promise<Map<string, Date>>;

  /** Orders placed today and the time of the last one. An account without orders is absent. */
  findActivityByConnection(
    connectionIds: readonly string[],
    timeZone: string
  ): Promise<Map<string, OrderActivity>>;

  /**
   * The native payment identifiers a connection's orders carried since `since`
   * (#3774), grouped on the normalised identifier, most frequent first, capped
   * at `limit`. Orders whose snapshot has no `sourcePaymentMethod` are excluded;
   * other connections' orders never appear. Window is the placement instant
   * (`placedAt`, falling back to `createdAt`).
   */
  listObservedSourcePaymentMethods(
    connectionId: string,
    since: Date,
    limit: number
  ): Promise<ObservedSourcePaymentMethod[]>;

  /**
   * The orders of one connection whose normalised `sourcePaymentMethod` is
   * `key` and that a new payment-map entry may fill now (#3775): ready, still
   * `unknown`, not cancelled, no live courier label, no sales document. Oldest
   * first, capped at `limit`. The same predicate counts `waitingCount` above.
   */
  listPaymentMethodFillCandidates(
    connectionId: string,
    key: string,
    limit: number
  ): Promise<PaymentMethodFillCandidate[]>;

  /**
   * Fill one order's payment method (#3775): writes the column and merges
   * `snapshotPatch` into the snapshot, only while the order still reads
   * `unknown` (a concurrent re-ingestion that settled it wins). `true` when
   * the row was written.
   */
  fillUnknownPaymentMethod(
    internalOrderId: string,
    method: string,
    snapshotPatch: Record<string, unknown>
  ): Promise<boolean>;

  /**
   * Orders per routing country since `since`, most orders first (#2518,
   * ADR-066). ONE grouped query, never one per country.
   *
   * The country read is the order's DELIVERY address country in the snapshot -
   * the SAME field `toSalesDocumentOrderFacts` builds the rule engine's facts
   * from. ADR-066 requires that: discovery reading a different address would
   * name markets the evaluator never sees, and an operator configuring one of
   * them would change nothing.
   *
   * Rows with no country, or a blank one, are excluded rather than grouped
   * under an empty key: the evaluator cannot route such an order either, so
   * reporting it as a market would name something an operator cannot act on.
   *
   * Every record in the window counts, whatever its `recordStatus` and whether
   * or not it was cancelled - this is a coverage fact about where orders
   * arrive from, not a health or revenue figure, matching the reasoning on
   * {@link findEarliestOrderDateByConnection}.
   */
  countOrdersByRoutingCountrySince(
    since: Date
  ): Promise<{ country: string; orderCount: number; waitingCount: number }[]>;

  /**
   * One keyset page of the sales-document order check (#4489), newest first by
   * `COALESCE(placedAt, createdAt)` then `internalOrderId`. Scope: placed on or
   * after `since`, evaluable (delivery country, total, currency), not hidden.
   * `tab` defaults to `waiting` = no invoice / fiscal record that blocks
   * issuance and not cancelled; `issued` = such a record. Returns at most
   * `limit` rows, each with its exact keyset instant for the next cursor.
   */
  findSalesDocumentOrderCheckPage(input: {
    filters: SalesDocumentOrderCheckFilters;
    since: Date;
    limit: number;
    cursor?: SalesDocumentOrderCheckCursor;
  }): Promise<SalesDocumentOrderCheckRow[]>;

  /** Waiting and issued counts for the same filters with `tab` ignored (#4489). One query. */
  countSalesDocumentOrderCheck(
    filters: SalesDocumentOrderCheckFilters,
    since: Date
  ): Promise<{ waiting: number; issued: number }>;

  /**
   * Per-delivery-country facts for ONE source connection over a window (#3907,
   * ADR-082 decision 8): order count, line VAT rates seen, most frequent
   * currency, and the latest `ready` order as an anonymous example.
   *
   * Reads the same delivery-country expression routing evaluates on, scoped by
   * `sourceConnectionId`, most orders first, capped at 20 countries. A bounded
   * number of queries (counts, rates, examples), never one per country beyond
   * the single example fetch. Returns no buyer data.
   */
  getDeliveryCountryFacts(sourceConnectionId: string, since: Date): Promise<DeliveryCountryFact[]>;

  /**
   * Upsert order record (create or update)
   * Uses internalOrderId as the primary key.
   *
   * Writes only the columns the ingestion path owns. The columns written
   * out-of-band by a narrow, atomic UPDATE - `syncStatus` / `syncAttempts`
   * (#2140, {@link updateSyncStatus}), `fulfillmentState` (#2101,
   * {@link updateFulfillmentState}), `cancelledAt` (#1984,
   * {@link markCancelled}), the three `salesDocument*` columns (#2100,
   * {@link updateSalesDocumentBlock}) and the six FX snapshot columns (#2124,
   * {@link claimFxIntentIfAbsent} / {@link stampFxIfAbsent}) and the two packed
   * columns (#2287, {@link markPacked} / {@link clearPacked}) and the
   * operator-edit overlay `orderEdits` (#3542, {@link applyOrderEdit}) - are NOT part of
   * the write set, so a re-ingestion of the same order cannot reset them. The
   * returned record therefore reports all of them as empty (`[]` / `null`)
   * whatever the row holds; re-read via {@link findById} when their live value
   * matters.
   *
   * Source attribution is immutable at this write path (#2282, ADR-057). The
   * rule is: *same-source may advance, cross-source frozen*. `sourceConnectionId`
   * is established by the first write and can never be changed by a later one;
   * `sourceEventId` is refreshed only when the write arrives from the row's own
   * `sourceConnectionId`, and is left as committed otherwise. An implementation
   * MUST enforce this in the statement itself, so the invariant holds for every
   * caller and not only for the ADR-017 destination-echo guard in
   * `OrderIngestionService`. The returned record therefore reports the row's
   * true, possibly pre-existing attribution rather than what was requested.
   */
  upsert(orderRecord: OrderRecord): Promise<OrderRecord>;

  /**
   * Upsert the order record AND its `order_line_items` rows in one
   * transaction (#1985) — the `'ready'`-path write. `lineItems` replaces the
   * order's entire prior line-item set (delete-then-reinsert), so re-ingesting
   * an order with a changed item list never leaves stale rows behind. Both
   * writes commit or roll back together; a failure on either side leaves
   * `order_records` and `order_line_items` consistent with each other.
   */
  upsertWithLineItems(
    orderRecord: OrderRecord,
    lineItems: OrderLineItemDraft[]
  ): Promise<OrderRecord>;

  /**
   * Update sync status for a destination connection.
   *
   * Atomically (single SQL statement):
   *   1. upserts the per-destination row in `syncStatus` (current state),
   *   2. appends `attempt` to `syncAttempts`, keeping at most the documented
   *      per-destination cap of most-recent entries.
   *
   * Throws `OrderRecordNotFoundException` if no row matches `internalOrderId`.
   *
   * Sole writer of both columns - {@link upsert} deliberately omits them
   * (#2140), so nothing else can reset the attempt history it appends to.
   */
  updateSyncStatus(
    internalOrderId: string,
    destinationConnectionId: string,
    status: OrderRecord['syncStatus'][0],
    attempt: SyncAttempt
  ): Promise<void>;

  /**
   * One keyset page of the orders held with a given reason code (#3520), filtered
   * in SQL: `recordStatus = 'awaiting_mapping'`, the `[code]` marker in
   * `mappingFailureReason`, and optionally a raw line with this pack quantity /
   * one of these offer refs. Ordered by `internalOrderId` and resumed with
   * `afterId`, so a page the caller's own re-drives are about to shrink cannot
   * step over a row (an advancing offset would).
   */
  findHeldByReasonCode(
    filter: HeldOrdersFilter,
    page: { afterId: string | null; limit: number }
  ): Promise<OrderRecord[]>;

  /**
   * One keyset page of the orders of a connection that wait for its shop or its
   * sales space (ADR-093), or had no document because it belonged to no sales space. Orders
   * cancelled meanwhile are left out. Same paging as {@link findHeldByReasonCode}.
   */
  findAwaitingShop(
    sourceConnectionId: string,
    page: { afterId: string | null; limit: number }
  ): Promise<OrderRecord[]>;

  /** Connections with at least one order {@link findAwaitingShop} would return. */
  listConnectionsAwaitingShop(): Promise<string[]>;

  /**
   * Record that the account's own choice of shop decided where this order goes
   * (ADR-093), and drop the entries of other shops that never got it. An entry
   * of a shop that has the order stays.
   */
  markSentToChosenShop(internalOrderId: string, shopIds: readonly string[]): Promise<void>;

  /** Whether {@link markSentToChosenShop} ever ran for the order. */
  wasSentToChosenShop(internalOrderId: string): Promise<boolean>;

  /**
   * Find order records with filters and pagination
   */
  findMany(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<PaginatedOrderRecords>;

  /**
   * The page WITHOUT its total (#2944).
   *
   * A paged read stops after its `LIMIT`; the `COUNT` beside it cannot stop at
   * all, so under a predicate no plain index serves - here the `syncStatus @>`
   * jsonb containment, which #2843 measured at 155x the paged read beside it -
   * the count scans the table however small the page is. This read pays only
   * for the page.
   *
   * It applies the identical predicate to {@link countMany}: both are built by
   * one private `buildFilteredQuery`, so the total can never describe a
   * different set than the page.
   *
   * With ONE exception, stated because it is the only way the split can be
   * observed as a disagreement (#2957 review round 5). `slaState` compares
   * `dispatchByAt` against `new Date()`, minted per call - so a page request
   * and a count request bind two different instants, and an order that crosses
   * its deadline between them is in the rows and not in the total. Every other
   * filter is a pure function of its arguments.
   *
   * OpenLinker's own list UI MITIGATES this by enabling Next when the rows
   * overrun the total - it does not remove it, and this port must not claim it
   * does (#2957 review round 6, I2). A row is still unreachable when the stale
   * total falls exactly on a page boundary, and the mitigation lives in a React
   * component while `GET /orders/count` is a public route also reached by MCP
   * tooling and curl. A caller that needs the two to agree exactly must pass
   * ONE instant into both, which this port does not yet accept.
   *
   * {@link findMany} deliberately does NOT delegate to this method plus
   * {@link countMany}. It keeps the single `getManyAndCount()` it already had,
   * so `?withTotal=true` - the default, and every caller not yet migrated -
   * emits exactly the two statements it emitted before #2944, on the one query
   * runner it emitted them on. Composing would be a second, unmeasured change
   * (two pool connections per list request) smuggled into a change about
   * something else.
   *
   * Note what that does NOT claim. Read against typeorm@0.3.17 rather than
   * assumed: `getManyAndCount` runs `executeEntitiesAndRawResults` and then
   * `executeCountQuery` unconditionally and sequentially. There is no
   * short-page branch and no `lazyCount` - the identifier does not exist in
   * that version. The count always runs, which is the argument FOR splitting
   * it out, not against.
   */
  findManyRows(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<OrderRecord[]>;

  /**
   * The total WITHOUT its page (#2944) - the second half of {@link findManyRows}.
   *
   * Takes no pagination, which is the point: the answer depends on the filters
   * alone, so a caller may cache it per filter combination and paging through a
   * result set never recomputes it.
   */
  countMany(filters: OrderRecordFilters): Promise<number>;

  /**
   * Count order records per derived health bucket (#929).
   *
   * Single aggregate query partitioning every record in scope into exactly one
   * bucket using the canonical precedence on `OrderHealthValues`. The returned
   * `total` equals the sum of the four buckets. Scope is the source/customer/
   * date subset only — `health` itself is intentionally not a valid input.
   */
  countByHealth(filters: OrderHealthSummaryFilters): Promise<OrderHealthSummary>;

  /** How many orders in scope show each status (#4664). The six add up to all of them. */
  /** The status each order's badge shows, by order id (#4666). */
  findDisplayStatuses(internalOrderIds: string[]): Promise<Map<string, DisplayStatusKind>>;

  countByDisplayStatus(filters: OrderHealthSummaryFilters): Promise<Record<DisplayStatusKind, number>>;

  /**
   * Count order records per ship-by SLA bucket (#1108) for the list KPI strip.
   * Same scope subset + partition semantics as {@link countByHealth}; encodes
   * the {@link SlaState} precedence (incl. cleared-once-shipped) against the
   * server clock.
   */
  countBySla(filters: OrderHealthSummaryFilters): Promise<OrderSlaSummary>;

  /**
   * The Start page's order pipeline (#4552) - see {@link OrderPipelineSummary}
   * for each step's definition. Steps are scoped to orders placed (`placedAt`,
   * falling back to `createdAt`) in `[from, to)`, not cancelled, not hidden;
   * `dueToday` is scoped by ship-by deadline instead. Aggregate SQL only.
   */
  countPipeline(filters: OrderPipelineSummaryFilters): Promise<OrderPipelineSummary>;

  /**
   * Count order records per derived lifecycle phase (#2309, ADR-059) — the
   * lifecycle twin of {@link countByHealth}. One aggregate query testing the
   * single `CASE` expression `applyLifecyclePhaseFilter` also tests, so the
   * counts and the rows a `lifecyclePhase` filter yields agree by construction
   * and `total` equals the sum of the nine buckets.
   *
   * Scope is the source/customer/date subset only. **`cancelled` is
   * deliberately IGNORED** — mirroring `countByHealth`'s stance and for a
   * stronger reason: cancellation is already this partition's TOP arm, so
   * scoping by it would re-scope the axis the partition itself expresses (asking
   * for `cancelled: false` would empty the `cancelled` bucket while leaving the
   * label claiming to count cancellations). `lifecyclePhase` itself is likewise
   * not a valid input.
   */
  countByLifecyclePhase(filters: OrderHealthSummaryFilters): Promise<OrderLifecyclePhaseSummary>;

  /**
   * "Value stuck in failed syncs" — the needs-attention aggregate (#1983).
   * Same scope subset + `HAS_FAILED` / not-mapping / not-source-deleted
   * partition as {@link countByHealth}'s `needsAttention` bucket, but reports
   * the summed order value (and its oldest failure) rather than just a count.
   */
  getFailedSyncValueSummary(filters: OrderHealthSummaryFilters): Promise<FailedSyncValueSummary>;

  /**
   * Daily, per-connection revenue/order-count aggregates for the sales &
   * channel analytics read (#1987). Scope: `recordStatus = 'ready' AND
   * placedAt IS NOT NULL AND totalAmount IS NOT NULL AND placedAt` within
   * `[filters.from, filters.to)`, optionally narrowed to one connection.
   * Cancelled orders (`cancelledAt IS NOT NULL`) are split into their own
   * `cancelledCount`/`cancelledValue` columns rather than being excluded from
   * the result entirely — the aggregation layer sums them separately so a
   * cancelled order is reported, not silently dropped. One row per
   * `(day, sourceConnectionId)` pair that has at least one matching order;
   * a day/connection with none is simply absent, mirroring the "absent key =
   * no data" convention used by {@link getFailedSyncValueSummary} and
   * `findEarliestOrderDateByConnection`.
   *
   * Currency correctness (#2049/ADR-040 follow-up, and #1987 review notes —
   * porting #2172's `getTopProductRanking` fix so both `/analytics` reads
   * agree on which orders are comparable): `orderCount`/`revenue` are
   * restricted to `reportingCurrency = currentReportingCurrency` — the
   * deployment's CURRENT setting, never a bare `IS NOT NULL` — and computed
   * from `reportingTotalAmount`. `reportingCurrency` is pinned at first stamp
   * and never moves (ADR-040), so `IS NOT NULL` alone would sum two
   * currencies into one `revenue` after an operator changes the reporting
   * setting (#2096 restatement). A prior-era stamp is therefore folded into
   * the unconverted bucket alongside never-stamped rows — both report via
   * `unconvertedCount`/`unconvertedValue` (native `totalAmount`,
   * informational, may mix currencies) rather than being silently summed
   * into `revenue` or silently dropped. `cancelledValue` follows the same
   * currency-safety split, restricted to current-era-stamped, cancelled
   * orders, with the unstamped remainder reported separately as
   * `cancelledUnconvertedCount`/`cancelledUnconvertedValue`. `cancelledValue`
   * is ALSO net-of-VAT and shipping-excluded (#2910) — computed via the same
   * per-line net machinery as `netRevenue`, restricted to the cancelled
   * cohort; a cancelled order with an unresolvable rate is excluded and
   * reported instead via `cancelledNetExcludedCount`/
   * `cancelledNetExcludedValue`.
   *
   * `unconvertedCurrency` (#1987 scope, not an FX-epic deliverable —
   * `order_records.currency` predates #2049) labels `unconvertedValue` with
   * the one native currency shared by every unconverted, non-cancelled order
   * this day/connection, or `null` when that set mixes currencies, contains
   * a row with no recorded native currency, or is empty — nothing to label.
   *
   * `includeBackfilledPreRollout` (#2469) is the operator's org-wide
   * Net-Sales opt-in for backfilled pre-rollout tax rates
   * (`analytics_display_settings.include_backfilled_tax_rates_in_net_sales`,
   * #2461 / ADR-063's amendment for #2456). Threaded in as a plain parameter
   * from the `apps/api` layer, exactly as `currentReportingCurrency` is:
   * `orders` must not import `analytics` (that would create a needless
   * `analytics <-> orders` cycle, since `analytics` already type-imports
   * `CoverageResolutionStatus` from here), and reading it per request is what
   * makes "the toggle changes the very next query" true with no cache to
   * invalidate. Optional and defaulting to `false` so every pre-#2469 caller
   * and test is byte-identical; see `netSalesEraEligibleSql` for what `true`
   * does and, importantly, what it does NOT do.
   */
  getDailyOrderAggregates(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout?: boolean
  ): Promise<DailyOrderAggregateRow[]>;

  /**
   * Revenue + order count per UTC hour (#4552, `granularity=hour`) - the same
   * population and revenue expression as {@link getDailyOrderAggregates}'
   * `revenue` / `order_count`, grouped by hour across every connection. Only
   * hours with at least one order in scope are returned.
   */
  getHourlyOrderAggregates(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<HourlyOrderAggregateRow[]>;

  /**
   * Data Coverage 'currency' category drill-down (#2464) — the paginated
   * list of orders backing {@link getDailyOrderAggregates}' combined
   * `unconvertedCount`/`unconvertedValue` figure. Same scope as
   * {@link getDailyOrderAggregates} (`recordStatus = 'ready'`, resolvable
   * `placedAt`/`totalAmount`, `[filters.from, filters.to)`, optional
   * connection narrowing, non-cancelled) and the IDENTICAL currency-mismatch
   * predicate: `reportingCurrency IS NULL OR reportingCurrency !=
   * currentReportingCurrency`. That predicate already covers both
   * populations the mockup's `detail-currency` state needs to show under one
   * combined count - a never-stamped row (`stampedCurrency: null`) and a
   * stamped-but-stale row (a prior reporting-currency era, ADR-040 - Decision
   * 7's restatement case) - so `total` here is exactly
   * `unconvertedCount` summed over the same filters, which the #2464 tests
   * assert as a regression guard.
   */
  findCurrencyMismatchOrders(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedCurrencyMismatchOrders>;

  /**
   * Data Coverage `'currency'` category aggregate-by-connection (#2713) —
   * the `GROUP BY sourceConnectionId` counterpart of
   * {@link findCurrencyMismatchOrders}, reusing the IDENTICAL predicate (same
   * `cancelledAt IS NULL`, same currency-mismatch condition, same
   * {@link applySalesAnalyticsScope}-equivalent scope) so the two reads can
   * never silently diverge on what counts as a mismatch. Returns one row per
   * connection that has at least one mismatch; a connection with none is
   * simply absent — see {@link CoverageConnectionAggregateRow}. No
   * pagination: the result is already bounded by the number of
   * `OrderSource`-capable connections, unlike the order-list read this
   * replaces for the per-connection-count use case.
   */
  findCurrencyMismatchOrdersByConnection(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<CoverageConnectionAggregateRow[]>;

  /**
   * Data Coverage tax A/B/C detector's base population, ONE BOUNDED PAGE at
   * a time (#2465, re-bounded by #2834) — every order EXCLUDED from
   * `getDailyOrderAggregates`' `net_excluded_count` figure, i.e. the
   * IDENTICAL predicate mirrored from `netExcludedAndNotCancelled` there:
   * `recordStatus = 'ready'`, resolvable `placedAt`/`totalAmount`,
   * `[filters.from, filters.to)`, optional connection narrowing,
   * non-cancelled, current-era stamped (`reportingCurrency =
   * currentReportingCurrency`), and `NOT netSalesOrderNetEligibleSql(...)`.
   * Kept as the SAME predicate on purpose so the SUM of every page's
   * `items.length` is exactly `netExcludedCount` summed over the same
   * filters — the #2465 regression guard, now proven across a
   * multi-page population by the #2834 int-spec.
   *
   * Keyset-paginated by `(placedAt DESC, internalOrderId DESC)` — the same
   * order the pre-#2834 unbounded read already sorted by, with
   * `internalOrderId` added purely as a deterministic tiebreak for rows
   * sharing a `placedAt`. `placedAt` is guaranteed non-null in scope (see
   * {@link NetExcludedOrderCandidateCursor}'s doc comment), so no
   * null-ordering special case is needed. `cursor: null` starts from the
   * beginning; `page.nextCursor === null` means this was the last page.
   *
   * #2834 replaces the pre-existing unbounded `findNetExcludedOrderCandidates`
   * (a single `getRawMany()` with no `LIMIT`, whose row count scaled
   * linearly with total net-excluded order history for the filter window —
   * currently up to 400 days). Bounding it here does NOT, on its own,
   * change what a caller can compute: `TaxCoverageDetectionService.classify()`
   * drives this method in a loop and appends each page's classification
   * result, which is provably equivalent to classifying the whole unbounded
   * set at once — see that service's doc comment for why (per-order
   * classification never depends on any OTHER order's state or on its
   * position in the population).
   *
   * `includeBackfilledPreRollout` (#2469) is the same operator opt-in
   * {@link getDailyOrderAggregates} documents, and threading it here is a
   * correctness requirement rather than consistency for its own sake: with the
   * setting ON a backfilled pre-rollout order becomes net-ELIGIBLE, so it must
   * leave this candidate population too — otherwise the Data Coverage panel
   * keeps reporting as `tax-a` an order that is already inside Net Sales.
   *
   * `limit` defaults to the repository's own page-size constant when
   * omitted. It exists so test code can pass a smaller value to exercise
   * multi-page behaviour without seeding a large fixture — no production
   * caller passes it; `TaxCoverageDetectionService.classify()` always omits
   * it and takes the default.
   *
   * NOT a consistent snapshot across the whole loop: `classify()` calls this
   * page by page rather than inside one transaction, so a row whose FX stamp
   * (or any other predicate input) changes mid-loop can enter or leave the
   * population between pages and be double-counted or skipped once. That is
   * an accepted property of a diagnostic panel read on every page load —
   * `getDailyOrderAggregates`'s `net_excluded_count` has the identical
   * caveat for the same reason — and would matter only for a caller needing
   * a point-in-time-consistent total, which this port does not promise.
   */
  findNetExcludedOrderCandidatesPage(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout?: boolean,
    cursor?: NetExcludedOrderCandidateCursor | null,
    limit?: number
  ): Promise<NetExcludedOrderCandidatePage>;

  /**
   * Data Coverage `'product-matching'` category drill-down (#2466) — orders
   * stuck `recordStatus IN ('awaiting_mapping', 'source_deleted')`, the SAME
   * predicate `countByHealth`'s `awaiting_mapping` + `source_deleted`
   * buckets already partition (so `total` here always matches their sum for
   * the same filters). Deliberately keyed on {@link OrderHealthSummaryFilters}
   * (`createdAt`-scoped), NOT {@link SalesAnalyticsFilters} (`placedAt`-scoped)
   * — #1985 populates `placedAt`/`totalAmount` only for `recordStatus =
   * 'ready'` records, so a product-matching row's `placedAt` is always
   * `null` and would be silently excluded by a `placedAt` range filter.
   */
  findProductMatchingErrorOrders(
    filters: OrderHealthSummaryFilters,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedProductMatchingErrorOrders>;

  /**
   * Headline median order value for the sales & channel analytics read
   * (#1987), via `PERCENTILE_CONT(0.5)`. Same scope as
   * {@link getDailyOrderAggregates} but additionally excludes cancelled
   * orders (`cancelledAt IS NULL`) — median is a headline-only figure, never
   * computed per channel. Returns `null` when no row matches (an empty
   * ordered-set aggregate), which the aggregation layer coalesces to `0`.
   *
   * Currency correctness: computed over `reportingTotalAmount`, restricted
   * to `reportingCurrency = currentReportingCurrency` — the same current-era
   * stamped subset {@link getDailyOrderAggregates} uses for `revenue`.
   */
  getMedianOrderValue(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<number | null>;

  /**
   * VAT-exclusive counterpart of {@link getMedianOrderValue} (net-sales
   * tax-rate epic) — same scope, additionally restricted to orders that are
   * not pre-rollout history (ADR-063 § Consequences) and carry a resolvable
   * tax-rate fraction on every line. `null` on an empty ordered-set, same
   * convention as the gross median.
   * `includeBackfilledPreRollout` carries the same meaning as in
   * {@link getDailyOrderAggregates}.
   */
  getNetMedianOrderValue(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    includeBackfilledPreRollout?: boolean
  ): Promise<number | null>;

  /**
   * Push a per-order fulfillment rollup (#1108) onto the order record. Called
   * from the shipping context after a shipment-status change (best-effort
   * projection). Idempotent absolute-set; a missing order row is a no-op (never
   * throws) so it can't fail the shipment operation.
   *
   * Sole writer of the column - {@link upsert} deliberately omits it (#2101).
   *
   * Answers `true` only for the ONE write that moved the order from a
   * not-shipped state into `dispatched` / `delivered` (#3554), so the
   * `order.shipped` automation trigger fires once per transition however many
   * shipment recomputes race. The guard is a conditional UPDATE, never a read.
   */
  updateFulfillmentState(
    internalOrderId: string,
    fulfillmentState: FulfillmentRollupState
  ): Promise<boolean>;

  /**
   * Move the order into `delivered` (#4472). A single guarded UPDATE on
   * `fulfillmentState IS DISTINCT FROM 'delivered'`, so of racing recomputes
   * exactly one gets `true` - the one that fires `order.delivered`.
   */
  enterDelivered(internalOrderId: string): Promise<boolean>;

  /**
   * Claim the one-time `order.shipped` announcement (#3554). A single guarded
   * UPDATE on `shippedNotifiedAt IS NULL` AND a shipped `fulfillmentState`, so
   * of any number of racing callers exactly one gets `true`, and an order that
   * is not shipped (or no longer exists) gets `false`.
   */
  claimShippedNotification(internalOrderId: string): Promise<boolean>;

  /**
   * Claim the payment writeback for ONE destination (#3963). A single guarded
   * UPDATE that moves the entry to `sending` only when it is absent,
   * `awaiting`, `retrying`, or a `sending` claim older than `staleBefore`
   * (a crashed attempt). Of any number of racing callers for the same
   * (order, destination) exactly one gets `true`.
   */
  claimPaymentWriteback(
    internalOrderId: string,
    destinationConnectionId: string,
    staleBefore: Date
  ): Promise<boolean>;

  /**
   * Overwrite ONE destination's writeback entry (#3963), leaving every other
   * destination's entry untouched, and recompute `paymentWritebackProblem` in
   * the same statement.
   */
  recordPaymentWriteback(
    internalOrderId: string,
    destinationConnectionId: string,
    entry: PaymentWritebackEntry
  ): Promise<void>;

  /**
   * Overwrite ONE connection's shipping-notice entry (#4383) with an atomic
   * single-key `jsonb_set`, leaving every other connection's entry untouched
   * (no read-modify-write, so two connections answering at once both survive).
   * `entry.detail` is cut to 200 characters before the write.
   *
   * Leaves an entry of the parcel link check alone (#4692): the relay has
   * nothing to say about a channel that links parcels by itself, and its
   * `unsupported` must not hide the answer of the check.
   */
  recordShippingNotice(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void>;

  /**
   * Overwrite ONE connection's entry with the answer of the parcel link check
   * (#4692), whatever the entry holds now. Other connections are untouched.
   */
  recordParcelLink(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void>;

  /**
   * Mark every problem entry on these orders as `handled` (#3963) - the
   * operator dealt with it in the shop. Returns how many orders changed.
   */
  markPaymentWritebackHandled(internalOrderIds: readonly string[]): Promise<number>;

  /**
   * Push the honest item-resolution-failure state onto the order record
   * (#1689) — either the ordinary, self-healing `'awaiting_mapping'` gap or
   * the permanently-unresolvable `'source_deleted'` state, with the
   * operator-facing reason. Narrow absolute-set (no read-modify-write),
   * mirroring {@link updateFulfillmentState}. No-op (no throw) when the order
   * row doesn't exist — the ingestion flow always persists the incoming
   * snapshot before item resolution runs, so this should never happen in
   * practice; it's a defensive guard, not an expected path.
   */
  updateItemResolutionFailure(
    internalOrderId: string,
    input: { status: OrderRecordStatus; reason: string }
  ): Promise<void>;

  /**
   * Durably record the instant the source reported this order cancelled
   * (#1984), directly from `handleSourceCancellation` — the one ingestion
   * path that never calls `persistOrder`/`persistIncomingSnapshot`.
   * First-write-wins (`COALESCE`): a redelivered cancel event or a later
   * re-poll can never overwrite an already-recorded cancellation instant.
   * No-op (no throw) when the order row doesn't exist yet — mirrors
   * {@link updateFulfillmentState}'s residual-race tolerance (#1160: a cancel
   * event racing ahead of the order's own create/sync job).
   *
   * @returns true only when THIS call made the transition (the column was NULL),
   * so a caller that must act once per cancellation can gate on it.
   */
  markCancelled(internalOrderId: string, cancelledAt: Date): Promise<boolean>;

  /**
   * Set — or clear — the reason OpenLinker issued no fiscal document for this
   * order (#2100, ADR-041 decision 11), and the `sales_document_rules` row
   * that decided its document kind, when a rule engine match produced it
   * (#3186). Narrow absolute-set on the FOUR `salesDocumentBlock*` /
   * `salesDocumentMatchedRuleId` columns only, mirroring
   * {@link updateItemResolutionFailure}, so it can't clobber a concurrent write
   * to any other column on the same row.
   *
   * Passing `null` for `block` CLEARS the three block columns — the primary
   * path, not an edge case: the auto-issue gate is level-evaluated, so this is
   * called on every order transition with whatever the current answer is. Last
   * write wins by design — the newest evaluation is the truthful one.
   *
   * `matchedRule` moves INDEPENDENTLY of `block`: a rule can decide the
   * document kind while issuance is still blocked for an unrelated reason
   * (e.g. a missing tax rate, or a `manual` trigger model), so the two are
   * never coupled to one another's null-ness — and the instruction is
   * REQUIRED, never defaulted, so a caller that decided only the block has to
   * say so ({@link SalesDocumentMatchedRuleWrite}). `{action: 'set'}` writes
   * the column, `null` included, which is what lets an edited or deleted rule
   * stop being named on the very next transition; `{action: 'preserve'}` omits
   * it from the statement altogether, so no read-then-write is needed and
   * nothing can race.
   *
   * No-op (no throw) when the order row doesn't exist, mirroring
   * {@link updateFulfillmentState}'s residual-race tolerance.
   */
  updateSalesDocumentBlock(
    internalOrderId: string,
    block: SalesDocumentBlock | null,
    matchedRule: SalesDocumentMatchedRuleWrite
  ): Promise<void>;

  /**
   * Persist why the fulfilment intercept HELD this order (#2396), or clear it.
   *
   * Level-triggered like {@link updateSalesDocumentBlock}: the intercept
   * re-decides on every transition and writes the answer INCLUDING `null`,
   * which is the only thing that clears a stale reason. Outside the ingestion
   * write set, so a re-poll cannot reset it.
   *
   * No-op (no throw) when the order row doesn't exist.
   */
  updateFulfillmentBlock(internalOrderId: string, block: FulfillmentBlock | null): Promise<void>;

  /**
   * Persist how a routing decision narrowed this order's destination fan-out
   * (#2703 / #2704), or clear it.
   *
   * Level-triggered like {@link updateFulfillmentBlock}: `OrderSyncService`
   * re-decides on every run and writes the answer INCLUDING `null`, which is the
   * only thing that clears a stale reason. Outside the ingestion write set, so a
   * re-poll cannot reset it.
   *
   * Deliberately SEPARATE from {@link updateFulfillmentBlock} rather than folded
   * into it: that column records the intercept HOLDING the order so
   * `OrderSyncService` was never called, this one records what happened INSIDE
   * it. They are mutually exclusive per run, and `OrderIngestionService` clears
   * this one on the held branch to keep them so.
   *
   * No-op (no throw) when the order row doesn't exist.
   */
  updateDestinationRoutingBlock(
    internalOrderId: string,
    block: DestinationRoutingBlock | null
  ): Promise<void>;

  /**
   * #3485 — one keyset page of internal order ids whose fulfilment block is one
   * of `reasons`, ascending by `internalOrderId`, starting strictly after
   * `afterOrderId` (`null` = from the start).
   *
   * Keyset, never offset: the set shrinks as orders are re-routed, and an offset
   * over a shrinking set steps over rows. And keyset, never oldest-`updatedAt`:
   * a re-refused order rewrites an identical block, the `IS DISTINCT FROM` guard
   * (correctly) leaves `updatedAt` alone, so an oldest-first page would re-read
   * the same head for ever and starve everything behind it.
   */
  listOrderIdsByFulfillmentBlockReasons(
    reasons: readonly FulfillmentBlockReason[],
    page: { readonly afterOrderId: string | null; readonly limit: number }
  ): Promise<HeldOrderRef[]>;

  /**
   * #3558 — ids of orders held with one of `reasons` whose line items include
   * `variantId`, ascending by `internalOrderId`, at most `limit`.
   *
   * Answers "which held orders is THIS stock change about" for the stock-change
   * re-route. Served by `order_line_items.orderRecordId` (indexed) after a filter
   * on the variant, never by a scan of the snapshot jsonb. Only `ready` records
   * have line items (`awaiting_mapping` snapshots reference external ids), which
   * is the right set: an order that cannot name its variants is not waiting on
   * one.
   */
  listOrderIdsHeldForVariant(
    reasons: readonly FulfillmentBlockReason[],
    variantId: string,
    limit: number
  ): Promise<string[]>;

  /**
   * #3455 — record why the ingestion intercept deliberately did NOT route the
   * order while the OMS is on, or clear it with `null`. Level-triggered: the
   * intercept re-decides on every ingestion and writes the answer including
   * `null`. Outside the ingestion write set, so a re-poll cannot reset it; a
   * no-change write costs no `updatedAt` bump.
   *
   * No-op (no throw) when the order row doesn't exist.
   */
  updateFulfillmentRoutingSkipReason(
    internalOrderId: string,
    reason: FulfillmentRoutingSkipReason | null
  ): Promise<void>;

  /**
   * How many orders carry at least one COUNTED OMS inert state (#2352)?
   *
   * One row per affected ORDER, not per entry — the surface renders one row per
   * order, and an order carrying two states is one thing for the operator to
   * look at, not two. A reason this build does not recognise is never counted
   * (spec §4.4 S2-5).
   *
   * **The order half only.** The return-scoped states (RB-L, OR-P) are counted
   * on the returns side, and OR-P in particular is DERIVED
   * (`ReturnRecord.isOrphan()`), so it cannot be reached by this predicate at
   * all. A surface summing the two adds them; it must not invent a third filter
   * at the call site, which is what `AUTHORITY_ATTENTION_REASON_DESCRIPTORS`'
   * `counted` flag exists to prevent.
   *
   * **Retained ALONGSIDE the summary fold (#2353), not superseded by it.** The
   * orders summary now carries an `omsAttention` count so the `/orders` chip is
   * scoped by the same filters as the rows beneath it. This read answers a
   * different question: the who-decides page's `Needs attention (N)` is
   * install-wide and has no filter scope to pass, so deriving it from the
   * summary would make its number depend on a scope no operator chose. Both
   * read the same `HAS_OMS_ATTENTION` predicate, so there is one definition and
   * the two can never disagree.
   */
  countOrdersWithOmsAttention(): Promise<number>;

  /**
   * Set — or clear — ONE producer's OMS inert state for this order (#2352,
   * Wave-2 product spec §4.2).
   *
   * **Level-triggered PER PRODUCER, which is the whole contract.** The eventual
   * callers are three unrelated subsystems (the reservation ledger, routing, the
   * execution handshake) and an order can genuinely carry two states at once, so
   * `{ kind: 'none' }` means *"I, this producer, have nothing to report"* and
   * removes only this producer's entry — never the row's. A single scalar column
   * would make each producer's clear a statement about the others' questions
   * too, and the `Needs attention (N)` count would then depend on which
   * subsystem ran last.
   *
   * `{ kind: 'indeterminate' }` LEAVES the stored entry alone: clearing on a
   * transient failure erases a true reason and replaces it with silence, which
   * is worse than a stale one (#2100).
   *
   * `since` is stamped when this producer's entry first appears and PRESERVED
   * across a change of reason within the same episode, so an operator watching
   * "how long has this been stuck" does not see the clock reset because the
   * reason was refined (#2248's `blockedAt` rule, applied per entry).
   *
   * Narrow absolute-set on the `omsAttention` column only, so it cannot clobber
   * a concurrent write to any other column on the row. The read it rebuilds from
   * is taken `FOR UPDATE`, so a peer producer committing concurrently cannot be
   * dropped. No-op (no throw) when the order row doesn't exist, mirroring
   * {@link updateFulfillmentState}'s residual-race tolerance.
   *
   * `outcome` is generic in the producer, so a producer can persist only the state
   * {@link AUTHORITY_ATTENTION_PRODUCER_REASONS} assigns it: a DERIVED state (one the
   * read model recomputes from config on every read) and a peer producer's state are
   * both unrepresentable here rather than merely discouraged.
   */
  updateOmsAttention<P extends AuthorityAttentionProducer>(
    internalOrderId: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void>;

  /**
   * Claim the first-attempt FX intent (#2124, ADR-040 § Decision 5) — writes
   * `fxIntendedCurrency` + `fxRule` and nothing else, guarded on
   * `fxIntendedCurrency IS NULL` so exactly one concurrent attempt can win.
   *
   * Returns `true` for the winner and `false` for a loser, which then re-reads
   * the row and adopts the winner's intent instead of pinning its own — two
   * concurrent first attempts must never resolve to different currencies for
   * one order. `false` is also returned when no row matches the id at all
   * (never throws), the same residual-race tolerance
   * {@link updateFulfillmentState} carries.
   *
   * Deliberately NOT keyed on `reportingCurrency`: the intent is claimed
   * *before* any rate lookup, so at that point the stamp columns are still
   * NULL by definition.
   */
  claimFxIntentIfAbsent(internalOrderId: string, intent: OrderFxIntent): Promise<boolean>;

  /**
   * Mark this order packed (#2287) — writes `packedAt` + `packedByUserId` and
   * nothing else, guarded on `packedAt IS NULL` so the FIRST mark wins.
   *
   * Both columns move in ONE guarded statement rather than via a per-column
   * `COALESCE`: they are one fact, and a `COALESCE` on `packedAt` alone would
   * preserve the original instant while letting a second caller overwrite
   * `packedByUserId` — "who packed it first is never overwritten" is the
   * explicit requirement.
   *
   * Returns `true` when this call wrote and `false` when it did not — either
   * because the order is already packed (an idempotent replay) or because no
   * row matches the id at all. It never throws, so a caller that must tell
   * those two apart re-reads via {@link findById}.
   */
  markPacked(internalOrderId: string, packedAt: Date, packedByUserId: string): Promise<boolean>;

  /**
   * Mark this order's buyer note read (#3538) - writes `buyerNoteReadAt` +
   * `buyerNoteReadByUserId` and nothing else, guarded on `buyerNoteReadAt IS
   * NULL` so the FIRST mark wins and a replay is a no-op. `true` when this call
   * wrote, `false` for an already-read order or an absent row (never throws;
   * the caller re-reads to tell them apart, as with {@link markPacked}).
   */
  markBuyerNoteRead(internalOrderId: string, readAt: Date, readByUserId: string): Promise<boolean>;
  /** #3608 - sole writer of the denormalised unread buyer-message count. */
  setUnreadBuyerMessages(internalOrderId: string, count: number): Promise<void>;

  /**
   * Narrow absolute-set on `isGiftOrder` only (#4368). `false` means no such
   * order. Sole writer of the column.
   */
  setGiftOrder(internalOrderId: string, isGiftOrder: boolean): Promise<boolean>;

  /**
   * Buyer data retention (#4289): count the orders a scope would hide and
   * erase, apart from the ones it must skip. Reads only; the trial run and the
   * live sweep share this predicate, so what the operator is shown is what the
   * sweep will act on.
   */
  countBuyerDataRetentionCandidates(
    scope: BuyerDataRetentionScope
  ): Promise<BuyerDataRetentionCounts>;

  /**
   * Buyer data retention (#4289): every order still on the list (not hidden)
   * in the scope's connection, or in all of them. The candidate counts only
   * cover orders past the shortest period, so "what stays" needs this.
   */
  countVisibleOrdersForBuyerData(connectionId?: string): Promise<number>;

  /**
   * Buyer data retention (#4289): the order book grouped by age in 30-day
   * months (capped at 120), split visible / hidden / erased. Sparse - months
   * with no orders are absent; the service fills them in.
   */
  getBuyerDataAgeHistogram(now: Date, connectionId?: string): Promise<BuyerDataAgeHistogramRows>;

  /**
   * Up to `limit` example orders the scope would touch, newest first. Carries
   * no personal data: the reference and date are the order's own, the buyer
   * is always a masked placeholder.
   */
  findBuyerDataRetentionSamples(
    scope: BuyerDataRetentionScope,
    limit: number
  ): Promise<BuyerDataRetentionSample[]>;

  /**
   * Hide up to `limit` eligible orders of one connection - one narrow UPDATE
   * writing `hiddenAt` and nothing else, skipping rows a peer holds locked and
   * every protected order. Returns how many were hidden.
   */
  hideOrdersForBuyerDataRetention(
    connectionId: string,
    before: Date,
    limit: number,
    now: Date
  ): Promise<number>;

  /** One bounded page of orders whose personal data is due for erasure. */
  findErasableOrdersForBuyerDataRetention(
    connectionId: string,
    before: Date,
    limit: number
  ): Promise<ErasableOrderRow[]>;

  /**
   * Erase the buyer's personal data on each given order. Per row, one guarded
   * UPDATE (`personalDataErasedAt IS NULL`, not protected), so a replay or a
   * concurrent erase is a no-op. Sole writer of `personalDataErasedAt`.
   */
  erasePersonalDataForRetention(
    erasures: readonly PersonalDataErasure[],
    now: Date
  ): Promise<PersonalDataErasureResult>;

  /**
   * Of the given customer ids, those that no longer have ANY order still
   * holding personal data - the only customers whose projection may be cleared.
   */
  findCustomerIdsWithoutPersonalDataOrders(customerIds: readonly string[]): Promise<string[]>;

  /**
   * Count the OTHER orders `customerId` placed before `before` (#3538, D7),
   * excluding `excludeInternalOrderId`. Backs the derived `buyerOrderCount`.
   */
  countEarlierOrdersForCustomer(
    customerId: string,
    excludeInternalOrderId: string,
    before: Date
  ): Promise<number>;

  /**
   * Clear this order's packed fact (#2287) — nulls `packedAt` +
   * `packedByUserId` together, guarded on `packedAt IS NOT NULL` so unmarking
   * an already-unpacked order affects no row and does not bump `updatedAt`.
   *
   * Returns `true` when this call cleared, `false` otherwise (already unpacked,
   * or no row matched). Never throws — same disambiguation rule as
   * {@link markPacked}.
   */
  clearPacked(internalOrderId: string): Promise<boolean>;

  /**
   * Merge one operator edit into the order's overlay (#3542). The sole writer of
   * `orderEdits`; `orderSnapshot` stays the channel original.
   *
   * Returns the re-read record, or `null` when nothing was written: no such
   * order, the order is not `ready`, or `expectedRev` is stale. The caller
   * re-reads to tell which.
   */
  applyOrderEdit(input: ApplyOrderEditInput): Promise<OrderRecord | null>;

  /**
   * Freeze the order's bundle expansion once (#3607, ADR-083 decision 2). The
   * sole writer of `lineExpansion`: a conditional write that only lands while
   * the column is still NULL, and returns whatever is stored (the argument when
   * this call wrote it, the earlier value otherwise).
   */
  freezeLineExpansion(internalOrderId: string, expansion: LineExpansion): Promise<LineExpansion>;

  /**
   * How many OPEN orders were frozen against each version of one bundle (#3624).
   * Open = not cancelled and nothing shipped yet. Orders without a frozen
   * expansion, or without this bundle in it, are not counted. One aggregate
   * read; the answer is a list of `{version, count}` so the caller can tell the
   * current version from the older ones.
   */
  countOpenOrdersByBundleVersion(
    bundleVariantId: string
  ): Promise<{ version: number; count: number }[]>;

  /**
   * Record that the source amended this order after ingestion (#2283) — writes
   * `lastAmendedAt` + `lastAmendmentChanges` together and nothing else.
   *
   * Last-write-wins, like {@link updateSalesDocumentBlock} and unlike
   * {@link markCancelled}: an amendment is always NEWER information about the
   * source, so the freshest observation is the truthful one. Only the most
   * recent observation is kept — this is a fact, not a history.
   *
   * The implementation MUST suppress a no-op write, and MUST compare only
   * `lastAmendmentChanges` when doing so. Comparing the timestamp too would
   * defeat the guard entirely: every call carries a fresh instant, so the row
   * would always look changed and `updatedAt` would be bumped on writes that
   * changed nothing.
   *
   * No-op (no throw) when the order row doesn't exist, mirroring
   * {@link updateFulfillmentState}'s residual-race tolerance.
   */
  recordAmendment(
    internalOrderId: string,
    observedAt: Date,
    changes: OrderAmendmentChange[]
  ): Promise<void>;

  /**
   * Stamp the order's reporting-currency figures at most once (#2124) — one
   * guarded `UPDATE` over all five stamp columns, so the group can never
   * half-apply, matched on `reportingCurrency IS NULL`.
   *
   * The predicate is `reportingCurrency`, NOT `fxIntendedCurrency`: by the time
   * a stamp is attempted the intent has deliberately been claimed, so guarding
   * on it would reject every stamp.
   *
   * Returns `true` when this call wrote the stamp and `false` when a stamp was
   * already present (or no row matched) — in which case nothing was written and
   * the existing, already-reported figure survives untouched. Sole writer of
   * these columns together with {@link claimFxIntentIfAbsent}; {@link upsert}
   * omits them so a re-ingestion cannot move a stamped financial figure.
   */
  stampFxIfAbsent(internalOrderId: string, stamp: OrderFxStamp): Promise<boolean>;

  /**
   * Record that a stamp attempt reached a TERMINAL answer (#2125) - writes
   * `fxStampedAt` and NOTHING else, so the row keeps `reportingCurrency`,
   * `reportingTotalAmount` and `exchangeRateId` NULL (which is exactly what the
   * `ck_order_records_fx_group` CHECK's first arm allows).
   *
   * A separate write from {@link stampFxIfAbsent} because a terminal answer has
   * no figure to stamp, and `OrderFxStamp` requires one. What it buys is the
   * BOUNDEDNESS of the reconcile sweep: the sweep selects on
   * `fxStampedAt IS NULL AND reportingCurrency IS NULL`, so without this write a
   * permanently-unstampable order (no `placedAt`, unsupported pair) would be
   * re-read and re-answered on every hourly tick forever.
   *
   * Guarded on `reportingCurrency IS NULL` ALONE, so it can never touch a stamped
   * row - the figure is the thing that is immutable. Returns `true` when this
   * call wrote; `false` when it did not (already stamped, or no row matched -
   * never throws).
   *
   * It deliberately does NOT also require `fxStampedAt IS NULL` (#2135 review,
   * finding 1). The sweep re-admits a terminal-but-figureless row once its marker
   * ages past its cooldown, so a re-answer has to move the marker forward;
   * refusing the write would leave the stale instant in place and the row would
   * be re-tried on every subsequent tick instead of once per cooldown.
   *
   * Deliberately NOT a permanent gate on stamping either: `stampFxIfAbsent` still
   * keys on `reportingCurrency IS NULL`, so a re-ingestion that repairs the
   * snapshot (a source re-poll finally reporting `placedAt`) can still stamp the
   * order inline.
   */
  markFxTerminal(internalOrderId: string, fxStampedAt: Date): Promise<boolean>;

  /**
   * One bounded page of orders that still carry NO reported figure (#2125), for
   * the reconcile sweep.
   *
   * Predicate: `reportingCurrency IS NULL` AND (`fxStampedAt IS NULL` OR
   * `fxStampedAt < options.terminalRetryBefore`), scoped to `sourceConnectionId`
   * and to rows created at or after `options.createdSince`. Every bound matters,
   * for a different reason:
   *
   *  - `reportingCurrency IS NULL` is the invariant, present in both arms: a row
   *    that carries a figure is never re-entered, so a stamp stays immutable.
   *  - `createdSince` keeps a permanently unstampable historical backlog from
   *    crowding out live orders, and stops the whole pre-feature table being
   *    re-selected on every tick forever.
   *  - `terminalRetryBefore` is the recovery arm (#2135 review, finding 1). A
   *    terminal answer is terminal about the CLASSIFICATION, not about the world:
   *    `no-rate-source` clears when the host is rewired and a throttle-induced
   *    `unsupported-pair` clears by itself, so a marker older than the cooldown
   *    earns one more attempt rather than costing the order its figure forever.
   *
   * Returns ids only: the sweep re-enters the stamp through the same
   * `stamp(internalOrderId)` signature every other caller uses, so hydrating
   * whole records here would be work the stamp immediately repeats.
   */
  findUnstampedFxOrderIds(
    sourceConnectionId: string,
    options: { limit: number; createdSince: Date; terminalRetryBefore: Date }
  ): Promise<string[]>;

  /**
   * The distinct set of order-native currencies OpenLinker has already
   * ingested, feeding the reporting-currency coverage advisory.
   *
   * A SET, not a winner: no connection filter, no ordering, no `LIMIT` — the
   * advisory needs to know every currency that would have to be convertible,
   * not the most common one. Read out of the order snapshot (`totals.currency`)
   * because `order_records` carries no native currency column yet (#1985);
   * values that are not JSON strings are skipped rather than cast, so a
   * malformed snapshot cannot fail the read.
   */
  listDistinctNativeCurrencies(): Promise<string[]>;

  /**
   * How many rows already carry an FX stamp, grouped by the reporting currency
   * they were stamped in (#2126).
   *
   * The read behind "changing this setting splits history": a stamp is
   * immutable, so every existing row keeps the currency it was stamped in and a
   * deployment can legitimately hold several reporting-currency eras. Grouped
   * rather than totalled because the era breakdown is the operator-facing fact
   * and cannot be recovered from a bare total.
   *
   * Keyed on `reportingCurrency IS NOT NULL`, which is the same "is this row
   * stamped?" predicate {@link stampFxIfAbsent} guards on - never
   * `exchangeRateId`, which is legitimately NULL on a same-currency stamp.
   * Rows that are unstamped (including terminal-unstamped ones) are absent from
   * the result rather than reported under a `null` key.
   */
  countStampedByReportingCurrency(): Promise<StampedReportingCurrencyCount[]>;

  /**
   * Additively patch one line's tax provenance onto `orderSnapshot.items[lineNumber]`
   * (#2440) — the tax-rate backfill's snapshot-side write, kept alongside
   * {@link OrderLineItemRepositoryPort.backfillTaxRate} so the analytics
   * read-model row and the order-detail page's own source (the snapshot)
   * never disagree about a backfilled rate.
   *
   * ADDITIVE-ONLY BY CONSTRUCTION, not merely by caller discipline: the
   * three keys are written together as one guarded group (mirrors
   * `stampFxIfAbsent`'s "the group can never half-apply" precedent), gated
   * on the ABSENCE of `taxRate` alone — `taxSource` is only ever written
   * paired with `taxRate` by ingestion (`resolveLineTaxRate`), so a real
   * line never carries one without the other, and a stale `taxRateReadAt`
   * (the "shop was asked, found nothing, as of an earlier instant" case) is
   * correctly superseded by the newer backfill read rather than preserved.
   * A line whose `taxRate` key is already present is untouched entirely. No
   * other snapshot key is ever read or written. A missing `lineNumber`
   * (order has fewer items than expected, or no snapshot at all) is a
   * silent no-op — the same best-effort posture
   * {@link findUnstampedFxOrderIds}'s consumers already carry, since this
   * is provenance for internal reporting, not a write anything downstream
   * depends on succeeding.
   */
  patchSnapshotTaxRates(
    internalOrderId: string,
    lineNumber: number,
    patch: { taxRate: string; taxSource: 'backfill'; taxRateReadAt: Date }
  ): Promise<void>;

  /** One page of T4 deadline candidates (#2360). See the repository for the predicate reuse note. */
  findDispatchDeadlineCandidates(
    connectionId: string,
    input: { windowEnd: Date; now: Date; limit: number; offset: number }
  ): Promise<OrderRecord[]>;

  /**
   * Currency-restatement enumeration page (#2468) — the ids of mismatched
   * orders in `filters`' scope, walked by KEYSET on `internalOrderId`.
   *
   * Same scope + same mismatch predicate as
   * {@link findCurrencyMismatchOrders}, so the population an operator
   * authorised a repair over is exactly the population that gets repaired.
   * The ordering, however, is deliberately DIFFERENT: that read orders
   * `placedAt DESC` for a human drill-down list, while this one orders
   * `internalOrderId ASC` and takes an exclusive lower bound, because the
   * caller MUTATES the rows it reads. Clearing a stamp leaves
   * `reportingCurrency IS NULL`, which still satisfies the mismatch
   * predicate — so an offset walk would re-read the same page forever and
   * the enumeration would never terminate. A strictly-increasing key can
   * only move forward.
   *
   * Returns bare ids, not a `{ internalOrderId, sourceConnectionId }` ref
   * (#2776 review): the caller used to need `sourceConnectionId` to file a
   * child `marketplace.order.fxStamp` job under the order's own connection,
   * but the page now clears-and-stamps each order in-process via
   * `IOrderFxStampService.stamp`, which re-reads the full `OrderRecord`
   * (connection included) itself. Selecting a column nothing consumes was a
   * real, if small, per-row cost.
   */
  findCurrencyMismatchOrderRefsAfter(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    page: { afterOrderId: string | null; limit: number }
  ): Promise<string[]>;

  /**
   * Clear one order's ADR-040 FX stamp so the stamp pipeline can re-answer it
   * (#2468). Returns `true` when a row was actually cleared.
   *
   * THE ONLY WRITER THAT MOVES A STAMP, and the exception ADR-040's
   * immutability rule carries — reachable solely from
   * `OrderFxRestatementService` inside an `analytics_remediation_runs` row.
   * See that service for why the exception is acceptable.
   *
   * SIX COLUMNS MOVE TOGETHER, exactly as in the
   * `1840000000000-reset-fx-stamp-for-mislabelled-prestashop-orders`
   * migration, and every one of them is load-bearing:
   *   - `reportingCurrency`     — the sweep predicate and all three write guards
   *   - `reportingTotalAmount`  — required with the above by `ck_order_records_fx_group`
   *   - `exchangeRateId`        — same CHECK arm; legitimately NULL on the
   *                               same-currency path, so it must be cleared too
   *   - `fxStampedAt`           — otherwise the row waits out the 7-day
   *                               terminal-retry cooldown before re-admission
   *   - `fxIntendedCurrency`    — THE SUBTLE ONE. `resolveIntent` re-pins the
   *                               persisted intent and never consults the
   *                               settings service, so leaving it behind
   *                               re-stamps the SAME stale currency: the bug
   *                               looks fixed and is not
   *   - `fxRule`                — written as a pair with the intent by
   *                               `claimFxIntentIfAbsent`
   *
   * Guarded on `reportingCurrency IS NOT NULL OR fxIntendedCurrency IS NOT
   * NULL OR fxStampedAt IS NOT NULL` (#2775) so it is idempotent under a
   * re-delivered driver job and can never touch a row carrying NO FX STATE AT
   * ALL — a virgin order is in the mismatch population too, and needs only the
   * enqueue.
   *
   * The guard is deliberately NOT "was this row ever stamped". Two ordinary
   * shapes carry a pinned intent while carrying no figure, and both are inside
   * {@link findCurrencyMismatchOrderRefsAfter}'s population:
   *   - DEFERRED       — an intent was pinned, then the rate provider blipped
   *   - TERMINAL-MARKED — `fxStampedAt` set with `reportingCurrency` still
   *                      `NULL`, which {@link countRemainingCurrencyMismatch}
   *                      counts explicitly as `terminalMarked`
   * A figure-only guard skipped exactly those rows, left the stale intent
   * standing, and had the child job re-stamp the currency the operator just
   * moved away from — so the run's completion poll could never reach zero and
   * closed `failed` blaming rate resolution.
   */
  clearFxStampForRestatement(internalOrderId: string): Promise<boolean>;

  /**
   * TEST-FIXTURE-ONLY (#2855). Stamps `taxRateEra = 'pre-rollout'` on one
   * order so a non-production install can reach the `tax-a` / `tax-c`
   * analytics coverage states with a fresh, flow-seeded order — no ingestion
   * path writes this column going forward (it was set exactly once, by a
   * historical backfill migration), so without this seam those states are
   * structurally unreachable by any real order.
   *
   * Guarded on `"taxRateEra" IS DISTINCT FROM 'pre-rollout'`, the same
   * idempotency shape {@link clearFxStampForRestatement} uses: a row already
   * in the target state matches nothing and reports `false`, so a repeated
   * call is a no-op rather than a second, redundant write.
   *
   * Deliberately NOT role/env-aware — this is a dumb, narrow conditional
   * writer, same as its precedent. The `@Roles('admin')` + `OL_ALLOW_TEST_FIXTURES`
   * double gate lives in `OrderTestFixtureService`, one layer up.
   */
  stampPreRolloutEraForTesting(internalOrderId: string): Promise<boolean>;

  /**
   * The mismatched population still remaining in `filters`' scope,
   * partitioned by whether the FX pipeline already reached a terminal answer
   * (#2468) — what a restatement run's completion poll reads to decide
   * `resolved` vs `failed`, and what a `failed` run's `detail` is built from.
   *
   * The partition is `fxStampedAt IS NOT NULL` over rows that still carry no
   * figure. That marker is the ONLY durable evidence of a terminal FX answer:
   * the reason itself (`FX_STAMP_TERMINAL_REASONS`) is logged by
   * `marketplace.order.fxStamp` and never persisted, so a run's failure
   * detail reports these counts and names that job rather than asserting a
   * specific reason it cannot prove.
   */
  countRemainingCurrencyMismatch(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<FxRestatementRemainingSummary>;

  /**
   * One keyset page of `order_records` for the `searchText` reindex pass
   * (#3507 G03-14): rows with `internalOrderId > afterInternalOrderId` (or from
   * the start when `null`), ascending, at most `limit`. Narrowed to the three
   * columns the pass needs — the snapshot to re-derive from and the stored text
   * to compare against — and NOT filtered on the text: the derivation is
   * application code, so "does this row disagree" can only be answered after
   * reading it.
   */
  findSearchTextReindexPage(
    afterInternalOrderId: string | null,
    limit: number
  ): Promise<OrderSearchTextReindexRow[]>;

  /**
   * Conditionally rewrite `searchText` for each entry (#3507 G03-14), guarded
   * on the row still holding `expectedSearchText` — a concurrent ingestion that
   * already rewrote it wins. `updatedAt` is deliberately left untouched: the
   * text is derived data, and bumping the timestamp would reorder every
   * "recently updated" view by an internal reindex nobody performed. Returns
   * how many rows were actually rewritten.
   */
  rewriteSearchText(rewrites: readonly OrderSearchTextRewrite[]): Promise<number>;

  /**
   * Orders of one source whose buyer data is due for removal (#4178): not yet
   * redacted, and whose retention anchor - the ship-by deadline, else the
   * placement, else the first write - is before `anchorBefore`. Oldest first,
   * at most `limit`. Frontier-as-query: a redacted row leaves the set, so no
   * cursor is needed.
   */
  findBuyerDataRetentionCandidates(input: {
    sourceConnectionId: string;
    anchorBefore: Date;
    limit: number;
  }): Promise<OrderBuyerDataRetentionCandidate[]>;

  /**
   * Remove an order's buyer data (#4178): the redacted snapshot and search text
   * are written, the buyer note and tax id are cleared, an operator's address
   * edit is dropped from the overlay, `hasBuyerNote` is cleared, and
   * `buyerDataRedactedAt` and `personalDataErasedAt` are stamped (a redaction
   * is an erasure, so every guard keyed on the latter covers it). Guarded on
   * both being NULL, so it happens once and an already erased order is left
   * alone; returns whether it did. `updatedAt` is left alone (the order did not change).
   */
  redactBuyerData(redaction: OrderBuyerDataRedaction): Promise<boolean>;

  /** Whether the order's buyer data was already removed (#4178). Unknown order: `false`. */
  isBuyerDataRedacted(internalOrderId: string): Promise<boolean>;
}

