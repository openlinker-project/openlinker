/**
 * Bench parcel service contract (#2418, `W3b-5`, spec §§ 2.4–2.5)
 *
 * ## There is no `closeParcel`, and there never will be
 *
 * Decision D18: *"the parcel closes on the last verification, with no
 * confirmation step."* The close is a consequence of `verifyUnit` inside the
 * core service's own transaction, so this interface has nothing for a commit
 * control to call — a "Done" button on the bench is not discouraged, it has no
 * method. `no-parcel-commit-control.spec.ts` asserts that neither this
 * interface nor the controller behind it ever grows one.
 *
 * @module apps/api/src/bench/application/interfaces
 */
import type { FulfillmentWorkView } from '@openlinker/core/fulfillment';

import type {
  BenchActivityEntryView,
  BenchBuyerNoteAcknowledgementResultView,
  BenchSourceChangeTakenOutResultView,
  BenchClaimResultView,
  BenchCompleteResultView,
  BenchUndoCompletionResultView,
  BenchParcelView,
  BenchReopenResultView,
  BenchUndoResultView,
  BenchVerificationResultView,
} from '../types/bench-parcel.types';

export const BENCH_PARCEL_SERVICE_TOKEN = Symbol('IBenchParcelService');

/** One unit into the box. The SAME shape for a scan and for a hand-confirm (D20). */
export interface BenchVerifyUnitInput {
  readonly workId: string;
  readonly workLineId: string;
  /** #2416's durable per-gesture id, minted client-side by BOTH paths. */
  readonly gestureId: string;
  /**
   * NON-NULLABLE, and that is the route half of #2890 F1.
   *
   * A verification can CLOSE the parcel (D18), and the close writes this value
   * into `fulfillment_works.packedByUserId`. Core's own `VerifyUnitInput` still
   * accepts `string | null`, because the per-unit verification ledger admits a
   * non-bench verifier — but the bench is not that caller, and while this field
   * was nullable the controller could source it from an optional
   * `@CurrentUser()` and produce a closed parcel naming nobody. Narrowing it
   * here makes that unrepresentable in the TYPE, one layer above the CHECK, so
   * the constraint stays a backstop rather than the thing turning a reachable
   * route into a 500.
   */
  readonly verifiedByUserId: string;
}

export interface BenchReopenInput {
  readonly workId: string;
  readonly reopenedByUserId: string | null;
  readonly expectedVersion?: number;
}

/** Undo the single most recent scan (#3405). No line, no gesture id — the packer is undoing the action they just took, not correcting one specific line's count. */
export interface BenchUndoInput {
  readonly workId: string;
  readonly actorUserId: string;
}

/**
 * Declare a parcel finished and off the bench (pack-bench completion) — everything after the
 * last scan (label applied, invoice inside, box on the trolley), made an
 * explicit act rather than left invisible.
 */
export interface BenchCompleteInput {
  readonly workId: string;
  readonly completedByUserId: string;
  readonly expectedVersion: number;
}

/**
 * Take back a completion, and keep every scan (#3415).
 *
 * The counterpart to `BenchCompleteInput`, and deliberately NOT a reopen: a
 * reopen unpacks the box, voiding nothing but putting the parcel back into a
 * state where units can be scanned again. This undoes the SECOND act alone -
 * the packer said "done" and meant a different box - so the contents stay
 * exactly as verified and only `completedAt` is cleared.
 *
 * Without it, a completion is a one-way door: `reopenParcel` is the only way
 * back, and it makes a packer re-do a box that was correctly packed.
 *
 * `undoneByUserId` is the verified token's user rather than the original
 * completer's, and it is not compared against it: any packer who may claim
 * this parcel may take back its completion, exactly as any of them may make
 * it. It is here so the act can be attributed, never to gate on.
 */
export interface BenchUndoCompletionInput {
  readonly workId: string;
  readonly undoneByUserId: string;
  readonly expectedVersion: number;
}

export interface IBenchParcelService {
  /**
   * Open the parcel — what must go in the box, and whether it may be packed.
   *
   * Raises `FulfillmentWorkNotFoundError` for an unknown work and
   * `BenchParcelNotAtThisBenchError` for one belonging to another executor;
   * both answer 404, because "not yours" and "does not exist" must look the
   * same from outside a scoped read.
   */
  getParcel(workId: string): Promise<BenchParcelView>;

