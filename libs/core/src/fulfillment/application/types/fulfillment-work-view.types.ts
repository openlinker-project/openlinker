/**
 * Worklist view types (#2406, `W3a-19`, DESIGN §5.2)
 *
 * What an operator surface is handed for a `FulfillmentWork`, and the set of
 * actions this surface will actually execute.
 *
 * ## The view is an explicit ALLOWLIST, never a spread
 *
 * It reaches an operator's browser, and this context sits one hop from
 * `RoutingShipTo`, which carries buyer PII (ADR-062). Listing every field by
 * hand is what stops a field added to `FulfillmentWork` later from silently
 * starting to leak — the #2393 / #2398 discipline, pinned by a spec using a
 * DISTRIBUTING `KeysOf<T>` (a bare `Extract<keyof …>` over a union reads the
 * intersection, so such an assertion is `never` and green forever).
 *
 * Deliberately excluded: `dispatchRelayedAt` (internal relay hygiene, #2401)
 * and a hold's `placedByService` (internal actor). The one operator fact the
 * relay column carries — that the channel has been told — rides out as
 * `channelNotifiedAt` instead (#3096), under a name no reader will mistake
 * for the relay's own bookkeeping.
 *
 * ## `activeHolds` is the authority on heldness, NOT `status`
 *
 * Nothing writes `status = 'on_hold'` (see the derivation's docblock), so a held
 * work reads `status: 'open'` with a non-empty `activeHolds`. A consumer
 * (#2410 / #2411) must render heldness from this array; rendering `status`
 * alone would show "Open" on a held row.
 *
 * ## The counters are DISPLAY-ONLY and the token does not protect them
 *
 * `recordLineProgress` deliberately does not bump the header's `version`
 * (#2400), so a counter can move under a client holding a valid token. Safe
 * today because no operator-invocable action reads one — a spec pins that — but
 * a consumer must not present these numbers as transactionally consistent with
 * `supportedActions`.
 *
 * @module libs/core/src/fulfillment/application/types
 */
import type { FulfillmentCancellationReason } from '@openlinker/core/fulfillment-authority';
import type { HoldReason } from '@openlinker/core/order-lifecycle';

import type { FulfillmentRequestStatus } from '../../domain/types/fulfillment-request-status.types';
import type { FulfillmentWorkAction } from '../../domain/types/fulfillment-work-action.types';
import type { FulfillmentWorkStatus } from '../../domain/types/fulfillment-work-status.types';

/** One line's quantity counters. Counters, never a per-line status (DESIGN §5.2). */
export interface FulfillmentWorkLineView {
  readonly id: string;
  readonly orderLineId: string;
  readonly productVariantId: string;
  readonly totalQuantity: number;
  readonly fulfilledQuantity: number;
  readonly cancelledQuantity: number;
}

/** An active hold, projected. `placedByService` is withheld. */
export interface FulfillmentHoldView {
  readonly id: string;
  readonly reason: HoldReason;
  readonly note: string | null;
  readonly placedAt: Date;
  /**
   * The hold was placed because the order source changed a line after routing
   * (#3961), not by a person. Derived from the withheld actor so a surface can
   * name it without learning service identifiers.
   */
  readonly fromSourceChange: boolean;
}

/** A work object as an operator surface sees it. */
export interface FulfillmentWorkView {
  readonly id: string;
  readonly orderId: string;
  readonly locationId: string | null;
  readonly deliveryMethod: string | null;
  readonly assignedConnectionId: string | null;
  /**
   * A supervisor's advisory pre-assignment of this parcel to a specific
   * packer, `null` for none (#3336/#3337, ADR-074). A distinct axis from
   * `assignedConnectionId` — that one is the HOLDER connection.
   */
  readonly assignedToUserId: string | null;

