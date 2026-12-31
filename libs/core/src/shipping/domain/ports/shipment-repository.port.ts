/**
 * Shipment Repository Port
 *
 * Persistence contract for `Shipment` aggregates. Shaped for the append-
 * only multiplicity model (1 order → N shipments over time): order-scoped
 * queries return arrays, with a dedicated `findActiveByOrderId` returning
 * the most-recent non-terminal row for the order-detail panel.
 *
 * Implemented by `ShipmentRepository` in
 * `libs/core/src/shipping/infrastructure/persistence/repositories/`.
 *
 * Domain-only — zero framework imports.
 *
 * @module libs/core/src/shipping/domain/ports
 */

import type { Shipment } from '../entities/shipment.entity';
import type { ShipmentDirection } from '../types/shipment-direction.types';
import type { ShipmentView } from '../types/shipment-query.types';
import type { FindDeliveredRelayPendingOptions } from '../types/delivered-relay.types';
import type {
  PaginatedShipments,
  ShipmentFilters,
  ShipmentPagination,
} from '../types/shipment-query.types';
import type {
  CreateShipmentInput,
  UpdateShipmentInput,
} from '../types/shipment.types';
import type { RecordWaybillRelayFailureInput } from '../types/waybill-relay-failure.types';

export interface ShipmentRepositoryPort {
  /**
   * Insert a new shipment in `draft` status. The repository generates the
   * `ol_shipment_*` id via `formatInternalId('Shipment')` before
   * persisting. All terminal-state timestamps + tracking fields are
   * initialised to `null`.
   */
  create(input: CreateShipmentInput): Promise<Shipment>;

  /**
   * Filtered, paginated list across all orders/connections, ordered by
   * `createdAt DESC`. Filters combine with AND; `total` is the unpaginated
   * match count. Backs the `/shipments` read API (#846).
   */
  findMany(filters: ShipmentFilters, pagination: ShipmentPagination): Promise<PaginatedShipments>;

  /**
   * How many shipments match the filters (#4043) - the same predicate
   * `findMany` applies, so a summary count always equals the list total for
   * the same filters.
   */
  count(filters: ShipmentFilters): Promise<number>;

  /** Every shipping-provider connection id that owns at least one shipment (#4043). */
  /** Matching shipments per list view (#4664), in one query. Every view is present. */
  countByView(filters: ShipmentFilters): Promise<Record<ShipmentView, number>>;

  listConnectionIds(): Promise<string[]>;

  findById(id: string): Promise<Shipment | null>;

  /** The shipments among `ids` that exist, in one read; order is not guaranteed. */
  findByIds(ids: readonly string[]): Promise<Shipment[]>;

  /**
   * All shipments for an order IN ONE DIRECTION, ordered by `createdAt ASC`.
   * Returns `[]` when the order has no shipments in that cohort. Multiple rows
   * happen on AC-7 cancel + re-issue (and on future multi-package shipments).
   *
   * `direction` is REQUIRED and deliberately not defaulted (#2373). A default
   * is a silent decline: a later call site would read the outbound cohort
   * while believing it read every shipment, and nothing would say otherwise.
   * Required, it is a compile error to omit — the same reasoning that widened
   * `SalesDocumentOrderFacts.buyerHasTaxId` to `boolean | undefined` rather
   * than defaulting it. Do not "simplify" this back to an optional parameter.
   */
  findByOrderId(orderId: string, direction: ShipmentDirection): Promise<readonly Shipment[]>;

  /**
   * Most-recent non-terminal shipment for an order IN ONE DIRECTION, or null
   * if every row in that cohort is terminal (`delivered` / `failed` /
   * `cancelled`) or none exists. This is the row the order-detail "Shipment"
   * panel renders, and the dispatch-claim read.
   *
   * #4467: a superseded label is skipped (a replacement took over from it),
   * and a label the sales channel knows wins over a newer second parcel, which
   * is returned only when it is the order's only live label.
   *
   * `direction` is REQUIRED for the reason given on `findByOrderId` above — an
   * outbound dispatch must not be blocked by an in-flight return label, nor
   * the reverse.
   */
  findActiveByOrderId(orderId: string, direction: ShipmentDirection): Promise<Shipment | null>;

