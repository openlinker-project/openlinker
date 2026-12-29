/**
 * Parcel verification (#2418, `W3b-5`, spec § 2.5)
 *
 * What the pack bench does to one box: verify a unit into it, read where it has
 * got to, and — only when it was closed by mistake — open it again.
 *
 * ## There is no `closeParcel`, and that absence is the contract
 *
 * Decision D18: *"the parcel closes on the last verification, with no
 * confirmation step."* The close is a consequence of `verifyUnit`, inside the
 * same transaction, so **there is nothing for a commit control to call**. A
 * "Done" button on the bench is not merely discouraged, it has no method — and
 * `no-parcel-commit-control.spec.ts` asserts that this interface never grows
 * one.
 *
 * ## One method for a scan and for a hand-confirm
 *
 * Decision D20. `VerifyUnitInput` names a LINE; the scanned value is resolved to
 * one above this seam and then discarded. So the two paths are not merely
 * recorded the same way, they are the same call — which is what makes
 * *"indistinguishable in storage"* a property of the type rather than a
 * convention somebody has to keep.
 *
 * ## What this does NOT do
 *
 * It emits nothing. Telling the rest of the system that a parcel was packed —
 * `IFulfillmentProgressService`, the order-grain derivation, the desktop
 * worklist — is #2420's, and this context deliberately does not reach for it.
 * `fulfillment_work_lines.fulfilledQuantity` is likewise untouched: its own
 * column docblock reserves it for progress ingress.
 *
 * @module libs/core/src/fulfillment/application/interfaces
 */
import type {
  CompleteInput,
  CompleteResult,
  ParcelVerificationEvent,
  ParcelVerificationState,
  ReopenParcelInput,
  ReopenParcelResult,
  UndoCompletionInput,
  UndoCompletionResult,
  UndoLastVerificationInput,
  UndoLastVerificationResult,
  VoidSurplusOnLineInput,
  VoidSurplusOnLineResult,
  VerifyUnitInput,
  VerifyUnitResult,
} from '../../domain/types/fulfillment-verification.types';

export interface IFulfillmentVerificationService {
  /**
   * Where this parcel has got to. A pure read; it closes nothing.
   *
   * Raises `FulfillmentWorkNotFoundError` for an unknown work, because a bench
   * asking about a parcel that does not exist is a different fact from a parcel
   * with nothing verified yet.
   */
  getState(workId: string): Promise<ParcelVerificationState>;

  /**
   * Verify one unit into the box (stories E1, E3, E4) — and shut the box when it
   * was the last (E5/D18).
   *
   * Never throws for a modelled refusal: an over-pack, a closed parcel and an
   * unknown line are all ordinary answers a packer must be shown, not errors.
   * Each records **nothing** — no ledger row, and no consumption of the gesture
   * id, so the packer's next correct scan of the same physical action is not
   * deduplicated away.
   */
  verifyUnit(input: VerifyUnitInput): Promise<VerifyUnitResult>;

  /**
   * Open a parcel closed by mistake (story E6, decision D19).
   *
   * Every active verification is voided, so verification resumes from zero —
   * forced, because a closed parcel's counts are by definition full and keeping
   * them would re-shut the box on the next recount. It is also the honest
   * answer to the case E6 exists for: a mis-scan completed the count, and
   * nobody knows which unit was wrong.
   */
  reopenParcel(input: ReopenParcelInput): Promise<ReopenParcelResult>;

  /**
   * Undo the single most recent scan on an OPEN parcel (#3405) — a lighter
   * correction than `reopenParcel`, offered inline beside the line a packer
   * just scanned rather than the full close-then-reopen ceremony.
   *
   * Refuses `parcel-closed` rather than reopening the box as a side effect:
   * a closed parcel already went through D18's silent auto-close, and undoing
   * INTO that state without the operator ever seeing a reopen confirmation
   * would let a packer un-close a box with no record that they meant to.
   *
   * Refuses `nothing-to-undo` when no active verification exists to void.
   * Never throws for either — both are ordinary answers a packer is shown.
   */
  voidLastVerification(
    input: UndoLastVerificationInput
  ): Promise<UndoLastVerificationResult>;

  /**
   * Void the active units of one line beyond `keep` (#3961), newest first, so
   * a box the shop lowered counts only what the order now asks for. Refuses a
   * closed parcel for the reason `voidLastVerification` does. Idempotent: a
   * line already at or below `keep` voids nothing.
   */
  voidSurplusOnLine(input: VoidSurplusOnLineInput): Promise<VoidSurplusOnLineResult>;

  /**
   * The whole per-unit ledger for one work, newest first (#3411) — a pure
   * passthrough of the repository read, for a "recent activity" log.
   */
  listVerifications(workId: string): Promise<readonly ParcelVerificationEvent[]>;

  /**
   * Stamp the FIRST time this parcel's invoice was printed (pack-bench completion). A pure
   * passthrough to the repository's fill-in-when-NULL claim — `false` means
   * it was already recorded, an ordinary outcome the caller need not act on.
   *
   * Never throws for an unknown work id: the caller (a document download)
   * already resolved the work to serve the document, so a passthrough
   * `false` is indistinguishable from, and as harmless as, a benign reprint.
   */
  markInvoicePrinted(workId: string, at: Date): Promise<boolean>;

  /** The label sibling of `markInvoicePrinted` (pack-bench completion). Same contract. */
  markLabelPrinted(workId: string, at: Date): Promise<boolean>;

  /** The packing-slip sibling of `markInvoicePrinted` (#4369). Same contract. */
  markSlipPrinted(workId: string, at: Date): Promise<boolean>;

  /**
   * Record the first acknowledgement of the buyer note on this parcel (#3538).
   * A passthrough to the repository's fill-once claim: `false` = already
   * acknowledged (or unknown work), an ordinary outcome. Never blocks scanning
   * and is not a parcel close.
   */
  acknowledgeBuyerNote(workId: string, at: Date, byUserId: string): Promise<boolean>;

  /**
   * Declare a parcel finished and off the bench (pack-bench completion) — a distinct,
   * explicit completion act from D18's silent auto-close.
   *
   * Never throws for a modelled refusal: a not-yet-closed parcel, an
   * already-completed one and a stale token are all ordinary answers a
   * packer must be shown, not errors.
   *
   * @throws {FulfillmentWorkNotFoundError} the work vanished between the
   *   failed claim and the re-read that explains it — not reachable through
   *   any shipped caller, which always resolves the work first.
   */
  complete(input: CompleteInput): Promise<CompleteResult>;

  /**
   * Take back a declared completion (#3340 follow-up) — the undo `complete`
   * needed. Unlike `reopenParcel`, this touches ONLY `completedAt` /
   * `completedByUserId`: the box itself was correctly packed, so the
   * verification ledger and `parcelClosedAt` are untouched.
   *
   * Never throws for a modelled refusal: a parcel that was never completed
   * and a stale token are both ordinary answers a caller must be shown, not
   * errors.
   */
  undoCompletion(input: UndoCompletionInput): Promise<UndoCompletionResult>;
}