  /**
   * When this parcel last became unassigned, ISO-8601, or `null` (#3424).
   *
   * `null` means two different things and the caller must read it against
   * `assignedToUserId` rather than alone: on an ASSIGNED row it means "it is
   * assigned right now, there is no waiting to report"; on an UNASSIGNED row
   * it means the row predates this column, which is an UNKNOWN age, never a
   * zero one. A board rendering "sat unassigned 0m" for the second case would
   * claim a parcel just arrived when it may have waited a week.
   */
  readonly unassignedSince: string | null;
  /**
   * Whether a packer other than `assignedToUserId` may still work this
   * parcel. `true` is the advisory default. Server-side enforcement of
   * `false` lives in `BenchParcelService.verifyUnit` (#3337), not here — this
   * field only reports the operator's decision.
   */
  readonly selfServeEligible: boolean;
  readonly status: FulfillmentWorkStatus;
  readonly requestStatus: FulfillmentRequestStatus;
  readonly assignmentAttempt: number;
  readonly cancellationReason: FulfillmentCancellationReason | null;
  readonly externalWorkId: string | null;
  readonly acceptedAt: Date | null;
  readonly cancelledAt: Date | null;
  /**
   * When an operator pushed this ahead of deadline order (#2416, spec D22), or
   * `null` for ordinary deadline order.
   *
   * On the allowlist because D22 requires the surface to show *that* a parcel
   * was expedited rather than silently reordering the list under a packer — a
   * list that reorders itself is a list they stop trusting.
   */
  readonly expeditedAt: Date | null;
  /**
   * When the pack bench shut the box (#2418, D18), or `null` while it is open.
   *
   * On the allowlist because the bench's own parcel read is built over this
   * view, and because the unlabelled-parcel list selects on it. It is NOT
   * `status`: packing is a part of the executor's job, not the end of it.
   */
  readonly parcelClosedAt: Date | null;
  /**
   * Who shut it — the LAST verifier (#2418, D13), `null` while it is open.
   *
   * A USER ID rather than a name: resolving a name is the consumer's, and this
   * view holds no PII (see the allowlist note above). `packedByService` is
   * deliberately absent for the same reason `placedByService` is on a hold —
   * an internal actor an operator surface has no use for.
   */
  readonly packedByUserId: string | null;
  /**
   * When this parcel's invoice was FIRST printed (pack-bench completion), or `null` if never.
   * Fill-in-when-NULL — a reprint never moves it. On the allowlist because the
   * bench's own document surface (`BenchDocumentsController`) reads it to
   * decide whether "print the invoice" or "reprint it" is the honest label.
   */
  readonly invoicePrintedAt: Date | null;
  /** The label sibling of `invoicePrintedAt` (pack-bench completion). Same reading. */
  readonly labelPrintedAt: Date | null;
  /**
   * The packing-slip sibling of `labelPrintedAt` (#4369). Optional so a caller that
   * builds a view by hand and never prints slips reads `null`; the repository always sets it.
   */
  readonly slipPrintedAt?: Date | null;
  /**
   * When an operator declared this parcel finished and off the bench (pack-bench completion),
   * or `null` until that act. A DISTINCT completion instant from
   * `parcelClosedAt` — see `FulfillmentWork.completedAt`'s own docblock for
   * why the two are never merged.
   */
  readonly completedAt: Date | null;
  /**
   * Who declared it — a USER ID, matching `packedByUserId`'s own reading:
   * resolving a name is the consumer's, and this view holds no PII.
   */
  readonly completedByUserId: string | null;
  /** When this parcel's buyer note was first acknowledged (#3538), or `null`. */
  readonly buyerNoteAcknowledgedAt: Date | null;
  /** Who acknowledged it - a USER ID, like `completedByUserId`. */
  readonly buyerNoteAcknowledgedByUserId: string | null;
  /**
   * When the dispatch fact for this parcel was settled with its sales channel
   * (#3096, G02-3), or `null` while it is not.
   *
   * Read from `dispatchRelayedAt`, which stays off this view under its own
   * name: that column is relay hygiene and its spelling invites a reader to
   * branch on it. This is the one operator-relevant fact it carries — "has the
   * channel been told this shipped?" — exposed read-only and under a name
   * that says so. It marks the relay as RESOLVED, which includes a channel
   * that does not accept dispatch notices at all, so a consumer must not word
   * it as a confirmation the channel acknowledged.
   */
  readonly channelNotifiedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly lines: readonly FulfillmentWorkLineView[];
  readonly activeHolds: readonly FulfillmentHoldView[];
  /**
   * What is legal next, derived SERVER-SIDE. Never recomputed by a client —
   * that is the whole point (DESIGN §5.2, "actions yes, states no").
   */
  readonly supportedActions: readonly FulfillmentWorkAction[];
  /** The optimistic token. Required on every action; a stale one answers 409. */
  readonly version: number;
}