  /**
   * Every shipment linked to any of `workIds` IN ONE DIRECTION, ordered by
   * `createdAt ASC`. The first reader of `shipments.fulfillmentWorkId`, which
   * #2402 added and left with no query behind it (#2418).
   *
   * BATCHED across the whole set on purpose: the pack bench asks three
   * questions at once for a page of work — has this parcel shipped (the reopen
   * refusal), what state is its label in, and which packed works are still
   * unlabelled — and a per-work query would be one round trip per row. Served
   * by `IDX_shipments_fulfillmentWorkId` (#2402), so no index is added here.
   *
   * An empty `workIds` returns `[]` WITHOUT touching the database: `IN ()` is a
   * Postgres syntax error rather than an empty set, and an empty ask has an
   * answer that needs no query.
   *
   * `direction` is REQUIRED for the reason given on `findByOrderId` above —
   * a return label linked to the same work must not be read as the outbound
   * parcel having shipped.
   */
  findByFulfillmentWorkIds(
    workIds: readonly string[],
    direction: ShipmentDirection,
  ): Promise<readonly Shipment[]>;

  /**
   * Every shipment of any of `orderIds` IN ONE DIRECTION, oldest first, in ONE
   * query (#4662): the read behind the status of a page of orders. An empty
   * `orderIds` returns `[]` without a query.
   */
  findByOrderIds(
    orderIds: readonly string[],
    direction: ShipmentDirection,
  ): Promise<readonly Shipment[]>;

  findByProviderShipmentId(providerShipmentId: string): Promise<Shipment | null>;

  /**
   * Branch-1 (#834) idempotency gate. Returns the existing branch-1
   * Shipment for `(orderId, connectionId)` if one is already projected,
   * or `null` to greenlight `create()`. Matches the persisted-shape
   * predicate `orderId = ? AND connectionId = ? AND direction = ? AND
   * providerShipmentId IS NULL` — the same key the partial-unique index
   * `UQ_shipments_branch_one_per_order_conn` enforces at the DB (#2373 added
   * `direction` to that index's KEY columns, so the lookup must carry it too
   * or it would match a sibling row the index deliberately permits).
   *
   * `direction` is REQUIRED for the reason given on `findByOrderId` above.
   *
   * Returns `null` when the order has only non-null-`providerShipmentId`
   * rows (branches 2/3 — the order is being shipped by InPost / Allegro
   * Delivery, not the OMP), so the sync service can skip branch-1
   * projection for non-branch-1 orders even before checking the routing
   * resolution.
   */
  findBranchOneByOrderAndConnection(
    orderId: string,
    connectionId: string,
    direction: ShipmentDirection,
  ): Promise<Shipment | null>;

  /**
   * Apply a partial patch. Throws `ShipmentNotFoundException` when no
   * row matches `id`. Only fields present on the patch are written;
   * unspecified fields stay untouched.
   */
  update(id: string, patch: UpdateShipmentInput): Promise<Shipment>;

  /**
   * Atomically claim the right to relay this shipment's waybill to the order's
   * SOURCE participant (#1947). Stamps `waybillRelayedAt` only if it is still
   * NULL, and reports whether THIS caller won.
   *
   * The conditional write is the serialization point between the two unlocked
   * triggers that both observe the same `trackingNumber` null→value transition:
   * the status-sync poll and the carrier webhook. Without it, both would relay
   * and the source would receive two waybill writes.
   *
   * Claim BEFORE relaying, then {@link releaseWaybillRelay} on failure —
   * mirroring the webhook dedup gate, which inserts its row up front and
   * deletes it when downstream publishing fails so a retry can re-enter the
   * gate. Claiming after a successful relay would leave the race open.
   *
   * @returns `true` when the claim was won (caller must relay), `false` when
   *          another caller already holds it or the row does not exist.
   */
  claimWaybillRelay(id: string, at: Date): Promise<boolean>;

