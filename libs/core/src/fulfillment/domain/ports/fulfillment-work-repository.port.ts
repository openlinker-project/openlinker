/**
 * Fulfillment Work Repository Port (#2392, ADR-054, DESIGN §5.2/§6.3)
 *
 * Persistence contract for the `FulfillmentWork` aggregate.
 *
 * ## Why every mutation is a narrow conditional UPDATE
 *
 * REVIEW C10 calls `fulfillment_works` a **five-writer table** — the router
 * (#2395), the executor handshake (#2399), progress ingress (#2400), operator
 * actions (#2406/#2410) and sweeps all write it. A generic `save(work)` would
 * reproduce the `order_records` multi-writer problem at a hotter grain: a writer
 * holding a stale read silently reverts a peer's column. So there is no
 * `save`. Each method below moves ONE axis, guards on the precondition that
 * makes the move legal, and answers `boolean` — `true` = applied,
 * `false` = the precondition no longer held and **nothing was written**.
 *
 * `false` is an ordinary outcome, not an error: two writers racing is the
 * expected steady state, and the caller decides whether losing the race matters.
 * The only methods that throw are the ones where the two zero-row causes are
 * genuinely different facts an operator must tell apart (`releaseHold`).
 *
 * ## Only `create` is transaction-composable today
 *
 * The axis transitions open no transaction and accept none, so a caller cannot
 * join `cancel` or `transitionStatus` to its own unit of work. That is
 * sufficient for this slice — ADR-054 R1's requirement is about CREATING N work
 * rows alongside the order's terminalisation — but #2395 sits one transition
 * away from wanting the same seam, so the asymmetry is stated rather than left
 * to be discovered at implementation time. Widening it is #2395's call.
 *
 * ## Input shapes are objects, deliberately
 *
 * No method takes positional arguments beyond the id. #2406 will add an
 * `expectedVersion` precondition to the mutating methods; an object shape makes
 * that purely additive instead of a nine-signature widening.
 *
 * @module libs/core/src/fulfillment/domain/ports
 * @see docs/architecture/adrs/054-fulfillment-work-unit-of-assignment.md
 */
import type { FulfillmentCancellationReason } from '@openlinker/core/fulfillment-authority';
import type { HoldReason } from '@openlinker/core/order-lifecycle';

import type { FulfillmentHold } from '../types/fulfillment-hold.types';
import type { FulfillmentRequestStatus } from '../types/fulfillment-request-status.types';
import type { FulfillmentWork } from '../types/fulfillment-work.types';
import type { FulfillmentWorkRejection } from '../types/fulfillment-work-rejection.types';
import type { FulfillmentWorkStatus } from '../types/fulfillment-work-status.types';
import type { FulfillmentWorkProgress } from '../types/order-work-summary.types';
import type {
  FulfillmentWorkListFilter,
  FulfillmentWorkPage,
} from '../types/fulfillment-worklist-page.types';
import type { ParcelVerificationEvent } from '../types/fulfillment-verification.types';

/** One line of a work object at creation time. Counters start at zero. */
export interface CreateFulfillmentWorkLineInput {
  readonly orderLineId: string;
  readonly productVariantId: string;
  readonly totalQuantity: number;
}

/**
 * An opaque handle to a transaction the CALLER owns.
 *
 * Deliberately not `EntityManager`: `engineering-standards.md § Domain Layer
 * Independence` forbids the domain layer from naming framework code, and a port
 * whose signature mentions TypeORM makes every future implementer a TypeORM
 * implementer — and an in-memory fake for #2395's tests impossible to type. The
 * repository narrows it internally; no caller inspects it.
 *
 * A structural minimum rather than `object`: `object` accepts `{}`, so passing
 * the wrong handle would fail at runtime inside `save` instead of at the call
 * site. This keeps the port framework-free AND the mistake unrepresentable.
 */
export interface FulfillmentWorkTransaction {
  readonly save: (...args: never[]) => Promise<unknown>;
}

/**
 * The router's create.
 *
 * **`locationId` and `deliveryMethod` are insert-only** — settable here and
 * moved by nothing afterwards. `status`, `requestStatus` and
 * `assignedConnectionId` are settable here too (ADR-054 R1 creates work ALREADY
 * ASSIGNED), and afterwards move ONLY through their named transitions below —
 * never through a re-save. See the repository's per-column writer table for the
 * full map; this docblock previously called all five "immutable through every
 * update path", which the three transitions in this same file contradict.
 *
 * ADR-054 R1 requires N work rows and the order's terminalisation to commit in
 * ONE transaction, which is why a caller-owned transaction may be supplied.
 */
export interface CreateFulfillmentWorkInput {
  readonly orderId: string;
  readonly locationId: string | null;
  readonly deliveryMethod: string | null;
  readonly assignedConnectionId: string | null;
  readonly status?: FulfillmentWorkStatus;
  readonly requestStatus?: FulfillmentRequestStatus;
  readonly lines: readonly CreateFulfillmentWorkLineInput[];
}

/** Move the EXECUTION axis, guarding on the status it is moving from. */
export interface TransitionFulfillmentWorkStatusInput {
  readonly workId: string;
  readonly from: readonly FulfillmentWorkStatus[];
  readonly to: FulfillmentWorkStatus;  /**
   * Optimistic-concurrency precondition (#2406). When present the conditional
   * UPDATE additionally carries `"version" = :expectedVersion`, so the state
   * predicate, the version predicate and the write are ONE statement.
   *
   * Optional, and additive by design — the port's docblock reserved exactly
   * this: *"#2406 will add an `expectedVersion` precondition to the mutating
   * methods; an object shape makes that purely additive."* Omitting it keeps
   * every pre-#2406 caller byte-identical.
   *
   * Because the version rides in the same WHERE as the state guard, a caller
   * can distinguish "somebody moved it first" (version differs) from "not legal
   * / already applied" (version matches, state guard refused) — which is what
   * honours `version`'s "counts state changes, not writes" contract instead of
   * reporting an idempotent replay as a stale-token 409.
   */
  readonly expectedVersion?: number;
}

/** Move the NEGOTIATION axis, guarding on the request status it is moving from. */
export interface TransitionFulfillmentRequestStatusInput {
  readonly workId: string;
  readonly from: readonly FulfillmentRequestStatus[];
  readonly to: FulfillmentRequestStatus;
}

