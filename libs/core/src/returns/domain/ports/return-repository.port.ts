/**
 * Return Repository Port
 *
 * Persistence contract for the return aggregate (#2327, ADR-060).
 *
 * Deliberately THIN. There is still no transition, no counter write and no
 * restock. #2328 widened it with exactly one method — {@link
 * ReturnRepositoryPort.upsertFromSource}, the idempotent update-or-create keyed
 * `(sourceConnectionId, externalReturnId)` that `findByExternalId` and the
 * partial unique index were shipped for. #2330 added the two READ halves of the
 * lifecycle sweep ({@link ReturnRepositoryPort.findForSourceSweep} / {@link
 * ReturnRepositoryPort.countForSourceSweep}) — reads only; the sweep writes
 * through `upsertFromSource` like every other ingestion path. Decline belongs
 * to #2333, the read API to #2334. Each of those widens this port rather than
 * inventing a second one.
 *
 * **A note for #2333 and everything after it: `orders` must never import
 * `returns` back.** The edge runs one way — `returns -> orders`, and today only
 * for `RefundReason` off the `@openlinker/core/orders/types` cycle-breaker
 * sub-barrel. A return-shaped read added to an orders service would close a CJS
 * module-load cycle; it belongs on this context's own service (#2328) instead.
 *
 * @module domain/ports
 */
import type { ReturnRecord } from '../entities/return-record.entity';
import type { ReturnLine } from '../entities/return-line.entity';
import type { ReturnLineEvent } from '../entities/return-line-event.entity';
import type { ReturnCustodyOutcome } from '../domain-services/return-custody-transitions.domain-service';
import type {
  CreateReturnLineEventInput,
  SettleReturnLineEventInput,
} from '../types/return-line-event.types';
import type { CreateReturnLineInput, ReturnMoneyState } from '../types/return-line.types';
import type { CreateReturnRecordInput } from '../types/return.types';
import type { UpsertReturnRecordInput, UpsertReturnResult } from '../types/return-upsert.types';
import type { ReturnSourceSweepFilter, ReturnSweepCandidate } from '../types/return-sweep.types';
import type { ReturnReattributionCandidate } from '../types/return-reattribution.types';
import type {
  OpenReturnOrderSummary,
  ReturnBucketCounts,
  ReturnListFilter,
  ReturnStageCounts,
} from '../types/return-query.types';
import type {
  RefundPaymentRetryClaim,
  ReturnRefundPaymentTrace,
} from '../types/return-refund-payment.types';
import type { ReturnSegmentCounts } from '../types/return-segment.types';
import type { ReturnReasonsReport, ReturnTabCounts } from '../types/return-query.types';
import type { ReturnTimelineEntriesForOrder } from '../types/return-timeline-entry.types';
import type {
  AuthorityAttentionOutcome,
  AuthorityAttentionProducer,
} from '@openlinker/core/fulfillment-authority';

export interface ReturnRepositoryPort {
  /**
   * Persist one return header and its lines in a single transaction — a header
   * without its lines is not a return, so a partial write must not be
   * observable.
   */
  create(input: CreateReturnRecordInput): Promise<ReturnRecord>;

  /** Hydrates the aggregate with its lines, ordered by `lineIndex`. */
  findById(id: string): Promise<ReturnRecord | null>;

  /**
   * The source-keyed lookup #2328's update-or-create needs.
   *
   * `externalReturnId` is non-nullable HERE even though the column is nullable:
   * a NULL external id identifies nothing, so "find the return with no external
   * id on this connection" would match an arbitrary member of a set. #2328's
   * gate RESOLVED the open question this docblock used to carry: an id-less
   * source IS given a synthetic key, minted ADAPTER-side — see
   * {@link ReturnRepositoryPort.upsertFromSource}.
   */
  findByExternalId(
    sourceConnectionId: string,
    externalReturnId: string
  ): Promise<ReturnRecord | null>;

  /**
   * The source-assigned return numbers of these returns, keyed by return id
   * (#4416). ONE batched read for a page, headers only. A return with no
   * external id maps to `null`; an id that names no return is absent.
   */
  findExternalReturnIds(ids: readonly string[]): Promise<Map<string, string | null>>;

  /**
   * Ids of the returns carrying exactly this source number, across every
   * connection (#4416). Capped; blank input answers `[]`.
   */
  findIdsByExternalReturnId(externalReturnId: string, limit: number): Promise<string[]>;

  /**
   * #4624 E3: the returns a scanned label code names, newest first: the
   * OpenLinker id, the source's return id, the source's reference number, a
   * waybill anywhere in the stored source payload (6+ characters, matched as a
   * whole JSON string), or a line SKU. Each id once, with what matched first.
   */
  findIdsByScanCode(
    code: string,
    limit: number
  ): Promise<
    Array<{ returnId: string; matchedBy: 'id' | 'return-id' | 'reference' | 'waybill' | 'sku' }>
  >;

  /**
   * #4624 E3: returns with a line of one of these variants still expected to
   * arrive (received below advised, line not written off), newest first.
   */
  findIdsAwaitingVariants(variantIds: readonly string[], limit: number): Promise<string[]>;