  /**
   * Atomically link this shipment to the `FulfillmentWork` it satisfies (#2402),
   * but only if it carries no link yet. Reports whether THIS caller won.
   *
   * **Fill-in-when-NULL, not write-once.** The linkage is normally stamped at
   * creation, but there is one path where it cannot be: a branch-1 observed row
   * minted by `FulfillmentStatusSyncService` BEFORE the order was routed has no
   * work to name at birth, and the dispatch retry path takes the `update()`
   * branch, so a strict write-once rule would leave that row unlinkable
   * forever. This is the seam that repairs it.
   *
   * The `IsNull()` in the WHERE is the whole guarantee — the same idiom, and for
   * the same reason, as {@link claimWaybillRelay}: two unlocked observers (the
   * status-sync poll and a dispatch) can reach the same row, and a
   * read-then-write would let both write. At READ COMMITTED a plain `SELECT`
   * takes no locks, so an application-side "is it null?" check enforces nothing.
   *
   * Monotone: a row's link is assigned at most once and never reassigned, so a
   * `false` always means the row is already linked (or gone), never that the
   * caller should retry.
   *
   * @returns `true` when this caller assigned the link, `false` when the row
   *          already carries one or does not exist.
   */
  claimFulfillmentWorkLink(id: string, fulfillmentWorkId: string): Promise<boolean>;

  /**
   * One page of shipments that have shipped but whose order's reservations have
   * not yet been consumed (#2347) — oldest first, capped at `limit`.
   *
   * **Frontier-as-query, deliberately NOT offset-paged.** The predicate IS the
   * cursor: a successfully consumed shipment gets its marker stamped and leaves
   * the candidate set, so every page consumes its own selection. An offset
   * advancing over a shrinking set steps over shipments silently — and here
   * that means a hold that is never consumed and ATP understated forever. The
   * #2346 expiry sweep and #2317's provenance backfill record the same shape.
   *
   * **Why this is not `findMany`**, given `ShipmentFilters` already carries the
   * tri-state null-predicate idiom (`hasTracking`, `hasProviderShipmentId`) —
   * three concrete reasons, each disqualifying on its own:
   * - it takes an explicit `offset`, i.e. exactly the shape rejected above;
   * - it orders `createdAt DESC`, so a persistently failing row would sit at
   *   the head of every page and starve the oldest work, the reverse of what
   *   this pass needs;
   * - it runs `findAndCount`, spending a COUNT nothing reads on every tick.
   *
   * Ordered `createdAt ASC` so the longest-outstanding shipment is always
   * examined first.
   *
   * Candidate statuses are `dispatched` / `in-transit` / `delivered`: the
   * latter two both imply a dispatch happened and are reachable without this
   * pass having caught the row at `dispatched` (a branch-1 projection row is
   * born terminal, #834). `draft` / `generated` have not shipped; `cancelled` /
   * `failed` must never consume.
   */
  listDispatchedAwaitingReservationConsume(limit: number): Promise<readonly Shipment[]>;

  /**
   * Atomically claim the right to record that this shipment's reservations were
   * consumed (#2347). Stamps `reservationConsumedAt` only if it is still NULL,
   * and reports whether THIS caller won.
   *
   * **Claim AFTER consuming, never before** — the inverse of
   * {@link claimWaybillRelay}'s ordering, and the difference is load-bearing.
   * This marker is not the guard against a double decrement; the ledger's own
   * `status = 'held'` predicate is. Claiming first would mean a process kill
   * between the claim and the ledger write leaves the marker set, the shipment
   * permanently out of the candidate set, and its reservations `held` forever —
   * with no catch block able to compensate, because a kill runs no code.
   * Consuming first makes that crash converge instead: the next tick re-runs
   * the consume (a no-op against terminal rows) and claims.
   *
   * There is deliberately **no `releaseReservationConsume`** counterpart: the
   * claim is only ever taken once the work has succeeded, so no caller can hold
   * a claim it needs to give back.
   *
   * @returns `true` when the claim was won, `false` when another caller already
   *          holds it or the row does not exist.
   */
  claimReservationConsume(id: string, at: Date): Promise<boolean>;

  /**
   * Release a claim taken by {@link claimWaybillRelay} so a later tick can
   * retry, AND record the failure that caused the release. Idempotent:
   * releasing an already-released row is a no-op.
   *
   * **One statement, so a release without a count is not expressible** (#2073).
   * Before this, a relay that failed on every tick released the claim forever
   * and reported the fact only to the log. Folding the counter into the release
   * rather than writing it beside adds NO new failure mode - the release was
   * already an un-caught `await` on both failure paths - while making the
   * accounting structurally complete. Both callers are failure paths in
   * `relayWaybillUnderClaim` (`waybill-relay.ts`, shared by the carrier poll and
   * the source-side fulfilment read-back); there is no third caller that could
   * count a non-failure.
   *
   * `failure` is REQUIRED, not optional. An optional argument would be a silent
   * decline: a caller that omitted it would release the claim and record
   * nothing, which is exactly the invisibility this parameter removes.
   *
   * @see clearWaybillRelayFailures for the reset half.
   */
  releaseWaybillRelay(id: string, failure: RecordWaybillRelayFailureInput): Promise<void>;