/** Force-close or negotiated cancel. ADR-054 requires a reason on every one. */
/**
 * Input for `setExpedited` (#2416, spec D22).
 *
 * `expeditedAt` doubles as the DIRECTION: an instant expedites, `null`
 * releases. One field rather than a boolean plus a timestamp, so the two can
 * never disagree about what is being written.
 */
export interface SetFulfillmentWorkExpeditedInput {
  readonly workId: string;
  readonly expeditedAt: Date | null;
  /** See `CancelFulfillmentWorkInput.expectedVersion`. */
  readonly expectedVersion?: number;
}

export interface CancelFulfillmentWorkInput {
  readonly workId: string;
  readonly reason: FulfillmentCancellationReason;
  readonly cancelledAt: Date;  /**
   * Optimistic-concurrency precondition (#2406). When present the conditional
   * UPDATE additionally carries `"version" = :expectedVersion`, so the state
   * predicate, the version predicate and the write are ONE statement.
   *
   * Optional, and additive by design — the port's docblock reserved exactly
   * this: *"#2406 will add an `expectedVersion` precondition to the mutating
   * methods; an object shape makes that purely additive."* Omitting it keeps
   * every pre-#2406 caller byte-identical.
   *
   * Because the version rides in the same WHERE as the state guard, a caller
   * can distinguish "somebody moved it first" (version differs) from "not legal
   * / already applied" (version matches, state guard refused) — which is what
   * honours `version`'s "counts state changes, not writes" contract instead of
   * reporting an idempotent replay as a stale-token 409.
   */
  readonly expectedVersion?: number;
}

/** Progress ingress (#2400) moves the counters, never a per-line status. */
export interface RecordFulfillmentLineProgressInput {
  readonly workId: string;
  readonly orderLineId: string;
  readonly fulfilledDelta: number;
  readonly cancelledDelta: number;
}

export interface PlaceFulfillmentHoldInput {
  readonly workId: string;
  readonly reason: HoldReason;
  readonly note?: string | null;
  /** Exactly one actor — the DB enforces the XOR. */
  readonly placedByUserId?: string | null;
  readonly placedByService?: string | null;
  readonly placedAt: Date;

  /**
   * Optimistic-concurrency precondition (#2406). When present the conditional
   * UPDATE additionally carries `"version" = :expectedVersion`, so the state
   * predicate, the version predicate and the write are ONE statement.
   *
   * Optional, and additive by design — the port's docblock reserved exactly
   * this: *"#2406 will add an `expectedVersion` precondition to the mutating
   * methods; an object shape makes that purely additive."* Omitting it keeps
   * every pre-#2406 caller byte-identical.
   *
   * Because the version rides in the same WHERE as the state guard, a caller
   * can distinguish "somebody moved it first" (version differs) from "not legal
   * / already applied" (version matches, state guard refused) — which is what
   * honours `version`'s "counts state changes, not writes" contract instead of
   * reporting an idempotent replay as a stale-token 409.
   */
  readonly expectedVersion?: number;
}

export interface ReleaseFulfillmentHoldInput {
  readonly holdId: string;
  /**
   * The work the hold belongs to. Required only to version-guard the header
   * (#2406); the hold row itself is found by `holdId` alone, so a caller that
   * passes no `expectedVersion` may omit it.
   */
  readonly workId?: string;
  readonly releasedAt: Date;
  readonly releasedByUserId?: string | null;
  readonly releaseNote?: string | null;  /**
   * Optimistic-concurrency precondition (#2406). When present the conditional
   * UPDATE additionally carries `"version" = :expectedVersion`, so the state
   * predicate, the version predicate and the write are ONE statement.
   *
   * Optional, and additive by design — the port's docblock reserved exactly
   * this: *"#2406 will add an `expectedVersion` precondition to the mutating
   * methods; an object shape makes that purely additive."* Omitting it keeps
   * every pre-#2406 caller byte-identical.
   *
   * Because the version rides in the same WHERE as the state guard, a caller
   * can distinguish "somebody moved it first" (version differs) from "not legal
   * / already applied" (version matches, state guard refused) — which is what
   * honours `version`'s "counts state changes, not writes" contract instead of
   * reporting an idempotent replay as a stale-token 409.
   */
  readonly expectedVersion?: number;
}

export interface ClaimFulfillmentDispatchInput {
  readonly workId: string;
  /**
   * `unsubmitted` is a first dispatch; `rejected` is a router-driven RE-REQUEST,
   * the only thing that legitimately bumps the counter. An empty list can never
   * match and reports "not claimed" rather than raising on `IN ()`.
   */
  readonly from: readonly FulfillmentRequestStatus[];
}

export interface RecordFulfillmentAcceptanceInput {
  readonly workId: string;
  /** The HOLDER's instant, `null` when it reported none. Never `new Date()`. */
  readonly acceptedAt: Date | null;
  readonly externalWorkId: string | null;
}

export interface RecordFulfillmentRejectionInput {
  readonly workId: string;
  readonly orderId: string;
  readonly connectionId: string;
  readonly assignmentAttempt: number;
  readonly reason: string;
  readonly blocking: boolean;
  readonly detail: string | null;
  /** OL's observation instant — this one IS ours, unlike `acceptedAt`. */
  readonly rejectedAt: Date;
  /**
   * Attempt-scoping precondition (#2712). When present the conditional UPDATE
   * additionally carries `"assignmentAttempt" = :expectedAssignmentAttempt`.
   *
   * **Optional and NEW** — this input carried `assignmentAttempt` alone before
   * #2712 — so the handshake (#2399) stays byte-identical by omitting it. The
   * object shape is what makes that purely additive, exactly as this port's
   * header reserved for `expectedVersion`.
   *
   * The timeout sweep passes it because it is a DELAYED actor by definition: it
   * reads a page, then writes. A work sitting at `submitted` cannot have its
   * counter moved by the shipped dispatch path — `claimDispatchAttempt` takes
   * its precondition as an argument and the handshake's `CLAIMABLE_FROM` is
   * `['unsubmitted','rejected']`, so `submitted` is not claimable — but that is
   * a property of ONE caller's argument, not of the method, which is exactly
   * why the sweep does not rely on it. A row that left and re-entered
   * `submitted` inside the window would otherwise take a rejection naming an
   * attempt that is no longer live: the same hazard #2399's `claimOrResume`
   * refuses by comparing the expected attempt.
   */
  readonly expectedAssignmentAttempt?: number;
}

