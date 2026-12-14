/**
 * Reservation Repository Port (#2343, REVIEW § 3 H9)
 *
 * The write half of OpenLinker's advisory reservation ledger — the counterpart
 * to the read-only {@link ReservationLedgerReaderPort} that shipped with #2321.
 *
 * **Every operation here is a concurrency primitive whose failure mode is an
 * oversell.** The contract is therefore stated in terms of guarded conditional
 * UPDATEs (`UPDATE … WHERE <precondition> RETURNING`, `affected > 0` as the
 * answer) rather than reads a caller then acts on: an unlocked read-then-act is
 * precisely the shape ANALYSIS-1032 § 6I exists to replace. A caller must never
 * "check availability, then reserve" — the check IS the reserve.
 *
 * ## The grain
 *
 * One row is one order line's held claim against one inventory position, keyed
 * `(orderRecordId, orderLineId, inventoryItemId)` and unique **only while
 * `status = 'held'`**. Terminal rows are kept, never deleted, so a line can be
 * released and later re-reserved without colliding with its own history.
 *
 * ## Two invariants callers may rely on
 *
 * 1. **`inventory_items.olReservedQuantity` is denormalised over this ledger,
 *    and the ledger is authoritative.** `claimHeld` and `releaseHeld` keep the
 *    two consistent inside one transaction; #2349's reconciler repairs drift
 *    toward the ledger, never the other way.
 * 2. **No TypeORM error escapes.** Every method raises a named domain error
 *    (`docs/engineering-standards.md § Error Handling`).
 *
 * @module libs/core/src/inventory/domain/ports
 * @see docs/architecture/adrs/061-advisory-reservations-and-availability-authority.md
 * @see docs/plans/analysis/ANALYSIS-1032-oms-module.md § 6I
 */
import type { Reservation } from '../entities/reservation.entity';
import type {
  HeldReservationForVariant,
  ExtendReservationExpiryInput,
  ReleaseReservationInput,
  ReservationClaimInput,
  ReservationClaimOutcome,
  ReservationKey,
} from '../types/reservation.types';

export interface ReservationRepositoryPort {
  /**
   * Make each line hold exactly its requested quantity, moving the position
   * counter by the delta — all in **one transaction**.
   *
   * Get-or-create and delta-adjust are one operation rather than a caller-side
   * composition on purpose: keeping the counter consistent with the ledger row
   * is this repository's own invariant, so a caller cannot be in a position to
   * forget the transaction and manufacture the drift #2349 exists to repair.
   *
   * Semantics per claim:
   * - The row is inserted `ON CONFLICT DO NOTHING`. **A conflict is a success**
   *   — an existing `held` row for the same key is a granted reservation, which
   *   is what makes an ingestion crash after `claimHeld` resumable instead of
   *   wedging the order behind a false "insufficient stock" (ADR-061 amendment
   *   2). Same insert-then-recover idiom `IdentifierMappingService` ships.
   * - The counter moves by `quantity − persistedQuantity`. An identical repeat
   *   moves it by zero and touches no row.
   * - A widening runs the guarded add; a narrowing (the source amended the line
   *   down) runs the clamped decrement and can never fail on availability.
   *
   * **Claims are sorted by `inventoryItemId` before any statement is issued.**
   * That is mandatory, not stylistic (§ 6I): two multi-line orders touching the
   * same positions in opposite order deadlock without it.
   *
   * The whole call is all-or-nothing — a later line's refusal rolls back the
   * earlier lines' rows AND their counter increments, so a partially-reserved
   * order can never persist and an amended-up quantity that fails leaves the
   * original held quantity intact.
   *
   * An empty array is a no-op returning `[]` (no transaction opened).
   *
   * @throws {InsufficientAvailabilityError} the position is live but has fewer
   *   units left than the widening asked for.
   * @throws {ReservationPositionUnavailableError} the position does not exist,
   *   or is `isStale` and must not accept new promises.
   * @throws {RangeError} a claim quantity is not a positive integer.
   * @throws {ReservationLedgerConstraintError} a constraint fired that the
   *   guards should have made unreachable — a defect signal.
   */
  claimHeld(claims: readonly ReservationClaimInput[]): Promise<readonly ReservationClaimOutcome[]>;

  /**
   * Move ONE held reservation to a terminal status and give its units back to
   * the position counter, in one transaction.
   *
   * Release, consume and expire are one operation because they decrement
   * identically (§ 6I); the terminal status is data, not three near-identical
   * methods whose `WHERE` clauses could drift apart.
   *
   * The counter decrement is `GREATEST(0, … − q)`: a reconciler may already have
   * corrected the counter, and the `>= 0` CHECK remains the hard floor beneath
   * it. The *authority* for whether anything was held is the ledger row, so that
   * is where the guard sits.
   *
   * @throws {ReservationNotHeldError} no live `held` row for the key — an
   *   already-terminal row or one that never existed. Raised rather than
   *   silently no-op'ing, because a double release that quietly succeeded is how
   *   a counter drifts below the ledger.
   * @throws {ReservationLedgerConstraintError} as above.
   */
  releaseHeld(input: ReleaseReservationInput): Promise<Reservation>;