  /**
   * #4624 E3: append an operator line to an existing return - a product that
   * came in the parcel but was not in the return. Takes an index far above any
   * source line (`OPERATOR_LINE_INDEX_BASE`), so a later source re-sync, which
   * upserts by index, can never overwrite it. Records a `line_added` act.
   */
  appendOperatorLine(
    returnId: string,
    line: Omit<CreateReturnLineInput, 'lineIndex'>,
    actorUserId: string | null
  ): Promise<ReturnLine>;

  /**
   * The idempotent update-or-create ingestion writes through (#2328).
   *
   * Header and lines in ONE transaction, one statement per table — a re-sync of
   * the same return converges on the same rows rather than accumulating
   * duplicates.
   *
   * ## The key, and why the adapter must synthesise one
   *
   * The conflict target is the PARTIAL index
   * `("sourceConnectionId", "externalReturnId") WHERE "externalReturnId" IS NOT
   * NULL`, so the statement carries that predicate too — a bare conflict target
   * does not match a partial index. NULLs are distinct under it by design (an
   * id-less source must be able to hold many returns), which is exactly why a
   * NULL key has no conflict target and would duplicate unboundedly. Core
   * therefore REFUSES a null/blank key rather than writing one, and a source
   * that mints no return id (Erli) is given a **synthetic** key by its ADAPTER.
   *
   * That synthetic key MUST be:
   *  - **deterministic** — the same observation yields byte-identical bytes on
   *    every re-sync, or idempotency is lost and the duplication returns;
   *  - **built only from source-stable coordinates** — never a timestamp, a
   *    random value, a page offset or anything that moves between syncs;
   *  - **namespaced** by the source so two sources cannot collide on one
   *    connection. The recorded Erli form is
   *    `erli:{externalOrderId}:{index}`. Its known weakness is accepted and
   *    named: if the source reorders its return array, the positional index
   *    moves and OL sees a different return. No stabler coordinate exists in
   *    that payload, and the alternative — no key at all — is strictly worse.
   *
   * ## What this write may and may not touch
   *
   * Source-owned fields are refreshed verbatim (latest-wins). `openedAt` and
   * `internalOrderId` are applied with COALESCE, so a later write may fill them
   * in but never blank them back out — attribution is MONOTONIC, and a failed
   * re-resolve must not re-orphan a return that was already attributed.
   * `origin` and `sourceConnectionId` are insert-only. The OL-owned timestamps
   * `authorizedAt` / `declinedAt` / `closedAt` and every Wave-2 line column
   * (the counters beyond `quantityAdvised`, custody, money, disposition,
   * `receivedAt`, `disposedAt`, `resolvedOrderLineId`) appear in NEITHER half —
   * see the implementation's enumeration docblock.
   *
   * A line the source stops reporting is LEFT IN PLACE, not deleted: deleting
   * would erase the record of a parcel that may already be in the building.
   *
   * The returned record reports the three OL-owned timestamps as `null`
   * whatever the row holds, because the statement did not write them; a caller
   * needing their true value re-reads via {@link ReturnRepositoryPort.findById}.
   */
  upsertFromSource(input: UpsertReturnRecordInput): Promise<UpsertReturnResult>;

  /**
   * The operator's orphan bucket: returns OL could not attribute to an order,
   * newest first. Backed by the partial index
   * `IDX_returns_orphans (createdAt DESC) WHERE "internalOrderId" IS NULL`,
   * which is this exact query. Headers only — the bucket is a triage list, and
   * hydrating every line for it would be N+1 for data the list does not render.
   */
  listOrphans(limit: number, offset: number): Promise<ReturnRecord[]>;

  /**
   * How many returns are orphaned right now — the operator's attention number (#2332).
   *
   * The same `internalOrderId IS NULL` predicate {@link ReturnRepositoryPort.listOrphans}
   * uses, over the same `IDX_returns_orphans` partial index, because it is the same
   * question asked for a count instead of a page. Deliberately NOT connection-scoped:
   * `listOrphans` is connection-agnostic, and a deployment-wide attention number is what
   * the bucket is for; a per-connection breakdown is additive later if a surface needs
   * one.
   */
  countOrphans(): Promise<number>;

  /**
   * One page of orphans worth re-checking against `identifier_mappings` (#2332).
   *
   * Filtered to orphans on ONE connection that still carry a source order reference —
   * see {@link ReturnReattributionCandidate} for why a NULL `externalOrderId` is excluded
   * rather than scanned forever. Headers projection only; the pass renders nothing.
   *
   * Ordered `createdAt DESC, id ASC`. **Note this is the OPPOSITE direction to
   * {@link ReturnRepositoryPort.findForSourceSweep}, which is oldest-first, and the
   * difference is deliberate rather than an oversight in one of them**: that sweep asks
   * "which return has been open longest without a re-read", so oldest-first is fairest;
   * this one asks "whose order is most likely to have just arrived", and that is the
   * RECENT orphan — an orphan from six months ago is one whose order was probably never
   * going to be ingested at all. The `id ASC` tiebreak keeps the scan offset meaning the
   * same thing between runs either way.
   */
  findOrphansForReattribution(
    sourceConnectionId: string,
    limit: number,
    offset: number
  ): Promise<ReturnReattributionCandidate[]>;