/**
 * One `submitted` work whose holder has not answered (#2712, ADR-054).
 *
 * A NARROW PROJECTION, not the aggregate: the sweep reaps through
 * `recordRejection`, which needs four scalars, so hydrating lines and holds for
 * every candidate would be a join for nothing on a pass that exists to be cheap.
 *
 * **`listWorks` is deliberately not extended to serve this.** It already filters
 * `requestStatus[]`, which makes widening it the obvious move and the wrong one:
 * it backs the operator worklist (#2406), returns a hydrated
 * `FulfillmentWorkPage`, and its `FulfillmentWorkListFilter` is an
 * operator-API-facing type whose `orderBy` offers only
 * `createdAt_DESC | createdAt_ASC`. Adding an idle cutoff and an
 * `updatedAt_ASC` ordering would widen an operator's filter vocabulary with an
 * axis no operator uses.
 */
export interface TimedOutFulfillmentDispatch {
  readonly workId: string;
  readonly orderId: string;
  /**
   * The holder that was offered the work. `null` is not reachable through the
   * dispatch path (`FulfillmentHandshakeService` throws
   * `FulfillmentWorkUnassignedError` before claiming), but the column is
   * nullable, so the sweep SKIPS such a row rather than writing a rejection that
   * names nobody — a rejection that does not say who excludes nobody.
   */
  readonly assignedConnectionId: string | null;
  readonly assignmentAttempt: number;
  /** The row's `updatedAt` — see {@link ListTimedOutDispatchesInput.idleBefore}. */
  readonly idleSince: Date;
}

export interface ListTimedOutDispatchesInput {
  /**
   * Reap works whose `updatedAt` is strictly older than this.
   *
   * **The clock is "IDLE SINCE", not "submitted since", and the distinction is
   * stated rather than papered over.** `updatedAt` moves on any applied write
   * (`recordLineProgress` writes it explicitly), so a work something is actively
   * touching resets its own clock. That is the SAFE direction: it can only ever
   * DELAY a reap, never accelerate one, and a work a holder is reporting
   * progress on is precisely one that should not be reaped. A dedicated
   * `submittedAt` column would be more literal and would cost a migration for a
   * strictly worse failure direction.
   */
  readonly idleBefore: Date;
  readonly limit: number;
}

/**
 * One work routed to a holder and never offered to it (#3476).
 *
 * The row sits in `requestStatus = 'unsubmitted'` because the dispatch job
 * died before the handshake could claim it — typically because the holder's
 * connection does not have `FulfillmentExecutor` enabled, so
 * `getCapabilityAdapter` throws on every attempt.
 */
export interface StalledUnsubmittedFulfillmentWork {
  readonly workId: string;
  readonly orderId: string;
  /** Never `null`: holder-less work is not this state (see the read). */
  readonly assignedConnectionId: string;
  readonly idleSince: Date;
}

export interface ListStalledUnsubmittedWorksInput {
  /** Only works whose `updatedAt` is strictly older than this. */
  readonly idleBefore: Date;
  /**
   * Keyset cursor: only works whose id sorts after this one. `null` starts
   * from the beginning.
   *
   * **Keyset, not frontier-as-query.** Reporting a stalled work does not write
   * its row, so it never leaves the predicate; a frontier read would return the
   * same head page every tick and starve every work behind it.
   */
  readonly afterWorkId: string | null;
  readonly limit: number;
}

/**
 * One work that a holder reported SHIPPED and whose dispatch relay never landed
 * (#2728).
 *
 * ## Why "shipped" is read off the progress claim rather than off the work row
 *
 * `FulfillmentProgressService.apply`'s `shipped` arm writes NOTHING to
 * `fulfillment_works` — `fulfillment-progress-event.types.ts` says so in terms:
 * *"`shipped` writes no status at all. Only the `eventKind` stamped on the (burnt)
 * claim row records which arrived."* So the claim row is the SOLE trace, and this
 * read has no alternative source.
 *
 * That narrows, rather than contradicts,
 * `FulfillmentProgressClaimRepositoryPort`'s *"for forensics. Never read as
 * state"*: the state that note protects is the WORK's, which the two axes own. A
 * claim row is EVIDENCE OF WHAT ARRIVED — the ORM entity says exactly that — and
 * "a shipped event was recorded for this work" is the one question it can answer.
 *
 * The alternative, a `shippedAt` column on `fulfillment_works`, is worse on three
 * axes: it adds a SIXTH writer to a table whose repository header names five and
 * warns against an unnamed one; it makes a second source of truth for one fact;
 * and it can only be backfilled from `eventKind = 'shipped'` anyway, so the same
 * read happens once in a migration while every work shipped before that migration
 * stays permanently invisible to the sweep — which is precisely the silently
 * unrelayable state this pass exists to remove.
 */
export interface UnrelayedShippedDispatch {
  readonly workId: string;
  readonly orderId: string;
  /**
   * When the earliest `shipped` progress event for this work was RECORDED — the
   * claim row's `claimedAt`, i.e. OL's own observation instant, never a holder's.
   *
   * Earliest rather than latest, so a work that reported shipped twice is aged
   * from the first report: the operator-facing harm is how long the source has
   * been uninformed, which started then.
   */
  readonly shippedAt: Date;
}

/** A routed work whose `inventory.saleDecrement` job was never enqueued (#3629). */
export interface WorkMissingSaleDecrementJob {
  readonly workId: string;
  readonly orderId: string;
  /** The connection the ORDER came through (#2609: never the holder). */
  readonly orderSourceConnectionId: string;
}

export interface ListWorksMissingSaleDecrementJobRepoInput {
  /** Consider only works created strictly before this instant (the grace cutoff). */
  readonly createdBefore: Date;
  /** Consider only works created at or after this instant (the lookback floor, below `sync_jobs` retention). */
  readonly createdAfter: Date;
  readonly limit: number;
}

