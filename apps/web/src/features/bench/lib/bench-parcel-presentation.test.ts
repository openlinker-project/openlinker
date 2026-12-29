/**
 * Scan-refusal sentences (#3415)
 *
 * The pure chooser had no test of its own, and the one case worth pinning is
 * the pair that used to share a sentence: a parcel that must not be packed,
 * and a parcel that must not be packed BY YOU. They send the packer to two
 * different places, so a fallthrough here is an operational error rather than
 * a wording one.
 *
 * @module apps/web/src/features/bench/lib
 */
import { describe, expect, it } from 'vitest';

import type { BenchParcel } from '../api/bench-parcel.types';
import {
  describeUndoCompletionRefusal,
  describeVerificationRefusal,
  detectParcelHandOff,
} from './bench-parcel-presentation';
import { getMessages } from '../../../shared/i18n';

const benchWorkCopy = getMessages('bench').work;

describe('describeVerificationRefusal', () => {
  it('sends the packer back to the trolley only when the box really must not be packed', () => {
    expect(describeVerificationRefusal('not-packable', undefined)).toContain('take it back to the trolley');
  });

  it('does NOT send the packer back to the trolley when the box is merely somebody else’s', () => {
    // The box is fine. Returning a good parcel to the trolley because its
    // owner changed is the error this split exists to prevent.
    const message = describeVerificationRefusal('not-claimable-by-viewer', undefined);

    expect(message).toContain('another packer');
    expect(message).not.toContain('trolley');
  });

  it('never confuses the two', () => {
    expect(describeVerificationRefusal('not-claimable-by-viewer', undefined)).not.toBe(
      describeVerificationRefusal('not-packable', undefined)
    );
  });

  it('falls back to its own unknown sentence rather than guessing at a newer reason', () => {
    const message = describeVerificationRefusal('a-reason-this-build-does-not-know', undefined);

    expect(message).not.toContain('trolley');
    expect(message).not.toContain('another packer');
  });
});

/**
 * `describeUndoCompletionRefusal` (#3415) — the counterpart to
 * `describeCompletionRefusal`, over the wider refusal union that shares the
 * ADR-074 lock. The one reason worth pinning here directly, rather than only
 * through the component: `not-claimable-by-viewer` must NOT reuse the
 * trolley-bound wording a held or cancelled box gets, because the box is
 * fine — it is simply assigned to someone else right now.
 */
describe('describeUndoCompletionRefusal', () => {
  it('names the standing lock without sending the packer to the trolley', () => {
    const message = describeUndoCompletionRefusal('not-claimable-by-viewer');

    expect(message).toContain('assigned to someone else');
    expect(message).not.toContain('trolley');
  });

  it('says there was nothing to take back, when the box was never marked done', () => {
    expect(describeUndoCompletionRefusal('not-completed')).toContain(
      'there is nothing to take back'
    );
  });

  it('says the screen moved on, on a stale token', () => {
    expect(describeUndoCompletionRefusal('version-conflict')).toContain(
      'Somebody else changed this box'
    );
  });

  it('falls back to its own unknown sentence rather than guessing at a newer reason', () => {
    const message = describeUndoCompletionRefusal('a-reason-this-build-does-not-know');

    expect(message).not.toContain('trolley');
    expect(message).not.toContain('assigned to someone else');
  });

  it('never confuses the lock with the nothing-to-undo reason', () => {
    expect(describeUndoCompletionRefusal('not-claimable-by-viewer')).not.toBe(
      describeUndoCompletionRefusal('not-completed')
    );
  });
});

// ── #3438 review: two reasons, one state, two sentences ────────────────────
describe("the claim refusal and the act refusal stay distinguishable", () => {
  it('does not send a packer standing over an open box to "try a different one"', () => {
    // `'not-claimable'` (a refused CLAIM) and `'not-claimable-by-viewer'` (a
    // refused ACT on a parcel already open) both come from the same ADR-074
    // lock. `bench-parcel.types.ts` argues in one place why they are kept
    // apart; this is what stops a later tidy routing both to one string.
    //
    // The direction that matters: "That one is already assigned to someone.
    // Try a different one." is right for a claim and wrong for a packer who
    // is already holding the box.
    const claimSentence = benchWorkCopy.tabs.takeNextLocked;
    const actSentence = describeVerificationRefusal('not-claimable-by-viewer', undefined);

    expect(actSentence).not.toBe(claimSentence);
    expect(actSentence).not.toMatch(/try a different one/i);
  });
});

