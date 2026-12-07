/**
 * Pack-bench parcel presentation rules (#2418, `W3b-5`)
 *
 * Pure functions turning the parcel and document reads into what the surface
 * renders. No React, no I/O.
 *
 * ## Every server vocabulary degrades out loud, never silently
 *
 * `refusal`, a verification `reason` and a reopen `reason` all arrive as plain
 * strings, so a newer backend can hand this build a value it was not compiled
 * against. Each resolver below has an explicit unknown arm that says the bench
 * cannot explain what happened — never a blank, and never a cheerful default. A
 * packer told nothing is a packer who scans on.
 *
 * ## The interrupt fires on ONE condition (D4/D21)
 *
 * {@link hasBecomeUnpackable} is the whole rule, and it reads `refusal` alone —
 * the same field the list colours its rows from, and the field the API projects
 * from the same shared eligibility rule. Nothing about a buyer, a price or a
 * document can move it, which is what stops the interrupt going off for a change
 * the packer cannot act on.
 *
 * @module apps/web/src/features/bench/lib
 */
import {
  resolveInvoiceAbsenceAudience,
  resolveSalesDocumentReasonCopy,
  type InvoiceAbsenceAudience,
  type SalesDocumentGateReasonCopy,
} from '../../sales-documents';
import type { BenchDocuments, BenchParcel, BenchParcelLine } from '../api/bench-parcel.types';
import { getMessages, interpolate } from '../../../shared/i18n';
import { describeBenchDocumentCard } from './bench-sales-document';

/** How far one line has got. Never says HOW its units were confirmed. */
export type BenchLineState = 'verified' | 'in-progress' | 'not-started';

export function benchLineState(line: BenchParcelLine): BenchLineState {
  if (line.verifiedQuantity >= line.requiredQuantity) return 'verified';
  return line.verifiedQuantity > 0 ? 'in-progress' : 'not-started';
}

/** Units required across the whole box, and units verified into it. */
export function parcelTotals(parcel: BenchParcel): {
  readonly required: number;
  readonly verified: number;
} {
  return {
    required: parcel.lines.reduce((sum, line) => sum + line.requiredQuantity, 0),
    verified: parcel.lines.reduce((sum, line) => sum + line.verifiedQuantity, 0),
  };
}

/**
 * Which of two reads of one box is the newer? (#2421, story H2)
 *
 * The bench sends one request per physical gesture and a fast packer has
 * several in flight at once. Nothing orders the answers: the response recording
 * unit 1 can land AFTER the response recording unit 2, and a cache write that
 * takes whichever arrived last then shows `1 of 2` for a box the server holds
 * at `2 of 2`.
 *
 * That is H2's mirror image — a line displaying as LESS verified than the system
 * accepted — and under D18 it never surfaces, because the box closes on the
 * system's own count with no confirmation step in which the two are compared.
 * The packer sees a line still wanting a unit that is already in the box, scans
 * a third, and gets an over-pack refusal for a box that is simply finished.
 *
 * `version` is the API's own monotonic answer — the same field `reopen` sends
 * as `expectedVersion` — so the rule is a comparison rather than a guess.
 * Equal versions are accepted: a retry under one gesture id answers with the
 * identical parcel, and refusing it would leave a redundant but correct read
 * out for no gain.
 */
export function isNewerParcelRead(
  incoming: BenchParcel,
  cached: BenchParcel | undefined
): boolean {
  if (cached === undefined) return true;
  // A read of a DIFFERENT box is never comparable — versions are per work, so
  // comparing across them would drop a legitimate first read of the next
  // parcel whose version happens to be lower.
  if (cached.workId !== incoming.workId) return true;
  return incoming.version >= cached.version;
}

/** Is this box shut? The API's own answer, never inferred from the counts. */
export function isParcelClosed(parcel: BenchParcel): boolean {
  return parcel.closedAt !== null;
}

/**
 * D4/D21's trigger, and the only one.
 *
 * True when a box that could be packed can no longer be. It deliberately does
 * NOT fire on a box that was already refused when it opened — that is D2's
 * refusal screen, which the packer has already read, and interrupting them over
 * it would be an alarm about a fact they are looking at.
 */
export function hasBecomeUnpackable(
  previous: BenchParcel | undefined,
  next: BenchParcel
): boolean {
  if (next.refusal === null) return false;
  if (previous === undefined) return false;
  return previous.refusal === null;
}

/** The two hand-offs that end a parcel at this bench from outside (#4354). */
export type BenchParcelHandOff = 'reassigned' | 'done-elsewhere';

