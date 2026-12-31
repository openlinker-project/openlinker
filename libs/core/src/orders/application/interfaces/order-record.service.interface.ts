/**
 * Order Record Service Interface
 *
 * Defines the contract for order record persistence operations.
 * This interface specifies the methods needed for persisting order records
 * with PII-aware snapshot handling and sync status tracking.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { DisplayStatusKind } from '../../domain/types/display-status.types';
import type { OrderActivity } from '../../domain/types/order-activity.types';
import type { LineExpansion } from '@openlinker/core/products';
import type { LineCostCandidate } from '../../domain/order-line-cost-snapshot';
import type { ApplyOrderEditInput } from '../../domain/types/order-edits.types';
import type { ObservedSourcePaymentMethod } from '../../domain/types/observed-source-payment-method.types';
import type { PaymentMethod } from '../../domain/types/payment-method.types';
import type { Order } from '../../domain/types/order.types';
import type { OrderRecord, OrderSyncStatus } from '../../domain/entities/order-record.entity';
import type { IncomingOrder } from '../../domain/types/incoming-order.types';
import type {
  FailedSyncValueSummary,
  OrderHealthSummaryFilters,
  OrderRecordFilters,
  OrderRecordPagination,
  OrderRecordStatus,
  PaginatedOrderRecords,
  SalesDocumentMatchedRuleWrite,
} from '../../domain/types/order-record.types';
import type { FulfillmentRollupState } from '../../domain/types/order-fulfillment.types';
import type { FulfillmentBlock, FulfillmentBlockReason } from '@openlinker/core/fulfillment';
import type { DestinationRoutingBlock } from '../../domain/types/destination-routing-block.types';
import type { FulfillmentRoutingSkipReason } from '../../domain/types/fulfillment-routing-eligibility.types';
import type { HeldOrderRef } from '../../domain/ports/order-record-repository.port';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';
import type {
  SalesDocumentBlock,
  SalesDocumentMarketDiscovery,
} from '@openlinker/core/sales-documents';
import type { OrderAmendmentChange } from '../../domain/order-amendment-diff';
import type { DeliveryCountryFact } from '../../domain/types/delivery-country-facts.types';
import type {
  HourlyTrendPoint,
  SalesAnalyticsFilters,
  SalesAndChannelAnalytics,
} from '../../domain/types/order-sales-analytics.types';
import type {
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
} from '../../domain/types/order-pipeline.types';
import type {
  TopProductFilters,
  TopProductsResult,
  VariantSalesResult,
} from '../../domain/types/top-products.types';
import type {
  CoverageDetectionPagination,
  PaginatedCurrencyMismatchOrders,
  PaginatedProductMatchingErrorOrders,
  CoverageConnectionAggregateRow,
} from '../../domain/types/coverage-detection.types';

export interface IOrderRecordService {
  /**
   * Orders placed in OpenLinker since `since` that mention any of the SKUs
   * (#3962) - matched like the orders list search.
   */
  countOrdersForSkusSince(skus: readonly string[], since: Date): Promise<number>;

  /**
   * Persist order record with PII-aware snapshot
   *
   * Creates a snapshot of the order that respects OL_STORE_PII configuration.
   * If PII storage is disabled, sensitive fields (email, names, addresses) are
   * nulled out in the snapshot.
   *
   * @param order - Unified order with internal IDs
   * @param sourceConnectionId - Source connection ID (where order originated)
   * @param sourceEventId - Optional source event ID
   * @param sourceExternalUrl - Optional deep link to the order in the source
   *   platform's UI (#1713), built by the source adapter; persisted onto the
   *   snapshot as `sourceExternalUrl`.
   * @param lineCostCandidates - Eligible variant costs by variantId (#3588), used only
   *   for the `order_line_items` cost snapshot; never written to the order snapshot.
   * @returns Persisted order record
   */
  persistOrder(
    order: Order,
    sourceConnectionId: string,
    sourceEventId: string | null,
    sourceExternalUrl?: string | null,
    lineCostCandidates?: ReadonlyMap<string, LineCostCandidate>
  ): Promise<OrderRecord>;

  /**
   * Update sync status for a destination
   *
   * Updates the sync status for a specific destination connection after
   * order sync completes (successfully or with error).
   *
   * @param internalOrderId - Internal order ID
   * @param destinationConnectionId - Destination connection ID
   * @param status - Sync status
   */
  updateSyncStatus(
    internalOrderId: string,
    destinationConnectionId: string,
    status: OrderSyncStatus
  ): Promise<void>;

  /**
   * Persist raw incoming snapshot before item resolution.
   *
   * Called immediately after ID resolution but before offer→variant mapping.
   * Sets recordStatus='awaiting_mapping'. Once all items resolve (on a
   * retry, or on re-ingestion after an unlisted offer gets mapped, #4040),
   * persistOrder() upserts with recordStatus='ready'.
   *
   * The orderSnapshot stores the raw IncomingOrder — items retain external offer
   * refs and do NOT contain internal product/variant IDs.
   */
  persistIncomingSnapshot(
    incoming: IncomingOrder,
    internalOrderId: string,
    customerId: string | null,
    sourceConnectionId: string,
    sourceEventId: string | null
  ): Promise<OrderRecord>;

  /**
   * Get order record by ID
   *
   * Retrieves a persisted order record for retry/debug purposes.
   *
   * @param internalOrderId - Internal order ID
   * @returns Order record or null if not found
   */
  getOrderRecord(internalOrderId: string): Promise<OrderRecord | null>;

  /**
   * Filtered, paginated list of order records (#834). The cross-context
   * surface the shipping branch-1 sync service uses to enumerate
   * destination-matched records — repository ports are forbidden across
   * context boundaries per architecture-overview.md § "Cross-context
   * dependencies in core", so callers go through this service method
   * instead. Delegates to `OrderRecordRepositoryPort.findMany`.
   */
  findMany(
    filters: OrderRecordFilters,
    pagination: OrderRecordPagination
  ): Promise<PaginatedOrderRecords>;

  /**
   * Batch-find order records by internal order ID (#1995). The cross-context
   * surface for a page-scoped join (e.g. the Shipments/Invoices lists'
   * `orderSummary` projection) — repository ports are forbidden across context
   * boundaries per architecture-overview.md § "Cross-context dependencies in
   * core", so callers go through this service method instead of
   * `OrderRecordRepositoryPort.findByIds` directly. Ids with no matching
   * record are simply absent from the result. Delegates to
   * `OrderRecordRepositoryPort.findByIds`.
   */
  findByIds(internalOrderIds: string[]): Promise<OrderRecord[]>;

  /** The status each order's badge shows (#4666), by order id. Unknown ids are left out. */
  getDisplayStatuses(internalOrderIds: string[]): Promise<Map<string, DisplayStatusKind>>;

  /**
   * Internal ids of the orders whose source order number is exactly
   * `orderNumber` (#4416) - the automation run log's exact-number search.
   * Blank input answers `[]`, never every order.
   */
  findInternalIdsByOrderNumber(orderNumber: string, limit?: number): Promise<string[]>;

  /**
   * Batch earliest-order-date lookup by source connection (#2083). The
   * cross-context surface `analytics-trust`'s coverage-window read uses —
   * repository ports are forbidden across context boundaries per
   * architecture-overview.md § "Cross-context dependencies in core", so
   * callers go through this service method instead of
   * `OrderRecordRepositoryPort.findEarliestOrderDateByConnection` directly.
   * A connection absent from the returned Map has zero ingested orders.
   * Deliberately includes every `recordStatus` (including `source_deleted` /
   * `awaiting_mapping` / `failed` / cancelled) — a coverage/freshness fact
   * about the connection's oldest ingested order, not a health or revenue
   * figure, so no administrative-bucket exclusion applies.
   */
  getEarliestOrderDateByConnection(connectionIds: string[]): Promise<Map<string, Date>>;

  /** Orders placed today and the time of the last one, per account. One read for all of them. */
  getActivityByConnection(
    connectionIds: readonly string[],
    timeZone: string
  ): Promise<Map<string, OrderActivity>>;

  /**
   * Native payment identifiers a connection's orders carried since `since`
   * (#3774), grouped case-insensitively, most frequent first, capped at `limit`.
   * Feeds the operator's payment-method map discovery.
   */
  listObservedSourcePaymentMethods(
    connectionId: string,
    since: Date,
    limit: number
  ): Promise<ObservedSourcePaymentMethod[]>;

  /**
   * Apply a new payment-map entry to the orders already waiting on it (#3775):
   * every order of the connection carrying `sourcePaymentMethod` (compared
   * normalised) that still reads `unknown` and has no courier label and no
   * sales document gets `method`, plus the COD facts ingestion would have
   * written. Returns how many orders were filled. Never touches an order the
   * platform classified, and never re-fills an order already filled.
   */
  fillUnknownPaymentMethodForKey(
    connectionId: string,
    sourcePaymentMethod: string,
    method: PaymentMethod
  ): Promise<number>;

  /**
   * How many orders carry at least one COUNTED OMS inert state (#2352/#2353)?
   *
   * The cross-context seam for the `Needs attention (N)` count on the
   * who-decides surface — the `getEarliestOrderDateByConnection` (#2083) and
   * `getFailedSyncValueSummary` (#1983) precedent: a sibling context reads
   * through this interface, never `OrderRecordRepositoryPort`, which is an
   * intra-context contract.
   *
   * Install-wide and unscoped, deliberately distinct from the filter-scoped
   * `omsAttention` count in the orders summary aggregate: the who-decides page
   * has no filter scope to pass, and inventing one would make its number depend
   * on a scope no operator chose. Both read one predicate, so they cannot drift.
   *
   * The ORDER half only — return-scoped states are counted on the returns side.
   */
  countOrdersWithOmsAttention(): Promise<number>;

  /**
   * Which markets the operator has orders from, and how many (#2518, ADR-066).
   *
   * A clean instance has no sales-document routing, and nothing today says
   * which markets need a decision - the failure is invisible until someone
   * notices no documents exist. OpenLinker already knows where its orders are
   * routed, so this derives the answer instead of asking for it.
   *
   * The cross-context surface the sales-document settings page uses -
   * repository ports are forbidden across context boundaries per
   * architecture-overview.md, so `apps/api` goes through this method rather
   * than `OrderRecordRepositoryPort.countOrdersByRoutingCountrySince`.
   *
   * A READ, and only a read: it creates no rule, no country default and no
   * routing. It also does not classify - a country with configured routing and
   * one without are both returned, and joining these rows against
   * `listConfiguredCountries` is the caller's job. `now` defaults to the system
   * clock; pass it explicitly in tests.
   */
  discoverSalesDocumentMarkets(now?: Date): Promise<SalesDocumentMarketDiscovery>;

  /**
   * What one source connection's orders since `since` say about each delivery
   * country (#3907, ADR-082 decision 8): counts, VAT rates seen, currency and
   * an anonymous example order. Read-only, carries no buyer data, capped at 20
   * countries, most orders first.
   */
  getDeliveryCountryFacts(sourceConnectionId: string, since: Date): Promise<DeliveryCountryFact[]>;

  /**
   * Push a per-order fulfillment rollup (#1108) onto the order record. The
   * cross-context surface the shipping context calls after a shipment-status
   * change (`shipping → orders`, via this service — never the repository port).
   * Best-effort/idempotent; a missing order row is a no-op.
   *
   * A shipped state fires `order.shipped` (#3554), once per order, claimed on
   * `shippedNotifiedAt`. The announcement WAITS for a parcel that has left with a
   * tracking number: pass `readyToAnnounce: false` while there is none (a label is
   * only printed, or a carrier such as InPost has yet to mint the number), and the
   * trigger is left for {@link notifyShippedIfPending}. `delivered` announces
   * regardless, since the parcel has arrived. Omitting `options` announces
   * immediately, which is the pre-wait behaviour.
   */
  updateFulfillmentState(
    internalOrderId: string,
    fulfillmentState: FulfillmentRollupState,
    options?: { readyToAnnounce?: boolean }
  ): Promise<void>;

  /**
   * Fire `order.shipped` if the order is shipped and has not announced it yet
   * (#3554). For the shipping context to call once the wait is over: the
   * tracking number arrived, or it never did and the grace period ran out.
   * Best-effort: never throws, and a second call is a no-op.
   */
  notifyShippedIfPending(internalOrderId: string): Promise<void>;

  /**
   * Fire the `order.received` automation trigger (#3554, D8) for an order
   * persisted for the first time. Best-effort: never throws. The fact's instant
   * is the order's own `placedAt` (falling back to `createdAt`), so the rule
   * retroactivity floor keeps an imported back catalogue from firing;
   * `receivedAt` is only the evaluation clock.
   */
  notifyOrderReceived(record: OrderRecord, receivedAt: Date): Promise<void>;

  /**
   * Fire `order.paid` and `order.cancelled` (#4472) when an ingestion moved the
   * order into either state: `previous` is the record read before the write,
   * `record` the one after. Runs under the ingestion lock, so a re-poll that
   * finds the order already paid or cancelled fires nothing. Best-effort.
   */
  notifyIngestionTransitions(
    previous: OrderRecord | null,
    record: OrderRecord,
    now: Date
  ): Promise<void>;

  /**
   * Fire the `order.document_issued` automation trigger (#3554) once the
   * order's originating invoice or fiscal receipt is issued. Best-effort:
   * never throws; a missing order is a no-op.
   */
  notifyDocumentIssued(internalOrderId: string, issuedAt: Date): Promise<void>;

  /**
   * Record why item resolution failed at ingestion (#1689), honestly
   * classifying the record as `'awaiting_mapping'` (an ordinary, self-healing
   * gap) or `'source_deleted'` (a permanently unresolvable ref — the mapped
   * variant is deleted at its master). Called by `OrderIngestionService`
   * immediately before it throws so the reason isn't lost to the worker log.
   * No-op (logged, not thrown) when no record exists yet for `internalOrderId`
   * — `persistIncomingSnapshot` always runs first in the ingestion flow, so
   * this is a defensive guard, not an expected path.
   */
  markItemResolutionFailure(
    internalOrderId: string,
    input: { status: OrderRecordStatus; reason: string }
  ): Promise<void>;

  /**
   * "Value stuck in failed syncs" — the needs-attention aggregate (#1983).
   * The cross-context surface `apps/api`'s analytics composition uses —
   * repository ports are forbidden across context boundaries per
   * architecture-overview.md § "Cross-context dependencies in core", so
   * callers go through this service method instead of
   * `OrderRecordRepositoryPort.getFailedSyncValueSummary` directly.
   */
  getFailedSyncValueSummary(filters: OrderHealthSummaryFilters): Promise<FailedSyncValueSummary>;

  /**
   * Durably record the instant this order was cancelled (#1984). Called by
   * `OrderIngestionService.handleSourceCancellation` — the one ingestion path
   * that never calls `persistOrder`/`persistIncomingSnapshot`, and today
   * writes nothing to the order record at all. First-write-wins: a redelivered
   * cancel event or a later re-poll can never overwrite an already-recorded
   * instant. No-op (no throw) when no record exists yet for `internalOrderId`.
   */
  markCancelled(internalOrderId: string, cancelledAt: Date): Promise<boolean>;

  /**
   * Durably record that a cancellation arrived for an order OL has not yet
   * ingested (#2069). Called by
   * `OrderIngestionService.handleSourceCancellation` when
   * `IIdentifierMappingService.getInternalId` resolves nothing — there is no
   * internal order id yet for `markCancelled` to hit, so the signal is keyed
   * on `(sourceConnectionId, externalOrderId)` instead. See
   * `OrderCancellationSignalRepositoryPort` for why no internal id is minted
   * here (minting one would point every downstream trigger at a phantom
   * order — the #2328 lesson for returns attribution).
   *
   * Consumed by `persistIncomingSnapshot` the moment the order is genuinely
   * first (or later) ingested, and applied through the same first-write-wins
   * `markCancelled` pipeline this cancellation-observation path already uses.
   * First-write-wins here too: a redelivered cancel event is a harmless
   * no-op.
   */
  recordEarlyCancellationSignal(
    sourceConnectionId: string,
    externalOrderId: string,
    cancelledAt: Date
  ): Promise<void>;

  /**
   * Record — or clear — why OpenLinker issued no fiscal document for this order
   * (#2100, ADR-041 decision 11: a block is never log-only).
   *
   * Called on EVERY order transition with whatever the auto-issue gate currently
   * answers, `null` included; passing `null` is the clear, and it is the ordinary
   * path rather than an edge case. Also called with `null` from the manual issue
   * endpoints, because fixing the configuration and issuing by hand fires no
   * order transition and would otherwise leave a stale reason on an invoiced
   * order.
   *
   * This is the seam the invoicing context reaches the order through — it must
   * never inject `OrderRecordRepositoryPort` (repository ports are intra-context,
   * per `docs/architecture-overview.md § "Cross-context dependencies in core"`),
   * and `AutoIssueTriggerService` must not inject this token either (its one-way
   * edge, F3). Invoicing REPORTS the block; orders WRITES it.
   *
   * `matchedRule` (#3186) names the `sales_document_rules` row that decided this
   * order's document kind. It is a SEPARATE decision from the block and the
   * instruction is REQUIRED, never defaulted (#3186 review): the gate decides
   * both and passes `{action: 'set'}` — level-triggered exactly like `block`, so
   * a later rule edit or deletion self-corrects the persisted value instead of
   * outliving the decision that produced it — while the manual-issue clear path
   * above decides only the block and passes `{action: 'preserve'}`, because
   * clearing a badge must not also erase why the kind was chosen.
   */
  markSalesDocumentBlock(
    internalOrderId: string,
    block: SalesDocumentBlock | null,
    matchedRule: SalesDocumentMatchedRuleWrite
  ): Promise<void>;

  /**
   * Persist why the fulfilment intercept HELD this order, or clear it (#2396).
   *
   * The `fulfillment` context REPORTS the routing outcome (it is a
   * zero-sibling-edge leaf and may not inject an `orders` service); `orders`
   * WRITES it. That one-way edge is what keeps `fulfillment -> orders` from
   * becoming a DI cycle — the same shape #2100 established for the invoicing
   * gate.
   */
  markFulfillmentBlock(internalOrderId: string, block: FulfillmentBlock | null): Promise<void>;

  /**
   * Persist how a routing decision narrowed this order's destination fan-out
   * (#2703 / #2704), or clear it with `null`.
   *
   * Level-triggered like {@link markFulfillmentBlock}: `OrderSyncService`
   * re-decides on every run and writes the answer INCLUDING `null`, which is
   * what clears a stale reason once the routing configuration is fixed.
   */
  markDestinationRoutingBlock(
    internalOrderId: string,
    block: DestinationRoutingBlock | null
  ): Promise<void>;

  /**
   * Record that the account's own choice of shop decided where this order goes
   * (ADR-093), and drop the entries of other shops that never got it. An entry
   * of a shop that has the order stays.
   */
  markSentToChosenShop(internalOrderId: string, shopIds: readonly string[]): Promise<void>;

  /** Whether {@link markSentToChosenShop} ever ran for the order. */
  wasSentToChosenShop(internalOrderId: string): Promise<boolean>;

  /**
   * #3485 — one keyset page of order ids held with one of `reasons`, for
   * `fulfillment.work.rerouteSweep`. See the repository port for why the page is
   * keyed on `internalOrderId`.
   */
  listOrderIdsByFulfillmentBlockReasons(
    reasons: readonly FulfillmentBlockReason[],
    page: { readonly afterOrderId: string | null; readonly limit: number }
  ): Promise<HeldOrderRef[]>;

  /**
   * #3558 — ids of orders held with one of `reasons` whose line items include
   * `variantId`, for the stock-change re-route. See the repository port.
   */
  listOrderIdsHeldForVariant(
    reasons: readonly FulfillmentBlockReason[],
    variantId: string,
    limit: number
  ): Promise<string[]>;

  /**
   * #3455 — record why the fulfilment intercept deliberately did not route this
   * order while the OMS is on (`own-shop-order`, `shipped-by-other-system`,
   * `mirrored-before-routing`), or clear it with `null`. The write half of
   * "intercept decides, caller persists"; level-triggered.
   */
  markFulfillmentRoutingSkip(
    internalOrderId: string,
    reason: FulfillmentRoutingSkipReason | null
  ): Promise<void>;

  /**
   * Set — or clear — ONE producer's OMS inert state on this order (#2352,
   * first production writer #2712).
   *
   * The THIRD instance of the report-then-write one-way edge this interface
   * already carries, and named `mark*` for the same reason as its two
   * neighbours: the reporting context REPORTS, `orders` WRITES, and the
   * repository method it delegates to is `updateOmsAttention`. Here the
   * reporter is `fulfillment`, a registered zero-sibling-edge leaf that
   * `scripts/check-no-injection-contracts.mjs` forbids from injecting an
   * `orders` service at all — so the sweep returns intents and the worker
   * handler calls this.
   *
   * **Producer-scoped, unlike its two neighbours' whole-row `T | null`.** Three
   * unrelated subsystems write `omsAttention` and an order can genuinely carry
   * two states at once, so a producer's "nothing is wrong" must clear only its
   * OWN entry; a level-triggered scalar would make the count depend on which
   * subsystem ran last.
   *
   * **`indeterminate` is a third outcome, never a clear.** It leaves the stored
   * entry untouched, because clearing on a transient failure erases a true
   * reason and replaces it with silence (#2100).
   */
  markOmsAttention<P extends AuthorityAttentionProducer>(
    internalOrderId: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void>;

  /**
   * Mark this order packed (#2287), stamping the instant and the acting
   * operator. A plain fact — it touches no state column (`recordStatus`,
   * `fulfillmentState`, `slaState`, `OrderHealth` are all untouched) and gates
   * nothing, so it applies to every order including `omp_fulfilled` ones OL
   * never dispatches.
   *
   * Idempotent: a repeat call is a replay that returns the EXISTING stamp and
   * actor rather than re-stamping. Throws `OrderRecordNotFoundException` when
   * no record exists for `internalOrderId` — a missing row is a caller error
   * here (an operator acting on an order), unlike the residual-race tolerance
   * the event-driven writers carry.
   */
  markPacked(internalOrderId: string, packedByUserId: string): Promise<OrderRecord>;

  /**
   * Mark this order's buyer note read (#3538). Fill-once and idempotent, like
   * {@link markPacked}: a repeat returns the record with the FIRST reader's
   * instant and actor untouched. Throws `OrderRecordNotFoundException` for an
   * unknown order.
   */
  markBuyerNoteRead(internalOrderId: string, readByUserId: string): Promise<OrderRecord>;
  /** #3608 - set how many unread buyer-message threads an order has (written by the buyer-messages service). */
  setUnreadBuyerMessages(internalOrderId: string, count: number): Promise<void>;

  /**
   * Mark or unmark this order as a present (#4368). Throws
   * `OrderRecordNotFoundException` for an unknown order; returns the fresh record.
   */
  setGiftOrder(internalOrderId: string, isGiftOrder: boolean): Promise<OrderRecord>;

  /**
   * Clear this order's packed fact (#2287), nulling both columns together.
   * Clearing an already-unpacked order is a no-op that returns the record
   * unchanged; an unknown order throws `OrderRecordNotFoundException`.
   */
  clearPacked(internalOrderId: string): Promise<OrderRecord>;

  /**
   * Merge one operator edit into the order's overlay (#3542). The overlay
   * survives every re-ingestion; `orderSnapshot` stays the channel original and
   * `OrderRecord.orderSnapshot` is the merged, effective view.
   *
   * Returns the record after the write, or `null` when nothing was written (no
   * such order, not `ready`, or a stale `expectedRev`).
   */
  applyOrderEdit(input: ApplyOrderEditInput): Promise<OrderRecord | null>;

  /** Freeze the bundle expansion once at ingestion (#3607); see the repository port. */
  freezeLineExpansion(internalOrderId: string, expansion: LineExpansion): Promise<LineExpansion>;

  /** Open orders per frozen version of one bundle (#3624); see the repository port. */
  countOpenOrdersByBundleVersion(
    bundleVariantId: string
  ): Promise<{ version: number; count: number }[]>;

  /**
   * Record that the source amended this order after it was already ingested
   * (#2283) — a line removed, added or re-quantified, or the shipping address
   * edited. An internal FACT: it moves no status, fires no relay event and gates
   * nothing; it exists because ingestion overwrites the snapshot wholesale and
   * the change would otherwise leave no trace.
   *
   * Callers pass a non-empty change list — an empty one has nothing to record
   * and must not reach here. Last-write-wins (the newest observation is the
   * truthful one) and a re-observation of the SAME change list is suppressed at
   * the write, so it neither bumps `updatedAt` nor re-dates the fact.
   *
   * No-op (no throw) when no record exists for `internalOrderId`: this is
   * event-driven, so it carries the residual-race tolerance the other
   * ingestion-path writers carry rather than the operator-error posture of
   * {@link markPacked}.
   */
  recordAmendment(
    internalOrderId: string,
    observedAt: Date,
    changes: OrderAmendmentChange[]
  ): Promise<void>;

  /**
   * Headline + per-channel sales analytics for a date range (#1987) — the
   * `/analytics` KPI-strip / by-channel-table read. The cross-context surface
   * `apps/api`'s `SalesAnalyticsController` uses — repository ports are
   * forbidden across context boundaries per architecture-overview.md §
   * "Cross-context dependencies in core", so callers go through this service
   * method instead of `OrderRecordRepositoryPort.getDailyOrderAggregates` /
   * `getMedianOrderValue` or `OrderLineItemRepositoryPort.
   * getUnitsSoldByConnection` directly. Composes those three reads with the
   * existing {@link getEarliestOrderDateByConnection} (#2083) for the
   * per-channel coverage signal. Currency-mixing detection and gross/net
   * tax-treatment normalization are deliberately out of scope — see
   * #2049/ADR-040 and a separate tax-normalization effort.
   *
   * `includeBackfilledPreRollout` (#2469) carries the operator's org-wide
   * Net-Sales opt-in for backfilled pre-rollout tax rates (#2461). It is a
   * caller-supplied parameter rather than something this service resolves,
   * because the setting lives in the `analytics` context and `orders` must not
   * import it — see `OrderRecordRepositoryPort.getDailyOrderAggregates`. It
   * defaults to `false`, which is byte-identical to the pre-#2469 figure.
   */
  getSalesAndChannelAnalytics(
    filters: SalesAnalyticsFilters,
    includeBackfilledPreRollout?: boolean
  ): Promise<SalesAndChannelAnalytics>;

  /**
   * Zero-filled hourly revenue + order count over `[from, to)` (#4552), not
   * broken down per connection but filtered by `sourceConnectionId` when given -
   * the `granularity=hour` companion of the headline `trend`. Same population
   * and current-era reporting currency as {@link getSalesAndChannelAnalytics}.
   * Buckets are whole UTC hours, so in a half-hour offset zone (+05:30) the
   * first bucket starts before local midnight. The caller bounds the range.
   */
  getHourlySalesTrend(filters: SalesAnalyticsFilters): Promise<HourlyTrendPoint[]>;

  /**
   * The Start page's order pipeline (#4552). A bound left out defaults to the
   * current UTC day (`from` = today 00:00 UTC, `to` = `from` + 24 h; one bound
   * given, the other is 24 h away). A caller that knows the operator's time
   * zone passes the local day.
   */
  getOrderPipelineSummary(
    filters: Partial<OrderPipelineSummaryFilters>,
    now?: Date
  ): Promise<OrderPipelineSummary>;

  /**
   * Products ranked by revenue or units for a date range, each carrying its
   * own inline per-channel breakdown (#1988) — the read behind
   * `/analytics/top-products`. Same currency-correctness rule as {@link
   * getSalesAndChannelAnalytics}: a product's ranked `revenue` sums only
   * FX-stamped orders; unstamped orders' contribution is surfaced separately
   * via `unconvertedRevenue`/`unconvertedOrderCount`, never silently summed
   * in or dropped. Product-level grouping only — variant-level ranking is a
   * separate, not-yet-scoped read (spec row C3). `includeBackfilledPreRollout`
   * carries the same meaning as in {@link getSalesAndChannelAnalytics}, and is
   * applied at LINE grain here — a pre-existing grain difference, not one the
   * flag introduces.
   */
  getTopProducts(
    filters: TopProductFilters,
    includeBackfilledPreRollout?: boolean
  ): Promise<TopProductsResult>;

  /**
   * One page of T4 `order.dispatch_deadline_near` candidates (#2360) — orders on
   * this connection that still need dispatching and whose deadline falls inside
   * `[now, windowEnd]`.
   *
   * The automation context never reads orders itself; the worker handler
   * composes this read with the emission seam, which is what keeps
   * `automation` free of any sibling-context import (#2100's direction).
   */
  findDispatchDeadlineCandidates(
    connectionId: string,
    input: { windowEnd: Date; now: Date; limit: number; offset: number }
  ): Promise<OrderRecord[]>;

  /**
   * One product's sales split by variant, per channel (#2765) — the
   * drill-down behind the Top Products expand panel, fetched lazily only
   * when an operator actually expands a row (mirrors the products cockpit's
   * own `ProductRowDetail` lazy-query precedent). Never embedded in {@link
   * getTopProducts}'s list response, which pages up to 20 rows at once —
   * running this query eagerly for every row would cost 20× the work for
   * detail almost none of it gets opened.
   *
   * Same currency-correctness rules as {@link getTopProducts}. Catalog
   * metadata (sku/attributes) and stock are NOT part of this core shape —
   * composed at the apps/api layer, same reasoning as `getTopProducts`.
   */
  getTopProductVariantSales(
    productId: string,
    filters: SalesAnalyticsFilters
  ): Promise<VariantSalesResult>;

  /**
   * Data Coverage `'currency'` category drill-down (#2464/#2466) — the
   * cross-context surface `AnalyticsCoverageController`'s
   * `GET /analytics/coverage` uses. Repository ports are forbidden across
   * context boundaries (`docs/architecture-overview.md § Cross-context
   * dependencies in core`), so this thin pass-through to {@link
   * OrderRecordRepositoryPort.findCurrencyMismatchOrders} is the seam.
   * `currentReportingCurrency` is an explicit caller-supplied param rather
   * than resolved internally (unlike {@link getSalesAndChannelAnalytics}),
   * because the same request also threads it into
   * `ITaxCoverageDetectionService`'s call — resolving it twice per request
   * risks the two reads straddling a setting change mid-request.
   */
  getCurrencyMismatchOrders(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedCurrencyMismatchOrders>;

  /**
   * Data Coverage `'currency'` category aggregate-by-connection (#2713) —
   * thin pass-through to {@link
   * OrderRecordRepositoryPort.findCurrencyMismatchOrdersByConnection}, for
   * the same cross-context-boundary reason as {@link
   * getCurrencyMismatchOrders}. Unlike that method, no line-item enrichment
   * runs here — a count carries no `lineProducts` to attach.
   */
  getCurrencyMismatchOrdersByConnection(
    filters: SalesAnalyticsFilters,
    currentReportingCurrency: string
  ): Promise<CoverageConnectionAggregateRow[]>;

  /**
   * Data Coverage `'product-matching'` category drill-down (#2466) — thin
   * pass-through to {@link
   * OrderRecordRepositoryPort.findProductMatchingErrorOrders}, for the same
   * cross-context-boundary reason as {@link getCurrencyMismatchOrders}.
   */
  getProductMatchingErrorOrders(
    filters: OrderHealthSummaryFilters,
    pagination: CoverageDetectionPagination
  ): Promise<PaginatedProductMatchingErrorOrders>;
}