  /**
   * How many rows match the same candidate filter — the total a scan offset wraps
   * against. Separate from the page read for the reason
   * {@link ReturnRepositoryPort.countForSourceSweep} is, and built from the same shared
   * private query so the page and the total can never diverge.
   */
  countOrphansForReattribution(sourceConnectionId: string): Promise<number>;

  /**
   * Attribute an orphan to an order — a CONDITIONAL update, answering whether it won.
   *
   * `WHERE "id" = $1 AND "internalOrderId" IS NULL`, reporting `affected > 0` (the
   * `ShipmentRepository.claimWaybillRelay` shape, #1947). The `IS NULL` arm does two
   * jobs. It serialises this pass against a concurrent `upsertFromSource` that may be
   * filling the same column — the loser learns it lost rather than overwriting. And it
   * is what keeps attribution **monotonic**: this method can only ever fill the value in,
   * never change one, so no reconcile can re-point a return at a different order.
   *
   * A `false` return is therefore a SUCCESS from the operator's point of view (the
   * return is attributed, just not by this call) and the pass counts it
   * `alreadyAttributed`, never `unresolved` and never `failed`.
   */
  claimAttribution(
    id: string,
    internalOrderId: string,
    /**
     * OPTIONAL operator provenance (#2372). Supplied by
     * `IReturnsService.matchOrphanToOrder`, omitted by the #2332 background
     * reconcile — which is exactly the distinction the two columns exist to make.
     * Optional so the reconcile's existing two-argument call is source-compatible
     * (the `listExternalIdsByConnection` page-argument precedent, #2219); with it
     * absent the emitted statement is byte-identical to the pre-#2372 one.
     */
    match?: ReturnAttributionMatch
  ): Promise<boolean>;

  /**
   * Claim a line's resolved order line (#3171) — the `orderSnapshot.items[].id`
   * it came from.
   *
   * Fill-in-when-NULL, never a correction, and for the same reason
   * `claimAttribution` is monotonic: a failed or later re-resolve must not be
   * able to un-resolve a line that already carries an answer. The predicate IS
   * the guarantee, so nothing reads the column and then decides in application
   * code.
   *
   * `false` is an ordinary outcome, not an error — it means the line already
   * held a resolution (a concurrent claim, or a re-ingestion arriving after the
   * first resolve). Deliberately NOT reported as a failure, because the desired
   * end state was reached either way (the #2332 `alreadyAttributed` counter's
   * reasoning).
   *
   * Note the column stays absent from BOTH halves of `upsertFromSource`: it is
   * core-resolved and must never be echoed from a source payload, which is why
   * this is its own narrow write rather than a field on the upsert input.
   *
   * `catalogIdentity` (#3450) denormalizes the winning order line's already-
   * resolved `productId` / `variantId` onto the SAME row in the SAME
   * statement — the `resolvedProductId` / `resolvedVariantId` columns — so
   * restock target resolution can use them without a live order-snapshot
   * read. Optional and independent of the claim guard: an omitted value
   * simply leaves those two columns `NULL`, exactly as they were before this
   * parameter existed.
   */
  claimOrderLineResolution(
    returnLineId: string,
    orderLineId: string,
    catalogIdentity?: { productId?: string; variantId?: string }
  ): Promise<boolean>;

  /**
   * Backfill catalogue identity onto a line that already carries a
   * `resolvedOrderLineId` from BEFORE those two columns existed (#3450).
   *
   * A DIFFERENT claim from {@link claimOrderLineResolution}: that one's guard
   * is `resolvedOrderLineId IS NULL`, which is exactly the state an
   * already-resolved legacy line does NOT have, so it can never be re-entered
   * through the normal path — `resolveOrderLinesForReturn` skips it as
   * `alreadyResolved` before the claim is ever attempted. Without this second,
   * narrower conditional UPDATE (`resolvedOrderLineId IS NOT NULL AND
   * resolvedProductId IS NULL`), every return line resolved before this
   * column existed would stay on the sku-only restock-target fallback
   * forever — the exact bug #3450 reports, permanently unfixed for the
   * historical backlog.
   *
   * The guard keys on `resolvedProductId` ALONE, deliberately asymmetric with
   * the restock read (which requires both ids): a product-only resolution
   * writes `resolvedVariantId = null` and is then permanently excluded from
   * this pass, which is correct — re-backfilling would write the same nulls,
   * and such a line takes the sku fallback by design. Do NOT "tighten" the
   * guard to `resolvedVariantId IS NULL`: every product-only line would then
   * match on every pass and the backfill would re-run forever.
   *
   * `false` is ordinary: a concurrent backfill already won, or the row was
   * resolved by a later release that populated the columns already — nothing
   * to do either way, not a failure.
   */
  backfillResolvedCatalogIdentity(
    returnLineId: string,
    catalogIdentity: { productId?: string; variantId?: string }
  ): Promise<boolean>;