  /**
   * Record the failure that reached the give-up bound and KEEP the claim taken
   * by {@link claimWaybillRelay} (#3506), so the relay is not re-driven: the
   * participants that applied it stop being re-notified because one of them
   * never will. Counted exactly like {@link releaseWaybillRelay}, so the
   * escalation on the read surface still shows the row; only the release is
   * left out.
   */
  giveUpWaybillRelay(id: string, failure: RecordWaybillRelayFailureInput): Promise<void>;

  /**
   * Release a claim that {@link giveUpWaybillRelay} kept, for an operator who
   * asked to send the number again (#4464). Only a claim whose failure count
   * has reached the give-up bound (`WAYBILL_RELAY_MAX_FAILURES`) qualifies. A
   * plain "claimed with failures" test is NOT enough: the claim does not reset
   * the count, so a relay in flight after earlier failures matches it, and
   * releasing that live claim would send the number a second time, concurrently.
   * The bound is not enough on its own either, because the reopen keeps the
   * count at the bound: the claim must also be older than the last failure.
   * Only a give-up stamps a failure after its own claim, so a retry still in
   * flight, or one that succeeded, never qualifies.
   *
   * The failure count is left as it is, so the retry is ONE attempt: a further
   * failure reaches the give-up bound again and keeps the claim again.
   *
   * The relay is all-or-nothing per shipment (#861), so a reopened relay
   * re-notifies EVERY participant, including the ones that already applied the
   * dispatch, and every operator click repeats that. Read it as "the shipment's
   * relay is retried once per click", not "a landed number is never re-sent".
   *
   * @returns `true` when the claim was released.
   */
  reopenGivenUpWaybillRelay(id: string): Promise<boolean>;

  /**
   * Clear the failure history after a SUCCESSFUL relay (#2073) - the reset that
   * keeps the escalation from becoming an alarm that never goes off.
   *
   * Conditional on `waybillRelayFailureCount > 0`, so the healthy case matches
   * zero rows and costs nothing. Idempotent.
   *
   * **There is deliberately no time-based auto-clear**, which is where the
   * `webhook_auth_rejections` precedent (#1814) must NOT be copied. That
   * counter needs a freshness window because it is an unbounded rolling count
   * over a connection's whole life with no natural reset, so staleness is the
   * only way it can go quiet. This one has an explicit reset on success; a
   * window here would silence the signal while the waybill still never reached
   * the marketplace, which is the defect being fixed.
   */
  clearWaybillRelayFailures(id: string): Promise<void>;

  /**
   * One page of this connection's OUTBOUND, provider-backed (non-branch-1)
   * `delivered` shipments whose
   * `delivered` lifecycle relay is still owed (#3506, G02-7): no
   * `deliveredRelayedAt`, fewer than `maxFailures` failed attempts, delivered
   * (or, lacking a carrier instant, created) at or after `deliveredSince`, and
   * no failure since `lastFailureBefore`. Oldest first, capped at `limit`.
   *
   * Frontier-as-query, like {@link listDispatchedAwaitingReservationConsume}:
   * a stamped row leaves the set, so the predicate is the cursor and an offset
   * would step over rows.
   */
  findDeliveredRelayPending(
    connectionId: string,
    options: FindDeliveredRelayPendingOptions,
  ): Promise<readonly Shipment[]>;

  /**
   * Stamp `deliveredRelayedAt`, only if it is still NULL (#3506). Monotone, so
   * two racing relays both reporting success stamp once.
   *
   * @returns whether THIS call stamped it.
   */
  markDeliveredRelayed(id: string, at: Date): Promise<boolean>;

  /**
   * Count one failed `delivered` relay attempt (#3506): increments
   * `deliveredRelayFailureCount` and sets `deliveredRelayLastFailureAt`, in one
   * statement, only while the relay is still owed.
   *
   * @returns the count after the increment, or 0 when no owed row matched.
   */
  recordDeliveredRelayFailure(id: string, at: Date): Promise<number>;
}