/**
 * Did the parcel change hands while this person had it open as theirs?
 *
 * Only a change between two reads of the SAME parcel counts. The pane is not
 * remounted when another queue row is opened, so `previous` can be the parcel
 * shown before; comparing across that switch announced "reassigned" to a
 * supervisor who had merely opened a parcel that was always someone else's.
 *
 * "Theirs" means the open box was assigned to them, or they scanned into an
 * unassigned one here. A supervisor watching another packer's box, which is a
 * normal state, never raises either event.
 */
export function detectParcelHandOff(
  previous: BenchParcel | undefined,
  next: BenchParcel,
  myUserId: string | null,
  packingHere: boolean
): BenchParcelHandOff | null {
  if (previous === undefined || myUserId === null) return null;
  if (previous.workId !== next.workId) return null;
  if (previous.closedAt !== null) return null;
  const wasMine =
    previous.assignedToUserId === myUserId || (previous.assignedToUserId === null && packingHere);
  if (!wasMine) return null;
  if (next.assignedToUserId !== null && next.assignedToUserId !== myUserId) return 'reassigned';
  if (next.closedAt !== null && next.packedByUserId !== null && next.packedByUserId !== myUserId) {
    return 'done-elsewhere';
  }
  return null;
}

/** D2's screen, and the interrupt's own headline, from one refusal vocabulary. */
export function describeParcelRefusal(refusal: string): {
  readonly title: string;
  readonly body: string;
  readonly interruptTitle: string;
} {
  const copy = getMessages('bench').parcel;
  switch (refusal) {
    case 'held':
      return {
        title: copy.refusal.heldTitle,
        body: copy.refusal.heldBody,
        interruptTitle: copy.interrupt.heldTitle,
      };
    case 'cancelled':
      return {
        title: copy.refusal.cancelledTitle,
        body: copy.refusal.cancelledBody,
        interruptTitle: copy.interrupt.cancelledTitle,
      };
    default:
      // A refusal this build does not know is still a refusal. It stops the
      // packing and says so — the safe direction — rather than being read as
      // "no reason given, carry on".
      return {
        title: copy.refusal.unknownTitle,
        body: copy.refusal.unknownBody,
        interruptTitle: copy.interrupt.unknownTitle,
      };
  }
}

/**
 * Why the server turned a unit away.
 *
 * `over-packed` is the only arm that needs the line, because it is the only one
 * whose sentence quotes the numbers — E3 requires the packer to be told the
 * count did not move.
 *
 * ## A retried CLOSING scan reads as `parcel-closed`, not `deduplicated`
 *
 * Worth knowing because it is the gesture most likely to lose its response: the
 * last unit's answer is the one that also shuts the box, so a network failure
 * there is followed by a retry that arrives at an already-closed parcel. The
 * server refuses it `parcel-closed` — its own eligibility check runs before the
 * gesture-id dedupe — so a SUCCESSFUL retry of a successful scan is rendered as
 * an error. That is the safe direction (the alternative is telling a packer a
 * unit counted when the surface cannot prove it) and the count beside it is
 * already `2 of 2`, so the screen does not contradict itself. It is recorded
 * here rather than papered over with a cheerier sentence: the copy stays true
 * to what the server said. (#2905 review)
 */
export function describeVerificationRefusal(
  reason: string | null,
  line: BenchParcelLine | undefined
): string {
  const copy = getMessages('bench').parcel.verify;
  switch (reason) {
    case 'over-packed':
      return interpolate(copy.overPacked, {
        required: line?.requiredQuantity ?? 0,
        kept: line?.verifiedQuantity ?? 0,
      });
    case 'not-packable':
      return copy.notPackable;
    case 'not-claimable-by-viewer':
      return copy.notYours;
    case 'parcel-closed':
      return copy.parcelClosed;
    case 'no-such-line':
      return copy.noSuchLine;
    case 'steps-pending':
      return getMessages('bench').stage.steps.firstTitle;
    default:
      return copy.unknownRefusal;
  }
}

/**
 * Why a reopen was turned down. `shipped` gets its own words — the box has
 * gone. `not-packable` (#3435 review) is the same ADR-074 assignment-lock
 * reason `describeVerificationRefusal` already renders above — this branch
 * overloads that one reason across every mutation the lock refuses, rather
 * than minting a per-method spelling, so the copy is reused verbatim here too.
 */
export function describeReopenRefusal(reason: string | null): string {
  const copy = getMessages('bench').parcel.closed;
  switch (reason) {
    case 'shipped':
      return copy.reopenShipped;
    case 'not-closed':
      return copy.reopenNotClosed;
    case 'not-packable':
      return getMessages('bench').parcel.verify.notPackable;
    default:
      return copy.reopenUnknownRefusal;
  }
}

/**
 * Why a completion was refused.
 *
 * `not-closed` should never be reachable — the control is offered only on a
 * closed box — but is named rather than folded into the default: a race with
 * a reopen from a second terminal is real, and a packer told nothing would
 * keep pressing a button that cannot work until they reload. `already-completed`
 * is deliberately NOT an error in the caller's eyes even though it shares this
 * function with the real refusals — the box really is finished, so the caller
 * treats that one reason as a reason to move on rather than to stay and retry.
 */