  /**
   * Stamp `authorizedAt` at most once (#2372).
   *
   * Conditional on `"authorizedAt" IS NULL` — the `claimDeclinedAt` /
   * `claimWaybillRelay` shape — and **this single statement is the whole
   * at-most-once guarantee**, not the ADR-044 proposal slot and not a lock, in the
   * same way `claimRefundAttempt` is for money. Reports `affected > 0`.
   *
   * Claim-only, no release: an authorization does not become untrue.
   *
   * The caller passes OL's OWN clock here, and that is correct — an operator
   * authorizing a return OL itself authored is an act performed inside
   * OpenLinker, unlike `claimDeclinedAt`, which must carry the SOURCE's instant.
   */
  claimAuthorizedAt(id: string, at: Date): Promise<boolean>;

  /**
   * Set — or clear — ONE producer's OMS inert state on this return (#2352).
   *
   * Level-triggered PER PRODUCER: `{ kind: 'none' }` means *"I have nothing to
   * report"* and removes only this producer's entry, never the row's, because
   * several unrelated producers share the column and each one's clear is honest
   * only about its own question. `{ kind: 'indeterminate' }` leaves the stored
   * entry alone — clearing on a transient failure erases a true reason and
   * replaces it with silence (#2100).
   *
   * `since` is preserved across a change of reason within one episode, so the
   * operator-facing age does not reset when a reason is refined.
   *
   * Never used for the ORPHAN state: that is derived from `internalOrderId IS
   * NULL` (`ReturnRecord.isOrphan()`) and must have exactly one definition.
   *
   * No-op (no throw) when the return row does not exist.
   *
   * `outcome` is generic in the producer, so a producer can persist only the state
   * {@link AUTHORITY_ATTENTION_PRODUCER_REASONS} assigns it: a DERIVED state (one the
   * read model recomputes from config on every read) and a peer producer's state are
   * both unrepresentable here rather than merely discouraged.
   */
  updateOmsAttention<P extends AuthorityAttentionProducer>(
    id: string,
    producer: P,
    outcome: AuthorityAttentionOutcome<P>
  ): Promise<void>;

  /**
   * Record whether a complaint's item must come back (#4624 E4). Only on an
   * undecided complaint; `false` when the row is not one.
   */
  recordComplaintItemReturn(id: string, itemReturn: string, at: Date): Promise<boolean>;

  /**
   * Claim a complaint's decision: a conditional UPDATE on
   * `"complaintDecision" IS NULL`, so two operators cannot both decide.
   * `false` when it was already decided (or the row is not a complaint).
   */
  claimComplaintDecision(
    id: string,
    decision: { decision: string; message: string; at: Date }
  ): Promise<boolean>;

  /** Undo a claim whose channel write failed, only while it is still ours. */
  releaseComplaintDecision(id: string, decision: string, at: Date): Promise<void>;
  /** #4624 E5: claim the one exchange a return may have; `false` when one was already asked for. */
  claimExchange(id: string, connectionId: string): Promise<boolean>;
  /**
   * Record the replacement order's number at its destination. Only onto a
   * claimed exchange with no order yet; `false` when there is none, so a create
   * that finished after its claim was released never lands on a bare row.
   */
  recordExchangeCreated(id: string, externalOrderId: string): Promise<boolean>;
  /** Give the claim back after a create that failed (never after one that succeeded). */
  releaseExchange(id: string): Promise<void>;

  /**
   * One page of returns worth re-reading at the source (#2330, pass 2).
   *
   * Headers-projection only — the sweep re-reads each candidate by its
   * source-native id and never renders a line, so hydrating lines here would be
   * an N+1 for data nothing consumes.
   *
   * Ordered `openedAt ASC, id ASC` — deterministic, so a rolling scan offset
   * means the same thing between runs, and oldest-first so the returns that
   * have been open longest are re-checked first.
   *
   * See {@link ReturnSourceSweepFilter} for why each of its three filters is
   * load-bearing; in particular the age bound is NOT optional.
   */
  findForSourceSweep(
    filter: ReturnSourceSweepFilter,
    limit: number,
    offset: number
  ): Promise<ReturnSweepCandidate[]>;

  /**
   * How many rows match the same filter — the total a scan offset wraps
   * against.
   *
   * Separate from {@link ReturnRepositoryPort.findForSourceSweep} rather than
   * returned alongside it because the count is a full scan of the filtered set
   * while the page is a bounded read; the offer- and shipment-status sweeps
   * draw the same line. A caller composes the two into a
   * `ReturnSourceSweepPage`.
   */
  countForSourceSweep(filter: ReturnSourceSweepFilter): Promise<number>;