  /**
   * Push ONE held reservation's expiry out, leaving everything else alone.
   *
   * The extend half of the state-dependent expiry sweep (#2346): a hold whose
   * order still carries a live OL-executed obligation must never be released,
   * and a sweep that cannot rule an obligation out extends rather than guesses.
   *
   * **`atpEffect` is NOT touched, and must never be.** It is stamped at creation
   * by the caller holding the routing outcome and is immutable thereafter
   * (ADR-061 decision 1); rewriting it here would move a published quantity with
   * no audit trail and no way to attribute the change. Only `expiresAt` moves.
   *
   * Guarded on `status = 'held'` like every other transition on this port, so a
   * row that went terminal between the sweep's page read and this write is not
   * resurrected into a live hold.
   *
   * No counter is touched: an extension changes WHEN the units stop being
   * claimed, never HOW MANY are claimed.
   *
   * @throws {ReservationNotHeldError} no live `held` row for the key.
   * @throws {ReservationLedgerConstraintError} as above.
   */
  extendHeldExpiry(input: ExtendReservationExpiryInput): Promise<Reservation>;

  /**
   * Held reservations already past `expiresAt`, oldest first, capped at `limit`.
   *
   * The expiry sweep's candidate page. **Deliberately NOT an offset-paged read**
   * (#2346): the predicate is the frontier — a released row leaves the set, and
   * an EXTENDED row leaves it too because `expiresAt` moves forward — so every
   * page consumes its own selection and an advancing offset over a shrinking set
   * would step over holds silently. `inventory-provenance` (#2317) records the
   * same reasoning for the same shape.
   *
   * Ordered by `expiresAt` so the longest-overdue hold is always examined first
   * and a persistently failing tail cannot starve it.
   */
  listHeldExpiredBefore(before: Date, limit: number): Promise<readonly Reservation[]>;

  /** The live `held` row for one key, or `null`. Never returns a terminal row. */
  findHeld(key: ReservationKey): Promise<Reservation | null>;

  /**
   * Every live `held` row for one order.
   *
   * `releaseHeld` is keyed, so cancelling an order (#2346/#2347) and the expiry
   * sweep (#2349) both have to discover the keys before they can release them.
   *
   * `orderLineIds` narrows the read in SQL (#3491 review): omitted means every
   * held line, an explicit empty array means none.
   */
  listHeldByOrderRecordId(
    orderRecordId: string,
    orderLineIds?: readonly string[]
  ): Promise<readonly Reservation[]>;

  /**
   * The newest live `held` rows per variant (#3621), at most `perVariantLimit`
   * each, newest first - the stock view's "who is this promised to" read.
   *
   * Joined to the position, so each row carries the VARIANT it sits on, and
   * stale positions are excluded exactly as the ATP ledger sum excludes them
   * (a hold on a staled position is not part of any total shown). One
   * parameterised statement for the whole batch. Empty `variantIds` returns
   * `[]` without a storage round trip.
   */
  listHeldByVariantIds(
    variantIds: readonly string[],
    perVariantLimit: number
  ): Promise<readonly HeldReservationForVariant[]>;

  /**
   * EVERY row for one order, whatever its status — the terminal ones included.
   *
   * Exists for one caller and one question (#2344's `ReservationService`): *is
   * this line still reservable at all?* The idempotency index is partial
   * (`WHERE status = 'held'`), so a `released` / `consumed` / `expired` row is
   * invisible to `ON CONFLICT` and does **not** block a fresh insert. Ingestion
   * re-runs on every re-poll of an order, so without this read a shipped order
   * would mint a brand-new hold on each poll and re-increment the position
   * counter for stock that has already left the building.
   *
   * **This is not the read-then-act the port's header forbids.** That rule is
   * about a QUANTITY — the value the guard must decide on atomically. This read
   * asks a lifecycle question over MONOTONE state: `releaseHeld` guards on
   * `status = 'held'` and nothing returns a terminal row to `held`, so the only
   * race is a concurrent release landing between the read and the claim, whose
   * outcome is identical to the two operations simply happening in the other
   * order. Do not use it to size a claim.
   */
  listByOrderRecordId(orderRecordId: string): Promise<readonly Reservation[]>;

  /**
   * Re-stamp an order's HELD `diagnostic` reservations as `published` (#4463)
   * and return how many rows changed.
   *
   * The ONE place `atpEffect` moves after insert, and only in this direction.
   * The stamp records who executes the order: `diagnostic` means the marketplace
   * or another system ships it, `published` means OpenLinker does. When an
   * operator sends an already-ingested order to packing, OpenLinker becomes the
   * executor, so the holds recorded at ingestion under the old answer would
   * otherwise keep promising nothing for an order OpenLinker is now packing.
   * A single conditional UPDATE: terminal rows and rows already `published` are
   * untouched, and a repeat changes nothing.
   */
  promoteHeldToPublished(orderRecordId: string): Promise<number>;
}