export function describeCompletionRefusal(reason: string | null): string {
  const copy = getMessages('bench').parcel.completion;
  switch (reason) {
    case 'not-closed':
      return copy.refusedNotClosed;
    case 'already-completed':
      return copy.refusedAlreadyCompleted;
    case 'version-conflict':
      return copy.refusedStale;
    case 'not-claimable-by-viewer':
      return copy.refusedLocked;
    default:
      return copy.refusedUnknown;
  }
}

/**
 * Why taking back a completion was refused.
 *
 * The counterpart to `describeCompletionRefusal`, over the WIDER refusal
 * union `undoCompletion` shares with it — `not-claimable-by-viewer` is the
 * same ADR-074 lock, checked at the same seam. `not-completed` should never
 * be reachable — the control is offered only on a completed box — but is
 * named rather than folded into the default for the same reason
 * `describeCompletionRefusal`'s `not-closed` is: a race with a second
 * terminal is real, and a packer told nothing would keep pressing a button
 * that cannot work until they reload.
 */
export function describeUndoCompletionRefusal(reason: string | null): string {
  const copy = getMessages('bench').parcel.completion;
  switch (reason) {
    case 'not-completed':
      return copy.undoRefusedNotCompleted;
    case 'version-conflict':
      return copy.undoRefusedStale;
    case 'not-claimable-by-viewer':
      return copy.undoRefusedLocked;
    default:
      return copy.undoRefusedUnknown;
  }
}

/**
 * What a completion confirm must ask about before it may proceed straight
 * through.
 *
 * Reads the SAME two facts the documents panel renders — `state === 'ready'`
 * from the current documents read, `*PrintedAt` from the parcel itself — so
 * this can never disagree with what the packer sees on the open box. A
 * document that is not `ready` (missing, or issued-but-not-printable) is
 * never reported as "unprinted": there is nothing this bench could print for
 * it, and naming it here would send the packer looking for a print button
 * that does not exist.
 */
export interface BenchCompletionPrintGaps {
  readonly invoiceUnprinted: boolean;
  readonly labelUnprinted: boolean;
  /** A gift order's priceless slip is ready and was never printed (#4369). */
  readonly slipUnprinted: boolean;
}

export function completionPrintGaps(
  parcel: BenchParcel,
  documents: BenchDocuments | undefined
): BenchCompletionPrintGaps {
  const slipReady = documents?.slip?.state === 'ready';
  return {
    slipUnprinted: slipReady && (parcel.slipPrintedAt ?? null) === null,
    // The card's own decision (#3647), so the confirm names an unprinted
    // invoice exactly when the panel offers "Print invoice". A receipt has no
    // print stamp, so it is never reported here as unprinted.
    // A gift box carries the priceless slip INSTEAD of the invoice, so an unprinted
    // invoice is never a gap there.
    invoiceUnprinted:
      !slipReady &&
      documents !== undefined &&
      describeBenchDocumentCard(documents).kind === 'invoice-ready' &&
      parcel.invoicePrintedAt === null,
    labelUnprinted: documents?.label.state === 'ready' && parcel.labelPrintedAt === null,
  };
}

/**
 * Why no invoice was issued, in the vocabulary the rest of the product uses.
 *
 * Delegates to `features/sales-documents`, which owns the one reason-to-copy map
 * guarded against the backend unions by
 * `scripts/check-sales-document-reason-mirror.mjs`. A second map here would be a
 * second answer to one question, and the guarded one would not be the one the
 * packer reads. `null` when nothing recorded a reason, or when this build does
 * not recognise the one recorded — the surface says so rather than rendering an
 * unlabelled gap.
 */
export function describeInvoiceBlock(
  blockReason: string | null,
  unresolvedReason: string | null
): SalesDocumentGateReasonCopy | null {
  return resolveSalesDocumentReasonCopy(
    blockReason as Parameters<typeof resolveSalesDocumentReasonCopy>[0],
    unresolvedReason as Parameters<typeof resolveSalesDocumentReasonCopy>[1]
  );
}

/**
 * Who, if anyone, already knows this box went out without an invoice.
 *
 * Delegates for the same reason `describeInvoiceBlock` does — the rule is the
 * sales-document vocabulary's, not the bench's, and a copy of it here would be
 * a second answer the guarded one does not govern.
 */
export function describeInvoiceAbsenceAudience(blockReason: string | null): InvoiceAbsenceAudience {
  return resolveInvoiceAbsenceAudience(
    blockReason as Parameters<typeof resolveInvoiceAbsenceAudience>[0]
  );
}