export interface ListUnrelayedShippedDispatchesInput {
  /**
   * Consider only works whose earliest `shipped` claim is strictly older than
   * this — the grace window (`resolveFulfillmentRelayGraceMs`).
   *
   * Required rather than optional: omitting it would make the sweep race every
   * live relay, and a caller that forgot would get that behaviour silently.
   */
  readonly shippedBefore: Date;
  readonly limit: number;
  /** Works this run already examined, so one that has to wait does not fill every page (#4659). */
  readonly excludeWorkIds?: readonly string[];
}

/**
 * One verified unit (#2418, story E1).
 *
 * NAMES A LINE AND NOTHING ELSE. There is no barcode here and no `source`,
 * because D20 requires a hand-confirmed unit to be recorded identically to a
 * scanned one — and a shape that cannot express the difference is a guarantee,
 * where a convention is a hope. The scanned value is resolved to a line before
 * this call and then discarded.
 */
export interface RecordParcelVerificationInput {
  readonly workId: string;
  readonly workLineId: string;
  /** #2416's durable per-gesture id. The uniqueness key; see the unique index. */
  readonly gestureId: string;
  readonly verifiedByUserId: string | null;
  readonly verifiedAt: Date;
}

/** How many ACTIVE units are recorded against each line of a work. */
export interface ParcelVerifiedCount {
  readonly workLineId: string;
  readonly verifiedQuantity: number;
}

/** Shutting the box on the last verification (#2418, D18). */
export interface ClaimParcelCloseInput {
  readonly workId: string;
  readonly closedAt: Date;
  /** The LAST verifier owns the parcel (D13). `null` where none is attributable. */
  readonly packedByUserId: string | null;
}

/**
 * The single most recently verified ACTIVE row for a work, or `null` when
 * there is none (#3405). Used only to locate the row `voidLastVerification`
 * then guards its write against.
 */
export interface LatestActiveParcelVerification {
  readonly id: string;
  readonly workLineId: string;
  /**
   * Who recorded it (#3961). A box closed by a lowered quantity rather than a
   * scan is still owned by its last verifier (D13), and this is where that
   * name comes from. `null` only for a row no shipped route can write.
   */
  readonly verifiedByUserId: string | null;
}

/** Voiding the single most recent scan (#3405). */
export interface VoidLastVerificationWriteInput {
  readonly workId: string;
  readonly voidedByUserId: string | null;
  readonly voidedAt: Date;
}

/**
 * The explicit completion claim (pack-bench completion) — an operator declaring a parcel
 * finished and off the bench (label applied, invoice inside, box on the
 * trolley).
 *
 * `completedByUserId` is REQUIRED and never `null`: a completion is always an
 * operator act at a terminal in front of the parcel, unlike `packedByUserId`,
 * which carries a service-actor alternative for an executor that packs
 * without a human. There is no such alternative here.
 */
export interface ClaimFulfillmentCompletionInput {
  readonly workId: string;
  readonly completedAt: Date;
  readonly completedByUserId: string;
  /** See `CancelFulfillmentWorkInput.expectedVersion`. Required: there is no unguarded completion. */
  readonly expectedVersion: number;
}

/**
 * Take back a declared completion (#3340 follow-up) — never `reopenParcel`'s
 * job: reopening voids the whole verification ledger, and this must not.
 * `expectedVersion` is required for the same reason `ClaimFulfillmentCompletionInput`'s
 * is: there is no unguarded write to this column.
 */
export interface UndoFulfillmentCompletionInput {
  readonly workId: string;
  readonly expectedVersion: number;
}

/** Opening it again (#2418, E6/D19). */
export interface ReopenParcelWriteInput {
  readonly workId: string;
  readonly reopenedByUserId: string | null;
  readonly reopenedAt: Date;
  /**
   * The optimistic token, as `cancel` / `setExpedited` / `transitionStatus` and
   * both hold methods all take one. A reopen issued against a stale view is
   * exactly D21's scenario — the work moved underneath the packer — so the token
   * is honoured here rather than trusted.
   */
  readonly expectedVersion?: number;
}