  /**
   * Stamp `declinedAt` at most once, from an OBSERVED source confirmation
   * (#2333).
   *
   * Conditional on `"declinedAt" IS NULL` — the `claimWaybillRelay` shape —
   * which is what makes the decline action's double-call safety a database
   * property rather than a service convention, and what serializes the two
   * triggers that can reach it (an operator's action, and a future reconciler
   * stamping from a feed observation). Reports `affected > 0`.
   *
   * **Claim-only; there is no release.** Unlike the waybill relay, a decline is
   * not re-driven: once the source has told OL the return is declined, that fact
   * does not become untrue.
   *
   * The caller MUST pass the SOURCE's own instant. Core never substitutes its
   * own clock here — see `ReturnDeclineResult.declinedAt`.
   */
  claimDeclinedAt(id: string, at: Date): Promise<boolean>;

  /**
   * Stamp `declineAcceptedAt` at most once (#4624): the source accepted a decline
   * OpenLinker sent but reported no instant of its own. OL's clock is correct
   * here - it is OL observing its own request - and the value never fills
   * `declinedAt`. Reports `affected > 0`. `upsertFromSource` stamps the same
   * column when the channel reports a decline made in its own admin
   * (`declinedAtSource`), so both paths leave the receiving worklist alike.
   */
  claimDeclineAccepted(id: string, at: Date): Promise<boolean>;

  /**
   * Units already advised per resolved order line across every return of the
   * order that was not declined, excluding lines written off as never
   * returned (#4624). Keyed by `resolvedOrderLineId`; unresolved lines are not
   * counted.
   */
  sumAdvisedByOrderLine(internalOrderId: string): Promise<Map<string, number>>;

  /**
   * One page of the operator's returns list (#2334) — the general read behind
   * `GET /returns`.
   *
   * **Headers only**, for the reason {@link ReturnRepositoryPort.listOrphans}
   * gives: a list renders no lines, so hydrating them would be an N+1 for data
   * nothing shows. A caller that needs lines has the id and calls
   * {@link ReturnRepositoryPort.findById}.
   *
   * Ordered `createdAt DESC, id ASC` — newest first because a returns list is a
   * triage surface, and the `id ASC` tiebreak so a limit/offset page means the
   * same thing between two requests that straddle a same-millisecond insert.
   *
   * This does **not** replace `listOrphans`. That method is the same question
   * asked with `bucket: 'orphan'` and no other filter, and it stays because it
   * is the narrower read, has its own consumers, and rides
   * `IDX_returns_orphans` unconditionally.
   *
   * **Index coverage, stated plainly because the enumeration would otherwise
   * imply more than is true.** With `sourceConnectionId` present this rides
   * `IDX_returns_connection_created (sourceConnectionId, createdAt)`. With
   * `bucket: 'orphan'` and nothing else it can ride `IDX_returns_orphans`. But
   * the **unfiltered call — which is the frontend's default page load — rides
   * NO index**: it is `ORDER BY "createdAt" DESC` with no predicate, and there
   * is no index on `createdAt` alone. That is accepted for Wave 1c rather than
   * papered over: returns arrive at a fraction of order volume, and adding a
   * `(createdAt DESC)` index is a purely additive follow-up whose migration
   * this read-only slice deliberately does not carry. If the default list ever
   * shows up in a slow-query log, that index is the fix — not a redesign here.
   *
   * See {@link ReturnListFilter} for the rule that an absent filter field adds
   * no arm.
   */
  listReturns(filter: ReturnListFilter, limit: number, offset: number): Promise<ReturnRecord[]>;

  /**
   * The attribution partition over the same filter scope (#2334).
   *
   * ONE query, using a `FILTER (WHERE "internalOrderId" IS NULL)` aggregate, so
   * `total` and `orphan` come from the same scan and cannot disagree under a
   * concurrent write; `attributed` is the subtraction. Two separate `count`s
   * would be two scans AND a way for the chip row to stop adding up.
   *
   * A count over a filtered set is a full scan of that set by nature — the same
   * trade {@link ReturnRepositoryPort.countOrphans} and
   * {@link ReturnRepositoryPort.countForSourceSweep} already make. Stated
   * rather than silently accepted: on a very large `returns` table this is the
   * expensive half of the list request, and the connection-scoped call (the
   * common one) is index-served while the unscoped one is not.
   *
   * The caller passes the filter **with `bucket` already removed** — see
   * {@link ReturnBucketCounts} for why the counts must not be narrowed by the
   * bucket being displayed. This method does not strip it defensively: a filter
   * that arrives carrying a bucket is a caller bug, and silently ignoring a
   * field would make the two reads disagree about what the filter means.
   */
  countReturnsByBucket(filter: ReturnListFilter): Promise<ReturnBucketCounts>;

  /**
   * How many returns sit in each derived operator stage (#2377), over one
   * filter scope.
   *
   * The implementation strips `stage` from the filter itself — the count for the
   * dimension you are NOT looking at must stay truthful, and enforcing that here
   * rather than at each caller is what stops every chip reporting the count of
   * the stage already selected.
   */
  countReturnsByStage(filter: ReturnListFilter): Promise<ReturnStageCounts>;