/** A page of the worklist. */
export interface FulfillmentWorkPageView {
  readonly works: readonly FulfillmentWorkView[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

/**
 * The actions THIS surface executes.
 *
 * Narrower than what `deriveSupportedActions` finds legal, and the gap is
 * deliberate and temporary:
 *
 * - `submit` / `request_cancellation` are legal operator intents that this
 *   service cannot yet carry out. #2409 has since landed a real
 *   `FulfillmentExecutorPort` (`OlFulfillmentExecutorAdapter`, dispatched by the
 *   `openlinker.oms.v1` plugin under the `FulfillmentExecutor` capability), so
 *   the executor half is no longer the blocker it was when this gate was
 *   written. TWO things still are, and the second is the substantive one:
 *
 *     1. The executor is still resolved by the HOST — `DispatchFulfillmentWorkInput`
 *        takes it as a field, and nothing resolves one per work object here.
 *     2. That same input requires a `shipTo: RoutingShipTo`, which carries buyer
 *        PII (ADR-062) — and this read model deliberately holds none of it (see
 *        the allowlist above, and its spec). Wiring `submit` through this service
 *        would mean giving the operator READ MODEL a reason to load a ship-to,
 *        which is exactly the coupling the projection is shaped to avoid.
 *
 *   So the honest owner of `submit` is a dispatch path that already has both,
 *   not this one. Lifting the gate is still a one-line edit here once such a
 *   caller exists, because the legality rule is written and tested now.
 * - `accept` / `reject` / `accept_cancellation` / `reject_cancellation` are the
 *   HOLDER's replies (#2399) and are never operator actions; the derivation
 *   never emits them at all.
 *
 * The view is filtered through this set, so an operator is never shown a control
 * that would 400 — omission is the safe direction, and telling a client an
 * action is legal and then refusing it would be the very drift this read model
 * exists to remove.
 */
export const OPERATOR_INVOCABLE_ACTIONS = [
  'schedule',
  'hold',
  'release_hold',
  'mark_in_progress',
  'close',
  'force_cancel',
  // #2416 / spec D22. Exactly one of the two is ever offered on a given work —
  // the derivation picks the direction, so a client never has to.
  'expedite',
  'release_expedite',
] as const satisfies readonly FulfillmentWorkAction[];

export type OperatorInvocableAction = (typeof OPERATOR_INVOCABLE_ACTIONS)[number];

/** Narrow an untrusted route parameter to an action this surface will execute. */
export function isOperatorInvocableAction(value: unknown): value is OperatorInvocableAction {
  return (
    typeof value === 'string' &&
    (OPERATOR_INVOCABLE_ACTIONS as readonly string[]).includes(value)
  );
}

/**
 * Why a guarded action was refused, as a STABLE machine-readable code.
 *
 * Both refusals answer 409 and both carry a refreshed `supportedActions`, but a
 * client must act on them differently: a stale token is retryable with the fresh
 * version, while an action that is no longer legal is not — re-sending it just
 * fails again. Before this existed the only way to tell them apart was sniffing
 * for the presence of `currentVersion` in the body, which is exactly the
 * brittle, inferred contract this read model exists to remove.
 *
 * The code is the discriminator; the message is for humans and may change.
 */
export const FulfillmentWorkConflictCodeValues = [
  /** The token was stale — somebody moved the work first. Re-read and retry. */
  'version_conflict',
  /** The token matched; the action is simply not legal in the current state. */
  'action_not_legal',
] as const;

export type FulfillmentWorkConflictCode = (typeof FulfillmentWorkConflictCodeValues)[number];

/**
 * What an operator sends with an action.
 *
 * `expectedVersion` is REQUIRED — there is no unguarded action path, because an
 * optional token is a token somebody forgets.
 */
export interface ApplyFulfillmentWorkActionInput {
  readonly workId: string;
  readonly action: OperatorInvocableAction;
  readonly expectedVersion: number;
  /** `hold`: the hold reason. Required for `hold`, ignored otherwise. */
  readonly holdReason?: HoldReason;
  /** `force_cancel`: why. Required for `force_cancel`, ignored otherwise. */
  readonly cancellationReason?: FulfillmentCancellationReason;
  /** `release_hold`: which hold. Required for `release_hold`. */
  readonly holdId?: string;
  readonly note?: string | null;
  readonly releaseNote?: string | null;
  /** Audit actor, when the caller has one. */
  readonly actorUserId?: string | null;
}

/**
 * The assignment PATCH (#3337, ADR-074) — deliberately NOT one of
 * `ApplyFulfillmentWorkActionInput`'s actions. ADR-074 states the reason:
 * "a staffing decision one layer below the [ADR-052] authority matrix, not a
 * new row in it" — and `OPERATOR_INVOCABLE_ACTIONS` is that matrix's own
 * legality-gated vocabulary. Folding assignment in would make an advisory
 * staffing act subject to `supportedActions` / `expectedVersion` legality
 * gating built for execution-state transitions it is not one of.
 *
 * Each field is OPTIONAL and independently applied — `undefined` means
 * "leave alone", never "clear". `assignedToUserId: null` clears an
 * assignment; a string sets or reassigns it (`assignToPacker` is not
 * claim-once, so reassigning an already-assigned parcel is legal). At least
 * one field must be present — the service refuses an all-`undefined` patch
 * rather than silently no-op-succeeding.
 */
export interface UpdateFulfillmentWorkAssignmentInput {
  readonly workId: string;
  readonly assignedToUserId?: string | null;
  readonly selfServeEligible?: boolean;
  /**
   * An OPTIONAL lost-update guard (#3340 second follow-up) — orthogonal to
   * ADR-074's "outside the authority matrix" placement, which is about
   * LEGALITY (which system may act), not about protecting a caller's own
   * read from being silently overwritten. Without it, two supervisors
   * dragging the same task to two different packers both received a 200,
   * last write winning with neither told.
   *
   * Optional so every existing caller (one that has not read a version to
   * supply) keeps today's unconditional behaviour on deploy. When supplied,
   * a mismatch — on EITHER write this input fans out to — raises
   * `FulfillmentWorkVersionConflictError`, the `applyAction` convention.
   */
  readonly expectedVersion?: number;
}

/**
 * What `claimAssignment` answers (#3340 follow-up).
 *
 * `work` is the FRESH read either way — a successful claim's own effect, or
 * (on `claimed: false`) the row a peer's claim just moved underneath the
 * caller. A caller must never project the pre-write object it read before
 * calling this method: that is precisely the stale-view bug this method
 * exists to close (two packers both being told they "claimed" a parcel that
 * only one of them actually holds).
 */
export interface ClaimFulfillmentWorkAssignmentResult {
  readonly claimed: boolean;
  readonly work: FulfillmentWorkView;
}