/**
 * `detectParcelHandOff` (#4354) - "reassigned" and "done elsewhere" are about a
 * box this person had open as theirs. A supervisor opening a parcel that was
 * always another packer's is a normal state, and the read before it belongs to
 * whatever parcel was open before, so neither may raise an event.
 */
describe('detectParcelHandOff', () => {
  const ME = 'user-me';
  const OTHER = 'user-other';
  function parcel(over: Partial<BenchParcel> = {}): BenchParcel {
    return {
      workId: 'w-1',
      version: 4,
      orderReference: 'OL-1',
      buyerName: 'Jan',
      totalAmount: null,
      currency: null,
      carrierName: null,
      route: null,
      dispatchByAt: null,
      parcelIndex: 1,
      parcelTotal: 1,
      refusal: null,
      holdReason: null,
      sourceChange: null,
      closedAt: null,
      packedByUserId: null,
      assignedToUserId: ME,
      invoicePrintedAt: null,
      labelPrintedAt: null,
      completedAt: null,
      lines: [],
      packerNotes: [],
      buyerNote: null,
      buyerNoteAcknowledgedAt: null,
      buyerNoteAcknowledgedByUserId: null,
      hasBuyerNote: false,
      otherParcelBuyerNoteAcknowledgements: [],
      packingPolicy: { doneCheck: 'printed', afterDone: 'stay', shelf: 'hold', labelAtAcceptance: false },
      ...over,
    };
  }

  it('should raise reassigned when my open box is given to another packer', () => {
    expect(detectParcelHandOff(parcel(), parcel({ assignedToUserId: OTHER }), ME, false)).toBe('reassigned');
  });

  it('should raise done-elsewhere when another packer closes my open box', () => {
    const next = parcel({ closedAt: '2026-12-01T10:00:00Z', packedByUserId: OTHER });
    expect(detectParcelHandOff(parcel(), next, ME, false)).toBe('done-elsewhere');
  });

  it('should raise nothing when the previous read was of another parcel', () => {
    const before = parcel({ workId: 'w-mine' });
    const next = parcel({ workId: 'w-theirs', assignedToUserId: OTHER, closedAt: '2026-12-01T10:00:00Z', packedByUserId: OTHER });
    expect(detectParcelHandOff(before, next, ME, false)).toBeNull();
  });

  it('should raise nothing for a supervisor watching another packer close their own box', () => {
    const before = parcel({ assignedToUserId: OTHER });
    const next = parcel({ assignedToUserId: OTHER, closedAt: '2026-12-01T10:00:00Z', packedByUserId: OTHER });
    expect(detectParcelHandOff(before, next, ME, false)).toBeNull();
  });

  it('should raise nothing on the first read of a parcel', () => {
    expect(detectParcelHandOff(undefined, parcel({ assignedToUserId: OTHER }), ME, false)).toBeNull();
  });

  it('should treat an unassigned box I scanned into here as mine', () => {
    const before = parcel({ assignedToUserId: null });
    const next = parcel({ assignedToUserId: null, closedAt: '2026-12-01T10:00:00Z', packedByUserId: OTHER });
    expect(detectParcelHandOff(before, next, ME, true)).toBe('done-elsewhere');
    expect(detectParcelHandOff(before, next, ME, false)).toBeNull();
  });

  it('should raise nothing for a box that was already closed', () => {
    const before = parcel({ closedAt: '2026-12-01T09:00:00Z', packedByUserId: ME });
    expect(detectParcelHandOff(before, parcel({ ...before, assignedToUserId: OTHER }), ME, false)).toBeNull();
  });
});