  /**
   * How many returns sit in each operator-facing segment (#2378), over one
   * filter scope.
   *
   * Segments OVERLAP — `total` is not their sum, and no assertion says it is.
   * Strips `segment` from the filter itself, for the reason
   * {@link countReturnsByStage} strips `stage`.
   */
  countReturnsBySegment(filter: ReturnListFilter): Promise<ReturnSegmentCounts>;

  /** How many returns sit in each list tab (#4624 E7), over `filter` with `tab` removed. */
  countReturnsByTab(filter: ReturnListFilter): Promise<ReturnTabCounts>;

  /** The lines of several returns at once, keyed by return id, in line order (#4624 E7). */
  findLinesForReturns(returnIds: readonly string[]): Promise<Map<string, ReturnLine[]>>;

  /** The reasons report over returns opened since `since` (#4624 E7). */
  reasonsReport(since: Date, topLimit: number): Promise<ReturnReasonsReport>;

  /**
   * All internal order ids currently carrying an `all_open` return (#2998).
   *
   * Backs the `/orders?openReturn=` FILTER: `orders` cannot join `returns`
   * (see this file's class docblock — the edge runs the other way), so the
   * interface layer resolves this id list FIRST and hands it to
   * `OrderRecordFilters.openReturnOrderIds`, exactly as the #3528
   * tracking-number search resolves shipping's answer before asking `orders`.
   *
   * Orphan returns (`internalOrderId IS NULL`) are excluded by construction —
   * `internalOrderId IS NOT NULL` is part of the query, not a caller-side
   * filter, so an orphan can never badge or count an order it isn't attributed
   * to.
   */
  findOpenReturnOrderIds(): Promise<string[]>;

  /**
   * Per-order open-return summary for a PAGE of order ids (#2998) — the badge.
   *
   * ONE query across the whole page, never a per-row lookup — the
   * `getLatestInvoicesForOrders` (#1713) / reservation-shortfall (#2350)
   * precedent. An order absent from the returned map has no open return; an
   * order present always has `openCount >= 1`.
   */
  findOpenReturnSummariesForOrders(
    internalOrderIds: readonly string[]
  ): Promise<Map<string, OpenReturnOrderSummary>>;

  /**
   * One line plus its parent return, WITHOUT a row lock (#2370).
   *
   * For reads that write nothing and for the validation pass the dispose path
   * runs before it crosses the inventory-master boundary. Every write path uses
   * {@link ReturnRepositoryPort.runLineWrite} instead, which locks.
   */
  findLine(lineId: string): Promise<{ line: ReturnLine; record: ReturnRecord } | null>;

  /**
   * Run a custody write against a line held under `SELECT … FOR UPDATE` (#2370).
   *
   * **The lock is the point, and the DB CHECK cannot replace it.** Every custody
   * transition computes `quantityReceived + n` from a value read beforehand, so
   * two concurrent receipts of 3 against `advised: 5` both read 0, both compute
   * 3, and the second write wins — the line records 3, not 6.
   * `CHK_return_lines_quantity_ordering` is silent, because `3 <= 5` is legal:
   * the constraint guarantees no IMPOSSIBLE line is persisted, never that no
   * update is lost. So the read and the write happen inside one transaction with
   * the row locked, and the callback receives the locked state.
   *
   * The callback returns the act to append and, optionally, the custody outcome
   * to apply — optional because a blocked restock IS a disposition that must be
   * recorded while its counters must NOT move (spec § 5.4: the units stay in
   * `quantityReceived`, and the attestation is what later moves them).
   */
  runLineWrite<T>(
    lineId: string,
    /**
     * Decides the write from the LOCKED row. May be synchronous — the decision
     * is a pure transition over state the repository has already read, so
     * nothing inside it needs to await; the implementation awaits the result
     * either way, so an async callback stays legal for a future caller that
     * genuinely needs one.
     */
    write: (locked: {
      line: ReturnLine;
      record: ReturnRecord;
    }) => ReturnLineWriteDecision<T> | Promise<ReturnLineWriteDecision<T>>
  ): Promise<{ event: ReturnLineEvent; result: T }>;

  /**
   * Settle an already-persisted act once the master has answered (#2370).
   *
   * Split from the append because the act is written BEFORE the adapter call —
   * the ADR-056 attempted-predicate ordering — so that a process dying mid-call
   * leaves an `in_doubt` row rather than silence. This is the second half.
   *
   * Takes an OPTIONAL custody outcome for the same reason
   * {@link ReturnRepositoryPort.runLineWrite} does: a success moves the
   * counters, a block does not, and both settle the same act.
   */
  settleLineRestock(
    eventId: string,
    lineId: string,
    patch: SettleReturnLineEventInput,
    /**
     * Computes the custody move from the row as it stands under the lock, or
     * returns `null` to settle the act WITHOUT moving any counter (the blocked
     * branch, spec § 5.4).
     *
     * **A callback rather than a precomputed outcome, and that is the whole
     * point.** A `ReturnCustodyOutcome` carries ABSOLUTE counter values, so one
     * computed from an unlocked read before the master call would write a stale
     * `quantityReceived` back — silently clobbering a `receiveLine` that landed
     * in the meantime. The per-line distributed lock does not cover that case,
     * because receiving takes no lock (it crosses no boundary), so the read and
     * the write have to be inside one locked transaction.
     */
    computeOutcome: (line: ReturnLine) => ReturnCustodyOutcome | null,
    disposition: ReturnLine['disposition']
  ): Promise<ReturnLineEvent>;