  /**
   * "Done, I took it out" for a box held because the shop lowered an item
   * after packing started (#3961): voids that line's scans beyond what the
   * order now asks for, then re-checks the order so a matching box is applied
   * and released. Answers the parcel as it now stands.
   */
  confirmSourceChangeTakenOut(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly actorUserId: string;
  }): Promise<BenchSourceChangeTakenOutResultView>;

  /**
   * The work behind a parcel, scoped exactly as `getParcel` scopes it.
   *
   * Exists so the documents surface asks "may this session see this parcel"
   * through the SAME rule the box itself is opened by — story D2 applied to the
   * paperwork. It answers with the fulfilment read model rather than the bench
   * projection because the documents service needs `orderId`, which the parcel
   * view deliberately does not carry (a packer has no use for an internal order
   * id, and every field on that view is a disclosure decision).
   *
   * Raises the same two errors, which the controller answers 404.
   */
  getWorkForDocuments(workId: string): Promise<FulfillmentWorkView>;

  /** Verify one unit in (E1/E3/E4) — and shut the box when it was the last (E5). */
  verifyUnit(input: BenchVerifyUnitInput): Promise<BenchVerificationResultView>;

  /** Open a box shut by mistake (E6). Refused once the goods have gone (D19). */
  reopenParcel(input: BenchReopenInput): Promise<BenchReopenResultView>;

  /**
   * Undo the single most recent scan on an OPEN parcel (#3405) — a lighter,
   * inline correction distinct from `reopenParcel`. Refused `parcel-closed`
   * rather than reopening the box as a side effect.
   */
  undoLastScan(input: BenchUndoInput): Promise<BenchUndoResultView>;

  /**
   * Recent activity for this parcel (#3411), newest first — the verification
   * ledger projected with each line's product name.
   */
  listActivity(workId: string): Promise<BenchActivityEntryView[]>;

  /**
   * "Claim this parcel" (#3412) — a packer self-assigns a SPECIFIC parcel
   * they chose. `viewerId` is always the write's own target: this route can
   * never assign a parcel to anyone but the caller, which is the whole
   * difference from `PATCH :workId/assignment` (a supervisor's decision,
   * `@Roles('admin','operator')`, able to name anyone). Refused exactly as
   * `verifyUnit` would refuse a scan at this parcel, plus the ADR-074 lock.
   */
  claimParcel(workId: string, viewerId: string): Promise<BenchClaimResultView>;

  /**
   * Acknowledge this parcel's buyer note (#3538, D12) - who and when, per
   * parcel. Fill-once and idempotent: the first packer's acknowledgement is
   * never overwritten. Subject to the ADR-074 lock like every bench write, and
   * refused `no-buyer-note` when the order has nothing to acknowledge.
   *
   * It records a fact and gates nothing: scanning never waits on it, and it is
   * not a parcel close (ADR-071).
   */
  /** Tick one packing step of a line (#4371). Idempotent; throws `BenchStepRefusedError` when it cannot. */
  tickPackingStep(input: {
    readonly workId: string;
    readonly workLineId: string;
    readonly stepIndex: number;
    readonly viewerId: string;
  }): Promise<BenchParcelView>;

  acknowledgeBuyerNote(
    workId: string,
    viewerId: string
  ): Promise<BenchBuyerNoteAcknowledgementResultView>;

  /**
   * Declare this parcel finished and off the bench (pack-bench completion) — the ONE
   * explicit completion act, distinct from D18's silent auto-close on the
   * last verification. Refused `not-closed` before it is packed,
   * `already-completed` on a repeat, `version-conflict` on a stale token,
   * and `not-claimable-by-viewer` under the identical ADR-074 lock
   * `verifyUnit` enforces.
   */
  completeParcel(input: BenchCompleteInput): Promise<BenchCompleteResultView>;

  /**
   * Take back a completion without unpacking the box (#3415).
   *
   * Refused `not-completed` when the parcel was never marked done,
   * `version-conflict` on a stale token, and `not-claimable-by-viewer` under
   * the SAME ADR-074 lock `completeParcel` enforces - undoing a completion is
   * a legality-gated act on the very column completing it wrote, so the two
   * must answer the lock identically or a packer locked out of finishing a box
   * could still un-finish it.
   */
  undoCompletion(input: BenchUndoCompletionInput): Promise<BenchUndoCompletionResultView>;
}