export interface FulfillmentWorkRepositoryPort {
  /**
   * Header + lines in ONE transaction; `transaction` lets a caller compose it
   * into its own (ADR-054 R1).
   *
   * **If this throws inside a caller-supplied transaction, that transaction is
   * already aborted** — Postgres fails every subsequent statement on it with
   * `25P02`. A translated `DuplicateFulfillmentWorkLineError` therefore means
   * "roll back and fix the input", never "retry this call on the same handle".
   */
  create(
    input: CreateFulfillmentWorkInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<FulfillmentWork>;

  /**
   * Run `fn` inside ONE transaction, handing it the handle `create` and
   * `RoutingDecisionRepositoryPort.terminalise` both accept.
   *
   * #2392 gave callers a way to JOIN a transaction but no way to START one, and
   * predicted this: *"#2395 sits one transition away from wanting the same seam
   * … Widening it is #2395's call."* This is that widening, and it is what makes
   * ADR-054 R1 expressible — N work rows and the routing decision's
   * terminalisation commit together or not at all.
   *
   * The handle stays the opaque `FulfillmentWorkTransaction`, never an
   * `EntityManager`: the domain layer may not name framework code, and an
   * in-memory fake must stay typable.
   *
   * **`fn` throwing rolls the transaction back**, which is the contract the
   * caller relies on — a partial commit here is unfulfilled or double-committed
   * physical work.
   */
  runInTransaction<T>(fn: (transaction: FulfillmentWorkTransaction) => Promise<T>): Promise<T>;

  findById(workId: string): Promise<FulfillmentWork | null>;
  findByOrderId(orderId: string): Promise<FulfillmentWork[]>;

  /**
   * The packing-relevant facts of every work covering ANY of `orderIds` (#3482) —
   * one `WHERE "orderId" IN (…)` for a whole list page, never a per-order read.
   *
   * `status` AND `parcelClosedAt`, because the pack bench records its progress in
   * its own columns and never moves `status`. Header columns only, no lines:
   * hydrating every line of every work on a page would be the N+1 this exists to
   * avoid. An order with no work is absent from the result.
   */
  findProgressByOrderIds(
    orderIds: readonly string[]
  ): Promise<ReadonlyArray<FulfillmentWorkProgress & { readonly orderId: string }>>;

  /**
   * The worklist read (#2406) — filtered, ordered and BOUNDED.
   *
   * Ordered `createdAt DESC, id DESC`: `createdAt` alone is not unique, so a
   * page boundary landing inside a same-timestamp run would drop or repeat rows
   * between pages. The id is the tiebreak that makes the page stable.
   */
  listWorks(filter: FulfillmentWorkListFilter): Promise<FulfillmentWorkPage>;

  /**
   * The ids of every work object covering each of these orders, ordered
   * `createdAt, id`, keyed by order id (#2416).
   *
   * Exists so a caller can say *"parcel 1 of 2"* truthfully. The denominator is
   * EVERY work for the order — whatever its status, whoever holds it — because
   * a filtered read cannot answer it: a sibling parcel that is closed, routed to
   * another executor or not yet accepted is absent from such a page, so the
   * count would be wrong precisely on the split orders the number exists for,
   * while reading authoritative.
   *
   * Ids only, and BATCHED across the whole page: hydrating sibling aggregates
   * would be a second worklist read, and asking per row would be an N+1 on the
   * bench's hottest read. An order with no works is simply absent from the map.
   */
  listWorkIdsByOrderIds(orderIds: readonly string[]): Promise<Map<string, string[]>>;

  transitionStatus(input: TransitionFulfillmentWorkStatusInput): Promise<boolean>;
  transitionRequestStatus(input: TransitionFulfillmentRequestStatusInput): Promise<boolean>;

  /** Assign a holder to work that currently has none. */
  assignHolder(workId: string, connectionId: string): Promise<boolean>;
  /** Clear the holder after a rejection. */
  clearHolder(workId: string): Promise<boolean>;

  /**
   * Pre-assign this parcel to a packer (ADR-074, #3336). Unlike
   * `assignHolder`, this is NOT a claim-once primitive: ADR-074 requires a
   * supervisor to be able to REASSIGN an idle parcel, so the STATE guard is
   * only that the row exists — an already-assigned work object may be
   * reassigned, overwriting the prior `assignedToUserId` unconditionally.
   *
   * `expectedVersion` (#3340 second follow-up) is an OPTIONAL, orthogonal
   * lost-update guard, additive over the state precondition above — never an
   * exclusivity mechanism. ADR-074 places assignment outside the
   * authority-matrix LEGALITY `applyAction`'s actions enforce, which says
   * nothing about whether a lost-update guard belongs here: without one, two
   * supervisors reassigning the same parcel to two different packers both
   * received a 200, last write silently winning with neither told. Omitting
   * it keeps every pre-existing caller's unconditional write unchanged.
   *
   * `false` means the guard did not hold — either the work object no longer
   * exists (the parcel closed or was cancelled), or — when `expectedVersion`
   * was supplied and does not match — a lost-update conflict. The caller
   * distinguishes the two with its own re-read, the `applyAction` /
   * `explainRefusal` convention.
   */
  assignToPacker(workId: string, userId: string, expectedVersion?: number): Promise<boolean>;

  /**
   * Clear a pre-assignment. Guarded `IS NOT NULL`, mirroring `clearHolder` —
   * `false` means the parcel was already unassigned, an ordinary no-op (or,
   * with `expectedVersion` supplied and mismatched, a lost-update conflict —
   * see `assignToPacker`'s note, which applies here verbatim).
   *
   * Also resets `selfServeEligible` to `true`, in the SAME statement, so an
   * exclusivity decision about the cleared packer is never inherited by
   * whoever is assigned next (ADR-074 review round 2) — the flag is a
   * decision about a specific assignee, not a standing property of the
   * parcel.
   */
  clearAssignment(workId: string, expectedVersion?: number): Promise<boolean>;

  /**
   * Claim an UNASSIGNED parcel for `userId` (#3340 follow-up) — the EXCLUSIVE
   * counterpart to `assignToPacker`'s unconditional, supervisor-shaped write.
   *
   * Guarded `WHERE "assignedToUserId" IS NULL`: of two concurrent claims on
   * one unassigned parcel, only the first to reach this row wins. A caller
   * must use this ONLY when it read the parcel as unassigned — an
   * already-assigned-and-still-claimable parcel (self-serve, or reclaiming
   * your own assignment) stays `assignToPacker`'s unconditional write, since
   * ADR-074's advisory model has no exclusivity to enforce there and this
   * guard would wrongly refuse a legitimate reassignment.
   *
   * `false` means the guard did not hold — a peer claimed it first. That is
   * an ordinary outcome the caller must report honestly (the parcel is now
   * somebody else's), never as the generic `assignToPacker` failure reading
   * "the work object no longer exists".
   */
  claimAssignment(workId: string, userId: string): Promise<boolean>;

  /**
   * Hand back the parcels assigned to this user that nobody has started
   * scanning, except those of orders from `keepSources` (#4667). Written when a
   * packer loses access to a sales space. Returns how many were handed back.
   */
  releaseUnstarted(userId: string, keepSources: readonly string[]): Promise<number>;

  /**
   * Set whether a packer other than `assignedToUserId` may still claim this
   * parcel (ADR-074). `true` is unguarded beyond the row existing — it is
   * both the column default and the state `clearAssignment` restores, so
   * refusing it would refuse a no-op. `false` is additionally guarded
   * `assignedToUserId IS NOT NULL`: an exclusive lock naming no packer is
   * the unrepresentable state `CHK_fulfillment_works_exclusive_needs_packer`
   * backstops at the database, and this guard is what keeps that state from
   * being reachable through this port in the first place.
   *
   * `expectedVersion` (#3340 second follow-up) is optional and additive — see
   * `assignToPacker`'s note; the same lost-update reasoning applies here,
   * composed with the guard above rather than replacing it, so a version
   * conflict and an unassigned-lock refusal stay distinguishable causes for
   * the same `false`.
   */
  setSelfServeEligible(
    workId: string,
    selfServeEligible: boolean,
    expectedVersion?: number
  ): Promise<boolean>;

  /**
   * Claim a dispatch: move `requestStatus` to `submitted` and increment
   * `assignmentAttempt`, in ONE conditional UPDATE, returning the attempt the
   * statement persisted — or `null` when the guard did not hold.
   *
   * **The attempt reaches the caller only via `RETURNING` from the statement
   * that wrote it**, so minting an idempotency key without the row already
   * holding that value is not expressible. That is stronger than asserting call
   * order in a spec, and it is the whole point: `work:{workId}:{attempt}` must
   * be stable across a job retry, and a key minted ahead of its row is a second
   * fulfilment request to a 3PL — a double-ship.
   *
   * This REPLACES #2392's `incrementAssignmentAttempt`, whose `WHERE` was
   * `"id" = :id` alone: with no state guard, any caller could bump the counter
   * out from under a live `submitted` dispatch and invalidate an in-flight key.
   * It had no production callers.
   */
  claimDispatchAttempt(input: ClaimFulfillmentDispatchInput): Promise<number | null>;

  /**
   * Record a holder's acceptance: `requestStatus`, `acceptedAt` and
   * `externalWorkId` in one guarded UPDATE.
   *
   * Guarded on `"requestStatus" = 'submitted' AND "acceptedAt" IS NULL`. The
   * second conjunct is ADR-054's at-most-once acceptance claim, and it is not
   * decoration: it is the guard that still holds if a future writer moves
   * `requestStatus` without coming through here.
   *
   * `false` = a peer recorded the answer first. An ordinary outcome, not an error.
   */
  recordAcceptance(input: RecordFulfillmentAcceptanceInput): Promise<boolean>;

  /**
   * Record a holder's refusal: the guarded `submitted -> rejected` transition
   * and the rejection row, in ONE transaction.
   *
   * If the guard does not apply, nothing is inserted — durability and rollback
   * are different assertions and each is pinned by its own spec.
   */
  recordRejection(input: RecordFulfillmentRejectionInput): Promise<boolean>;

  /**
   * One page of `submitted` works nobody has answered for, oldest-idle first.
   *
   * Ordered `updatedAt ASC` so the longest-stalled work is reaped first — the
   * fairness rule `inventory.reservations.expire` (#2346) uses — and matching
   * `IDX_fulfillment_works_request_status` (`['requestStatus','updatedAt']`),
   * which #2392 created for this sweep by name.
   *
   * Scans EVERY connection: a stalled dispatch is a stalled dispatch whoever
   * holds it, and the index carries no connection axis.
   */
  listTimedOutDispatches(
    input: ListTimedOutDispatchesInput
  ): Promise<TimedOutFulfillmentDispatch[]>;

  /**
   * Live works that were routed to a holder and never offered to it (#3476):
   * not terminal, `requestStatus = 'unsubmitted'`, a holder assigned, idle since
   * before the cutoff. Ordered by id for the keyset.
   */
  listStalledUnsubmittedWorks(
    input: ListStalledUnsubmittedWorksInput
  ): Promise<StalledUnsubmittedFulfillmentWork[]>;

  /**
   * The holders excluded from re-sourcing this work, most recent first.
   *
   * This slice RECORDS and EXPOSES the exclusion; selecting on it is #2395's.
   */
  listBlockingRejections(workId: string): Promise<FulfillmentWorkRejection[]>;

  /**
   * The #2728 reconcile frontier: works a holder reported SHIPPED whose dispatch
   * relay never landed, oldest first.
   *
   * **Frontier-as-query, with no cursor** — a repaired work leaves the set by
   * acquiring `dispatchRelayedAt`, so an advancing scan offset would step over
   * rows, which here means a work whose source is never told and a marketplace
   * that keeps asking for a tracking number (#1947, one grain up). The same
   * distinction `bounded-sweep.ts` draws in its own header, and the same reading
   * `listTimedOutDispatches` above already takes.
   *
   * **The page is deduplicated by `workId`**, keeping the oldest `shippedAt`. A
   * work with two `shipped` claims is legitimate (a holder may re-report), and
   * two candidates for one work would spend a second relay call to be told
   * `already-relayed`. Because the LIMIT is applied to CLAIM rows before that
   * dedupe, a page may yield fewer distinct works than `limit` — the frontier
   * simply re-reads them next tick, and the honest alternative (an aggregate
   * before the limit) would force a full grouping of the table on every run.
   */
  listUnrelayedShippedDispatches(
    input: ListUnrelayedShippedDispatchesInput
  ): Promise<UnrelayedShippedDispatch[]>;

  /**
   * The #3629 reconcile frontier: routed, non-cancelled works on a non-cancelled
   * order for which NO `inventory.saleDecrement` job was ever enqueued, oldest first.
   *
   * **Frontier-as-query, no cursor** - an enqueued work leaves the set because the
   * producers' idempotency key then exists in `sync_jobs`. A read-model reporting
   * join onto `order_records` and `sync_jobs` by table name (ADR-036): read-only,
   * parameterised, and dependent on `sync_jobs."idempotencyKey"` being unique.
   */
  listWorksMissingSaleDecrementJob(
    input: ListWorksMissingSaleDecrementJobRepoInput
  ): Promise<WorkMissingSaleDecrementJob[]>;

  /** At-most-once claim, `WHERE "dispatchRelayedAt" IS NULL`. #2401 is the caller. */
  claimDispatchRelay(workId: string, at: Date): Promise<boolean>;

  /**
   * Give the relay slot back, so a later progress event can re-drive it (#2401).
   *
   * **Conditional (`AND "dispatchRelayedAt" IS NOT NULL`), unlike the shipping
   * precedent it is otherwise modelled on.** `ShipmentRepository.releaseWaybillRelay`
   * is an unconditional `SET waybillRelayedAt = null`, and can afford to be: that
   * table carries no optimistic-concurrency token. Here `version` counts STATE
   * CHANGES, not writes, and `applyGuardedUpdate` bumps it on every applied header
   * write — so an unconditional release would bump `version` on a row it did not
   * change and hand #2406's consumer a spurious stale-token 409.
   *
   * `Promise<void>` rather than `boolean`: the only thing a boolean could
   * distinguish is "already released", which no caller may branch on. A zero-row
   * release is logged at debug instead, since a claim holder releasing nothing is
   * worth seeing.
   */
  releaseDispatchRelay(workId: string): Promise<void>;

  cancel(input: CancelFulfillmentWorkInput): Promise<boolean>;

  /**
   * Push a work ahead of ordinary deadline order, or take it back (#2416, D22).
   *
   * `expeditedAt` is the instant for an expedite and `null` for a release; the
   * conditional UPDATE carries the matching state guard (`IS NULL` / `IS NOT
   * NULL`) so a replay is refused rather than silently re-stamping a new instant
   * and re-ordering two already-expedited parcels against each other.
   *
   * Answers `false` when nothing was applied — the port's convention — which the
   * worklist service then explains as a stale token or an illegal action.
   */
  setExpedited(input: SetFulfillmentWorkExpeditedInput): Promise<boolean>;

  recordLineProgress(input: RecordFulfillmentLineProgressInput): Promise<boolean>;

  /**
   * Add ONE line to an existing, still-open work (#3940: a gift added by hand to
   * a routed order). A narrow conditional INSERT, never a save of the work:
   * it lands only while the work is non-terminal and its parcel is not closed,
   * and `(workId, orderLineId)` is the line's identity, so a retry adds nothing.
   * The parent row is read `FOR SHARE` inside the same statement, so a parcel
   * close that commits while the insert runs is waited for and `parcelClosedAt`
   * is re-checked against it: a line never lands on a parcel closed concurrently.
   * `false` means not applied (work closed, terminal, missing, or line present).
   */
  addLine(workId: string, line: CreateFulfillmentWorkLineInput): Promise<boolean>;

  /** Raises `FulfillmentHoldLimitExceededError` past `FULFILLMENT_HOLD_ACTIVE_LIMIT`. */
  placeHold(input: PlaceFulfillmentHoldInput): Promise<FulfillmentHold>;

  /**
   * Raises `FulfillmentHoldNotFoundError` or `FulfillmentHoldAlreadyReleasedError` —
   * the two zero-row causes are different facts.
   */
  releaseHold(input: ReleaseFulfillmentHoldInput): Promise<FulfillmentHold>;

  listActiveHolds(workId: string): Promise<FulfillmentHold[]>;

  /**
   * The BATCHED sibling of `listActiveHolds`, for the worklist read (#2406).
   *
   * One query for the whole page rather than one per work: at `limit = 100` the
   * per-work call in a loop is 100 queries. Batched once BEFORE the loop, never
   * inside it — the `getEarliestOrderDateByConnection` (#2083) precedent.
   *
   * Keyed by work id. A work with no active hold is absent from the map rather
   * than present with an empty array, so a caller must default.
   */
  listActiveHoldsForWorks(workIds: readonly string[]): Promise<Map<string, FulfillmentHold[]>>;

  /**
   * Take a row lock on the work and read it with its lines, inside `transaction`
   * (#2418, stories E3/E5).
   *
   * **This is what makes over-packing enforceable.** The cap is per line and
   * greater than one, so no unique index can express it: at READ COMMITTED two
   * concurrent verifications each count `n`, each insert, and the line lands at
   * `n + 2` against a cap of `n + 1` with nothing raised anywhere. The
   * conflicting row is a PHANTOM, so it cannot be locked before it exists and a
   * `SELECT` guard enforces nothing — only the parent row serialises
   * count-then-insert. That is the identical adjudication `fulfillment_holds`
   * already carries for its ≤10 active-hold cap, one table over, and the reason
   * a trigger was rejected there applies here too: the integration harness
   * builds schema by `synchronize`, which emits none.
   *
   * It is also the serialisation point between a completing verification and a
   * concurrent reopen, which would otherwise re-shut a box the reopener had
   * just opened.
   *
   * Returns `null` when there is no such work.
   */
  lockWorkForVerification(
    workId: string,
    transaction: FulfillmentWorkTransaction
  ): Promise<FulfillmentWork | null>;

  /**
   * Record one verified unit at the pack bench (#2418, story E1).
   *
   * Answers `true` when a row was written and `false` when this exact gesture
   * was already recorded — a retry, a sleeping tablet, a reflex double-trigger
   * on ONE physical action. The discrimination is
   * `UQ_fulfillment_work_verifications_gesture` and an `ON CONFLICT DO NOTHING`,
   * never a read-then-insert: at READ COMMITTED the conflicting row is a phantom
   * that cannot be locked before it exists, so a `SELECT` guard enforces nothing
   * (the `fulfillment_progress_claims` reasoning, one table over).
   *
   * `false` is therefore an ordinary, successful outcome and never an error.
   */
  recordParcelVerification(
    input: RecordParcelVerificationInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean>;

  /**
   * Active verified units per line, for ONE work.
   *
   * Reads only rows with `voidedAt IS NULL`, which is what the partial index
   * serves. A line with no verified unit is ABSENT from the array rather than
   * present with a zero, so a caller must default — the `listActiveHoldsForWorks`
   * convention.
   *
   * Takes the transaction handle so the recount that decides whether to shut the
   * box sees the row the same transaction just inserted, and so two concurrent
   * verifications cannot both read a pre-insert count and both decide they were
   * not the last (see `FulfillmentVerificationService`).
   */
  countParcelVerifications(
    workId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<ParcelVerifiedCount[]>;

  /**
   * Shut the box (#2418, D18) — `parcelClosedAt` and `packedByUserId` in ONE
   * guarded UPDATE (`WHERE "parcelClosedAt" IS NULL`).
   *
   * The guard is the at-most-once claim, the `claimWaybillRelay` /
   * `recordAcceptance` idiom: two concurrent completing verifications race here
   * and exactly one wins, so a parcel is never closed twice and
   * `packedByUserId` is never rewritten by the loser.
   *
   * It bumps `version` like every other header write on this port, because that
   * token counts STATE CHANGES and a client polling the parcel must see the
   * close as one.
   *
   * `packedByService` is deliberately NOT written: `CHK_fulfillment_works_packed_actor`
   * makes the two mutually exclusive, and a bench close always has a user.
   *
   * *Always* is now enforced rather than assumed (#2890): a
   * `ClaimParcelCloseInput.packedByUserId` of `null` writes a closed row naming
   * nobody, which `CHK_fulfillment_works_closed_parcel_actor` refuses. The
   * shipped route cannot supply one — `BenchVerifyUnitInput.verifiedByUserId` is
   * a non-nullable `string` — so the constraint is the backstop for a caller
   * that does not exist yet rather than a condition anything hits.
   */
  claimParcelClose(
    input: ClaimParcelCloseInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean>;

  /**
   * Open it again (#2418, E6) — clear `parcelClosedAt` and the attribution, and
   * VOID every active verification, in one transaction.
   *
   * Voiding rather than deleting is what makes the reopen auditable: the rows'
   * `voidedAt` / `voidedByUserId` ARE the record of who reopened it and when, so
   * no second table and no `lastReopenedAt` column exists.
   *
   * Voiding rather than KEEPING the counts is forced: a closed parcel's counts
   * are by definition full, so keeping them would re-shut the box on the next
   * recount and "verification resumes" would be unexpressible.
   *
   * Guarded on `"parcelClosedAt" IS NOT NULL`; answers `false` when there was
   * nothing to reopen. Refusing a SHIPPED parcel is the service's, because the
   * fact lives in a sibling context this leaf may not read.
   */
  reopenParcel(
    input: ReopenParcelWriteInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean>;

  /**
   * Stamp the FIRST time this parcel's invoice was printed at the bench
   * (pack-bench completion). Fill-in-when-NULL — `WHERE "invoicePrintedAt" IS NULL` — so a
   * reprint never moves it: the question is "was it ever printed", and a
   * later value would make a reprint look like the original print.
   *
   * `false` means it was already recorded — an ordinary, successful outcome
   * and never an error. Does NOT bump `version`: this is a display-only fact,
   * the same reading `recordLineProgress`'s counters carry.
   */
  markInvoicePrinted(workId: string, at: Date): Promise<boolean>;

  /**
   * The label sibling of `markInvoicePrinted` (pack-bench completion). Same shape, same
   * fill-in-when-NULL claim, same no-version-bump reading. Called from a
   * SIBLING context (`shipping`) that resolves this work id off
   * `Shipment.fulfillmentWorkId` (#2402) — this method itself takes only the
   * id it is handed.
   */
  markLabelPrinted(workId: string, at: Date): Promise<boolean>;

  /** The packing-slip sibling of `markInvoicePrinted` (#4369). Same fill-in-when-NULL claim. */
  markSlipPrinted(workId: string, at: Date): Promise<boolean>;

  /**
   * Record that this parcel's buyer note was acknowledged at the bench (#3538,
   * D12). Fill-in-when-NULL on `buyerNoteAcknowledgedAt`, with the actor in the
   * same statement, so the FIRST acknowledgement wins and a replay is a no-op.
   * `false` means "not applied" (already acknowledged, or no such work), never
   * an error. Does NOT bump `version`: display-only.
   */
  acknowledgeBuyerNote(workId: string, at: Date, byUserId: string): Promise<boolean>;

  /**
   * Declare this parcel finished and off the bench — the explicit
   * completion act the pack-bench completion research found missing.
   * `"completedAt"` and `"completedByUserId"` in ONE guarded UPDATE
   * (`WHERE "completedAt" IS NULL AND "parcelClosedAt" IS NOT NULL`), the
   * `claimParcelClose` at-most-once idiom: a parcel cannot be completed
   * twice, and cannot be completed before it is packed.
   *
   * Bumps `version`, unlike the two print marks above: unlike those, this IS
   * the terminal legality-gated act on this surface.
   *
   * `false` means the guard did not hold — the caller re-reads to tell a
   * stale token apart from an already-completed or not-yet-closed parcel,
   * the `transitionStatus` / `applyAction` convention.
   */
  claimCompletion(input: ClaimFulfillmentCompletionInput): Promise<boolean>;

  /**
   * Undo a declared completion (#3340 follow-up) — the undo `claimCompletion`
   * needed. An operator who tapped "done" by mistake must be able to take it
   * back without `reopenParcel`'s destructive ceremony (which voids every
   * verification): undoing touches ONLY `completedAt` / `completedByUserId`
   * and leaves `parcelClosedAt` and the whole verification ledger untouched.
   *
   * Guarded `WHERE "completedAt" IS NOT NULL` — the mirror of `claimCompletion`'s
   * own guard, at-most-once in the other direction. Bumps `version`: the same
   * legality-gated-act reasoning `claimCompletion` states for itself.
   *
   * `false` means the guard did not hold — the caller re-reads to tell a stale
   * token apart from a parcel that was never completed in the first place, the
   * `complete` / `applyAction` convention.
   */
  undoCompletion(input: UndoFulfillmentCompletionInput): Promise<boolean>;

  /**
   * Locate the most recent ACTIVE verification on a work, without voiding it
   * (#3405). A plain read: the caller decides whether to refuse (parcel
   * closed) before spending a write.
   *
   * Ordered `verifiedAt DESC` — `CreateDateColumn` is `timestamptz`, whose
   * resolution makes a genuine tie between two distinct physical scans
   * vanishingly unlikely on one bench, the same tolerance the rest of this
   * repository accepts elsewhere (e.g. an equal `observedAt` reading as a job
   * retry). `null` when nothing is active to undo.
   */
  findLatestActiveVerification(
    workId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<LatestActiveParcelVerification | null>;

  /**
   * The most recent ACTIVE verification on ONE line of a work (#3961), or
   * `null`. The line-scoped sibling of {@link findLatestActiveVerification}:
   * a box the shop lowered must lose a unit of THAT item, whichever line the
   * packer happened to scan last.
   */
  findLatestActiveVerificationForLine(
    workId: string,
    workLineId: string,
    transaction?: FulfillmentWorkTransaction
  ): Promise<LatestActiveParcelVerification | null>;

  /**
   * Void ONE row by id (#3405) — the write half of undo-last-scan.
   *
   * Guarded on `"voidedAt" IS NULL`, the same at-most-once claim idiom every
   * other terminal write on this aggregate uses: if the row was already
   * voided between the read and this write (a concurrent reopen, or a second
   * undo racing the first), this answers `false` rather than voiding a row
   * twice or double-decrementing a count that already moved.
   */
  voidVerificationById(
    verificationId: string,
    input: VoidLastVerificationWriteInput,
    transaction?: FulfillmentWorkTransaction
  ): Promise<boolean>;

  /**
   * The whole per-unit ledger for one work, newest first (#3411).
   *
   * Every row, active and voided alike — a "recent activity" log needs to
   * show an undo happened, not just its absence from a count. No `LIMIT`:
   * a parcel's line count already bounds the ledger's size, and the caller
   * decides how much of it to render.
   */
  listVerifications(workId: string): Promise<readonly ParcelVerificationEvent[]>;
}