  /**
   * Every act on a line whose master write is still unresolved — `blocked` or
   * `in_doubt` (#2370).
   *
   * The attestation's input set, and the derivation behind the operator-facing
   * block flag. Spec § 5.4 requires the badge and its segment to count
   * UNHANDLED blocks only, so this predicate — not "has ever been blocked" — is
   * the one both read through. Rides
   * `IDX_return_line_events_outstanding_restock`.
   */
  findOutstandingRestockEvents(lineId: string): Promise<ReturnLineEvent[]>;

  /**
   * The same question asked of a whole return, for the read surfaces #2376 and
   * #2381 render. One indexed lookup rather than a fan-out over its lines.
   */
  findOutstandingRestockEventsForReturn(returnId: string): Promise<ReturnLineEvent[]>;

  /**
   * Every per-component dispose act of a return (#3933), oldest first per line.
   * The correction proposal's input for crediting a partially returned bundle.
   */
  findComponentActsForReturn(returnId: string): Promise<ReturnLineEvent[]>;

  /**
   * Every stock attestation on a return, oldest first (#2381).
   *
   * The counterpart to the outstanding read, and NOT derivable from it: attesting
   * FLIPS the blocked act's `restockState` to `handled_manually`, so an attested
   * act leaves the outstanding set entirely. Without this, spec § 5.4's
   * post-attestation row — the terminal state of the whole remediation loop —
   * has no source, and the only observable result of *"I handled this myself"*
   * is that the alarm disappears.
   *
   * One indexed lookup, mirroring its sibling. `listLineEvents` is deliberately
   * NOT reused: it is per-line and unfiltered, so rendering one sentence per line
   * would cost N calls returning every act.
   */
  findAttestationsForReturn(returnId: string): Promise<ReturnLineEvent[]>;

  /**
   * Every act on a line, oldest first — the audit narrative #2376's timeline
   * renders, and the proof-of-work a spec sums against the counters.
   */
  listLineEvents(lineId: string): Promise<ReturnLineEvent[]>;

  /**
   * Every return act on ONE order, oldest first (#2383) — the order timeline's
   * source for the returns half.
   *
   * **One query over TWO of the four sources**, not one. The custody acts come
   * from `return_line_events`; `opened` / `declined` are COLUMNS on the very
   * `returns` rows the join already touches, so sourcing them costs a wider
   * projection rather than a second round trip. The header rows are read
   * regardless — `origin`, `externalReturnId` and the source connection are
   * needed by every entry, custody acts included, to say who did a thing.
   *
   * The refund half is deliberately absent: `RefundRecord` lives in `orders`
   * and is read by the service through `IOrderRefundService`, never joined
   * here. `sourceConnectionName` is likewise left `null` for the service to
   * resolve — a repository does not know how to turn a connection id into a
   * display name.
   *
   * Returns empty collections for an order with no returns; never null, never
   * throws on absence.
   */
  findTimelineEntriesForOrder(internalOrderId: string): Promise<ReturnTimelineEntriesForOrder>;

  /**
   * Every return act on ONE return, oldest first (#2646) — the return-detail
   * activity timeline.
   *
   * The SAME query and the SAME projection as {@link
   * ReturnRepositoryPort.findTimelineEntriesForOrder}, differing only in the
   * `WHERE`, so the two surfaces speak one vocabulary by construction.
   *
   * **Keyed on the return, which is what makes it work for an ORPHAN**: an
   * orphan has no `internalOrderId` at all, so the order-scoped read cannot
   * serve it — and an orphan being matched to an order is precisely the act
   * #2372 needs rendered.
   *
   * Returns empty collections for a return id that names nothing; the caller
   * decides whether that is a 404 (it is — a nonexistent return is a fact about
   * the id, not an empty history).
   */
  findTimelineEntriesForReturn(returnId: string): Promise<ReturnTimelineEntriesForOrder>;

  /**
   * Claim the return's refundable lines for ONE refund attempt (#2371, ADR-056).
   *
   * **This single statement is the whole guard.** A conditional UPDATE over the
   * return's lines, restricted to `isRefundAttemptable` states — the
   * `claimAttribution` / `claimWaybillRelay` shape. Two concurrent attempts
   * cannot both claim the same line, so a double refund is impossible even if
   * the surrounding lock expired mid-provider-call; the lock only decides which
   * caller gets a clean answer (see `return-refund-lock.ts`).
   *
   * **Zero claimed ids is the refusal**, and it is deliberately ambiguous
   * between "no lines", "already attempted" and "in doubt" — the caller runs one
   * classifying read on that path to name the cause, which keeps the hot path a
   * single statement.
   *
   * @param targetState what to claim INTO, and the caller decides it from
   *   whether a provider boundary will actually be crossed: `in_doubt` when a
   *   `RefundExecutor` was resolved (the ADR-056 attempted-predicate), or
   *   `triggered` when none exists — because `in_doubt` asserts *boundary
   *   crossed, outcome unobserved*, and claiming it for a call that will never
   *   happen is a false statement about the operator's money. Restricted at the
   *   type level to the two states a claim may legally write.
   */
  claimRefundAttempt(
    returnId: string,
    targetState: Extract<ReturnMoneyState, 'in_doubt' | 'triggered'>,
    at: Date
  ): Promise<string[]>;

  /**
   * Settle the lines an attempt claimed, once the executor has answered (#2371).
   *
   * The second half of the attempted-predicate ordering, mirroring
   * {@link ReturnRepositoryPort.settleLineRestock}.
   *
   * **`fromStates` is REQUIRED and the caller states it explicitly**, because
   * the two callers guard against opposite mistakes and a shared default would
   * silently be wrong for one of them. The trigger's settle passes
   * `['in_doubt']` — it may only resolve the attempt it just claimed, never a
   * line a peer has since OBSERVED. The observation passes
   * `['triggered', 'in_doubt']` — every state in which an attempt stands and a
   * source answer is meaningful — and deliberately excludes `refunded` (already
   * settled; re-stating it would let a stale webhook un-refund a buyer) and the
   * attemptable states (nothing was attempted, so there is nothing to observe).
   *
   * Returns the number of rows actually moved, so a caller can notice a settle
   * that lost its race rather than assuming it landed.
   */
  settleRefundState(
    returnId: string,
    lineIds: readonly string[],
    moneyState: ReturnMoneyState,
    fromStates: readonly ReturnMoneyState[]
  ): Promise<number>;

  /**
   * #4624 E2: record the marketplace commission claim filed for a line. A
   * later answer fills in a missing id or status and never erases one; the
   * first filing instant stays.
   */
  recordCommissionClaim(
    lineId: string,
    claim: { claimId: string | null; status: string | null; at: Date }
  ): Promise<void>;

  /**
   * The money states currently on a return's lines, for naming a refusal
   * (#2371). Read only on the refusal path — see
   * {@link ReturnRepositoryPort.claimRefundAttempt}.
   */
  listLineMoneyStates(returnId: string): Promise<ReturnMoneyState[]>;

  /** Keeps the source's id of the refund that OpenLinker sent for this return (#4695). */
  recordProviderRefund(returnId: string, providerRefundId: string): Promise<void>;

  /** `null` when there is no such return (#4695). */
  findRefundPaymentTrace(returnId: string): Promise<ReturnRefundPaymentTrace | null>;

  /**
   * Claims one retry of a declined refund payment (#4695). One conditional
   * UPDATE, and that is the whole guarantee: it reports `false` when this decline
   * was claimed before, or when any retry was sent after `notSince`.
   */
  claimRefundPaymentRetry(returnId: string, claim: RefundPaymentRetryClaim): Promise<boolean>;

  /** Gives the claim back. Only for a retry that the source certainly did not run. */
  releaseRefundPaymentRetry(returnId: string, declineRef: string): Promise<void>;
}

/**
 * What a {@link ReturnRepositoryPort.runLineWrite} callback decides: the act to
 * append, and — optionally — the custody move to apply alongside it.
 *
 * `outcome` is nullable because a BLOCKED restock is a disposition that must be
 * recorded while its counters must NOT move: the goods really were disposed of,
 * but the inventory master's book did not take them, so the units stay counted
 * in `quantityReceived` until an operator attests (returns spec § 5.4).
 */
/**
 * Who matched an orphan return to an order, and when (#2372).
 *
 * `actorUserId` is nullable so a future non-interactive writer stays expressible —
 * the `CreateReturnLineEventInput.actorUserId` / `CreateOrderChangeInput.requestedBy`
 * precedent.
 */
export interface ReturnAttributionMatch {
  at: Date;
  actorUserId: string | null;
}

export interface ReturnLineWriteDecision<T> {
  event: CreateReturnLineEventInput;
  outcome: ReturnCustodyOutcome | null;
  /** Written onto `return_lines.disposition` when the outcome applies. */
  disposition: ReturnLine['disposition'];
  /**
   * #4624 E3: line display state moved with the act - the condition a receipt
   * recorded, or units parked without a disposition. Applied in the same
   * transaction; absent keys are left alone.
   */
  linePatch?: {
    condition?: ReturnLine['condition'];
    setAsideReason?: ReturnLine['setAsideReason'];
    quantitySetAside?: number;
    /** #4624 E3: an `advise_extra` act grows the announced count and the extra kept apart. */
    quantityAdvised?: number;
    quantityAdvisedExtra?: number;
  };
  /**
   * #4624: mark the line's `blocked` restock acts `superseded` (never `in_doubt`)
   * in the SAME transaction that appends this act. A retry that is refused before
   * it writes therefore leaves the blocks outstanding, never a line with neither.
   */
  supersedeBlockedRestocks?: boolean;
  result: T;
}
