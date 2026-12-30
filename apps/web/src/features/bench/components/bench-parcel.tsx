/**
 * The open box (#2418, `W3b-5`, Surfaces D and E)
 *
 * Everything that happens to one parcel: it opens, units go into it, and it
 * shuts itself.
 *
 * ## There is NO commit control on an OPEN box, and its absence is the design (D18/E5)
 *
 * No "Done", no "Close parcel", no "Confirm", no "Finish" — not disabled, not
 * hidden behind a condition, not as a fallback. The API has no close route to
 * call, because the close happens inside the last verification's own
 * transaction; a button here would have nothing to press. The footer states the
 * promise to the packer in the mockup's own words, and
 * `bench-parcel.test.tsx` fails the build on any button whose accessible name
 * reads like a commit ON THE OPEN SURFACE — the browser-side twin of the
 * backend's `no-parcel-commit-control.spec.ts`.
 *
 * `BenchCompletionPanel`, rendered only once the box is CLOSED, is not an
 * exception to this rule — it is a different question. Closing (the last
 * scan) says the ITEMS are right; that panel's "Mark as done here" says the
 * PACKER is finished with the box — never that a carrier accepted it, which
 * is why the copy says "off the bench" rather than "sent" or "labelled" (see
 * that panel's own docblock for the live defect that wording caused on an
 * unlabelled parcel). It was previously invisible and has a real API route
 * behind it. D18 is about the box's contents having nothing to press; it
 * says nothing about what happens after the box is already shut, so the
 * guard test's exhaustive list is scoped to the open surface and never sees
 * this control.
 *
 * ## The wrong item never leaves the browser (E2)
 *
 * A scan is matched against this box's own codes by `matchScanToParcelLine`, and
 * an unmatched one is refused here: no request, nothing recorded, and the
 * refusal names what the box was waiting for as well as what was scanned. The
 * server is asked only about scans that belong in this box.
 *
 * ## The interrupt fires on ONE condition (D4/D21)
 *
 * `hasBecomeUnpackable` reads `refusal` and nothing else — the same field the
 * work list colours its rows from. A buyer's address, a price, a document: none
 * of them can move it. That is deliberate; an interruption that goes off for a
 * change the packer cannot act on trains people to dismiss interruptions, and
 * then the one that matters is dismissed too.
 *
 * ## Nothing is claimed before the server accepts it (#2421, story H2)
 *
 * There is no optimistic write here and there must never be one: the count and
 * the badges come from the server's own answer, and a gesture in the air is
 * shown as *in flight* beside them. Under D18 the box closes on the SYSTEM's
 * count with no confirmation step, so a packer reading an optimistic screen
 * would never reach a moment where their belief and the system's were compared.
 *
 * Three mechanics make "the operator is never left unable to tell whether their
 * last scan counted" true rather than aspirational:
 *
 * 1. **A per-line in-flight counter**, incremented before the request and
 *    decremented on any settle. `verify.isPending` is deliberately NOT used —
 *    one `useMutation` observer reports only the latest gesture, so it goes
 *    false while earlier ones are still out.
 * 2. **A gesture SEQUENCE**, so a late answer from an older scan cannot clear
 *    the refusal a newer scan just raised. Without it a wrong-item warning
 *    disappears on its own and the packer carries on.
 * 3. **One `aria-live` region** carrying acceptance and in-flight. Refusals are
 *    deliberately absent from it: `Alert tone="error"` is already `role="alert"`,
 *    so announcing them here too would say each refusal twice.
 *
 * ## Offline refuses out loud, and is not a queue (#2421, story H1)
 *
 * The scanner stays ATTACHED while the bench cannot reach OpenLinker, and the
 * unreachable check is the first thing `onScan` does. Detaching the listener
 * would swallow the scan instead of refusing it, which is the failure C3 exists
 * to prevent one state over. Nothing is stored and nothing is replayed — see
 * `use-bench-reachability.ts` for why a queue is the wrong size of answer.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { bundleBlockingClose } from '../lib/bench-bundle-groups';

import { Alert } from '@openlinker/ui';
import { ApiError } from '../../../shared/api/api-error';
import type { BenchParcel, BenchParcelLine } from '../api/bench-parcel.types';
import { usePermission } from '../../../shared/auth/use-permission';
import { useBenchInteractive } from '../hooks/use-bench-interactive';
import { useBenchWelcomeNonce } from '../hooks/bench-welcome-context';
import { toNoticeRows } from '../lib/bench-notice-rows';
import { ShippingNoticeList } from '../../orders';
import { useBenchSalesSpace } from '../hooks/bench-sales-space-context';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { normaliseOrderCode } from '../lib/bench-open-by-scan';
import type { BenchScanClassification } from '../api/bench-work.types';
import { BenchBoxSkeleton } from './bench-parcel-skeleton';
import { useBenchParcelQuery } from '../hooks/use-bench-parcel-query';
import {
  useBenchOpenBoxPublisher,
  useBenchParcelClosedPublisher,
  useBenchStageAnswer,
} from '../hooks/bench-open-box-context';
import { useBenchLayout, useBenchStationLayout } from '../hooks/use-bench-layout';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { useBenchBoxSlot } from '../hooks/bench-box-slot-context';
import { useBenchSwapPhase } from '../hooks/bench-swap-context';
import { useBenchPresenceQuery } from '../hooks/use-bench-presence';
import { isUnreachableFailure, useBenchReachability } from '../hooks/use-bench-reachability';
import { useBenchReachabilityContext } from '../hooks/bench-reachability-context';
import { useBenchReopenMutation } from '../hooks/use-bench-reopen-mutation';
import { useBenchUndoMutation } from '../hooks/use-bench-undo-mutation';
import { useBenchVerifyMutation } from '../hooks/use-bench-verify-mutation';
import { useScannerInput } from '../hooks/use-scanner-input';
import {
  benchLineState,
  describeParcelRefusal,
  describeReopenRefusal,
  describeVerificationRefusal,
  detectParcelHandOff,
  hasBecomeUnpackable,
  isParcelClosed,
  parcelTotals,
} from '../lib/bench-parcel-presentation';
import { distinguishingAttributeKeys } from '../../../shared/lib/variant-attributes';
import { interpolate, useMessages } from '../../../shared/i18n';
import {
  playScanSound,
  type ScanSoundKind,
} from '../lib/bench-scan-sound';
import { matchScanToParcelLine, outstandingScanCodes } from '../lib/parcel-scan-match';
import { beginGesture, settleGesture } from '../lib/scanner-gesture-log';
import { BenchIcon } from './bench-icons';
import { BenchDocumentsPanel } from './bench-documents';
import { BenchBuyerNote } from './bench-buyer-note';
import { BenchOfficeNotes } from './bench-office-notes';
import { BenchSourceChange } from './bench-source-change';
import { BenchAnswerRow } from './bench-answer-row';
import { BenchBoxSide } from './bench-box-side';
import { BenchClosed } from './bench-closed';
import { BenchOrderHeader, type BenchOrderState } from './bench-order-header';
import { BenchScanLine } from './bench-scan-line';
import type { BenchShelfRule } from '../lib/bench-shelf-rule';
import { useDelayedSkeleton } from '../hooks/use-delayed-skeleton';
import { BenchBlocker } from './bench-blocker';
import { useBenchActivityQuery } from '../hooks/use-bench-activity-query';
import { BenchEventCard, type BenchEventKind } from './bench-event-card';
import { useSession } from '../../../shared/auth/use-session';
import { isOfficeRole, toCardRole } from '../../../shared/types/card-role.types';
import { BenchLoadState } from './bench-load-state';
import { BenchNotFound } from './bench-not-found';
import { BenchStageBanners } from './bench-stage-banners';
import { BenchPackingSteps } from './bench-packing-steps';
import { useBenchNotFoundMutation } from '../hooks/use-bench-not-found-mutation';
import { useBenchClaimNextMutation } from '../hooks/use-bench-claim-mutation';
import { useApiClient } from '../../../app/api/api-client-provider';
import { BenchStage } from './bench-stage';
import { useBenchTickStepMutation } from '../hooks/use-bench-tick-step-mutation';
import { makeAnswer, type BenchAnswer } from '../lib/bench-answer';
import { useBenchSourceChangeTakenOutMutation } from '../hooks/use-bench-source-change-taken-out-mutation';
import { BenchScanDock } from './bench-scan-dock';

export interface BenchParcelProps {
  readonly workId: string;
  /** Leaving this box. The bench's only exit from the parcel, per story C2. */
  readonly onClose: () => void;
  /** Opens another parcel (after "done" under the `nextMine` / `nextFree` rule, #4394). */
  readonly onOpenParcel?: (workId: string) => void;
}

/**
 * What the surface is currently telling the packer about their last gesture.
 *
 * `seq` is the gesture's sequence number and is what stops a late answer from
 * an OLDER scan clearing a newer scan's refusal — the packer would otherwise
 * watch a wrong-item warning disappear by itself and carry on packing.
 */
type ScanNotice = { readonly seq: number } & (
  | { readonly kind: 'wrong-item'; readonly scanned: string; readonly expected: readonly string[] }
  | { readonly kind: 'refused'; readonly message: string; readonly overPacked: boolean }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'failed'; readonly lineName: string }
);

export function BenchParcelView({
  workId,
  onClose,
  onOpenParcel,
}: BenchParcelProps): ReactElement {
  const copy = useMessages('bench').parcel;
  const query = useBenchParcelQuery(workId);
  const verify = useBenchVerifyMutation();
  const reopen = useBenchReopenMutation();
  const undo = useBenchUndoMutation();
  const tickStep = useBenchTickStepMutation();
  const activityQuery = useBenchActivityQuery(workId);
  const notFound = useBenchNotFoundMutation();
  const claimNext = useBenchClaimNextMutation();
  const apiClient = useApiClient();
  // The line the stage is showing (#4352), read by the `1`-`9` keys.
  const heroRef = useRef<BenchParcelLine | undefined>(undefined);
  // Prefer the SHARED instance (#3407): `BenchSurface` holds the one the
  // topbar indicator reads, so this pane's reports and that readout cannot
  // disagree. Outside a provider - a test mounting this pane alone - the own
  // instance below is used instead, which is exactly the pre-context
  // behaviour; a no-op fallback was tried first and silently cost the pane its
  // ability to report at all.
  //
  // Both are evaluated because a hook cannot be called conditionally. The
  // unused one costs a `useState` and two window listeners, which is the price
  // of the pane working identically in and out of a provider.
  const ownReachability = useBenchReachability();
  const sharedReachability = useBenchReachabilityContext();
  const reachability = sharedReachability ?? ownReachability;
  // A3. Off while the idle lock covers the bench — see the hook's docblock for
  // why a locked terminal must not keep announcing the packer who walked away.
  // #3734. A session without `bench:write` (a viewer) is looking, not packing:
  // no scan surface, no completion, no reopen - and above all no presence ping,
  // which would advertise the viewer to a packer as someone standing at the box.
  //
  // The bench deliberately HIDES its write surfaces from a viewer rather than
  // rendering them locked (`useWriteAccess` + `ReadOnlyLock`, which is what the
  // frontend rules assign to write affordances): a disabled scan dock at a
  // packing station is noise, and the demo-mode "show it, locked" policy exists
  // to advertise capabilities, not to dress a preview as a working station. Do
  // not "fix" it in either direction without revisiting that.
  const canWrite = usePermission('bench:write');
  // #3961 - "Done, I took it out" on a box the shop lowered.
  const takeOut = useBenchSourceChangeTakenOutMutation();
  const [takeOutFailed, setTakeOutFailed] = useState(false);
  const sourceChangeCopy = useMessages('bench').sourceChange;
  const presence = useBenchPresenceQuery(workId, { enabled: useBenchInteractive() && canWrite });
  // A3. False while the idle lock covers the bench.
  const interactive = useBenchInteractive();

  const [, setNotice] = useState<ScanNotice | null>(null);
  // Both belong to ONE parcel: the pane is not remounted when another row opens, so each is
  // stored with the parcel it was raised for and reads as nothing on any other.
  const [interruptedFor, setInterruptedFor] = useState<{ workId: string; refusal: string } | null>(null);
  const interrupted = interruptedFor?.workId === workId ? interruptedFor.refusal : null;
  // Reassigned or finished elsewhere while this packer had the box open (#4354).
  const [eventFor, setEventFor] = useState<{ workId: string; kind: BenchEventKind } | null>(null);
  const event = eventFor?.workId === workId ? eventFor.kind : null;
  // The parcel this person scanned into here: an unassigned box they were packing is theirs too.
  const packingHere = useRef<string | null>(null);
  const { session } = useSession();
  const myUserId = session.user?.id ?? null;
  // The shipping notice is office information; a packer and a viewer never see it.
  const office = isOfficeRole(toCardRole(session.user?.role));
  const [reopenNotice, setReopenNotice] = useState<string | null>(null);
  const [, setUndoNotice] = useState<string | null>(null);
  const [pickedLineId] = useState<string | null>(null);
  const layout = useBenchLayout();
  const stationLayout = useBenchStationLayout();
  const boxSlot = useBenchBoxSlot();
  const inlineBoxRef = useRef<HTMLDivElement | null>(null);
  const { salesSpaceId } = useBenchSalesSpace();
  const workList = useBenchWorkQuery();
  const seed = workList.data?.works.find((row) => row.workId === workId);
  const stageCopy = useMessages('bench').stage;
  // The scan answer, the scanner's last read and the last three codes (#4348, #4349).
  const [answer, setAnswer] = useState<BenchAnswer | null>(null);
  const [stageAnswer] = useBenchStageAnswer();
  const [scannerSeen, setScannerSeen] = useState<string | null>(null);
  const [tape, setTape] = useState<readonly string[]>([]);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  // The sign-in that ends an idle lock answers in the stage, as the mockup does (#4360).
  const welcomeNonce = useBenchWelcomeNonce();
  const identityCopy = useMessages('bench').identity;
  useEffect(() => {
    if (welcomeNonce > 0) {
      setAnswer(makeAnswer('info', 'Check', identityCopy.welcomeBack, identityCopy.welcomeBackSub));
    }
  }, [welcomeNonce, identityCopy]);
  const bundleCopy = useMessages('bundles');

  /**
   * H2's in-flight ledger: line id → gestures sent and unanswered.
   *
   * Deliberately NOT `verify.isPending`, which reports the latest gesture only
   * and goes false while earlier ones are still out — the exact window in which
   * a packer needs to be told something is happening.
   */
  const [inFlight, setInFlight] = useState<Readonly<Record<string, number>>>({});
  const [announcement, setAnnouncement] = useState('');
  // The last scan this client saw accepted; the offline banner says it when the activity feed has nothing newer.
  const [lastWrite, setLastWrite] = useState<{ name: string; at: Date } | null>(null);

  // Monotonic per gesture. A ref, not state: it is read and written inside the
  // scan handler and must never trigger a render of its own.
  const sequence = useRef(0);

  /**
   * The newest gesture the live region has spoken for (#2905 review).
   *
   * The cache write is guarded on `version` and the refusal on `seq`, but the
   * ACCEPTANCE announcement was not — so with two gestures out and the older
   * answer landing last, the visible line correctly read *2 of 2* while the
   * live region then said *"recorded, 1 of 2"*. Nothing sighted is affected,
   * which is exactly why it matters: this is the only channel a non-sighted
   * packer has, and under D18 the box has already shut, so no later correction
   * arrives to overwrite it.
   *
   * The IN-FLIGHT announcement needs no guard — it is written before the
   * request, so it is newest by construction; it advances this mark instead.
   */
  const announcedSeq = useRef(0);
  // The answer row's own H2 guard (refusals do not move `announcedSeq`): an older gesture's
  // answer never replaces a newer refusal, and an older success never replaces anything newer.
  // An older REFUSAL still shows over a newer success, so an overtaken refusal is not lost.
  const answerSeq = useRef({ seq: 0, refusal: false });
  const answerFor = (seq: number, refusal: boolean, next: BenchAnswer | null): void => {
    const shown = answerSeq.current;
    if (seq < shown.seq && (shown.refusal || !refusal)) return;
    answerSeq.current = { seq: Math.max(seq, shown.seq), refusal };
    setAnswer(next);
  };

  const parcel = query.data;
  // A skeleton only for a slow open (#4361): after 150 ms, then at least 300 ms.
  const loadingNow = parcel === undefined && query.isPending;
  const swapPhase = useBenchSwapPhase();
  const skeletonOn = useDelayedSkeleton(loadingNow, swapPhase === 'skel' ? 0 : undefined);
  const closed = parcel !== undefined && isParcelClosed(parcel);
  const refused = parcel !== undefined && parcel.refusal !== null;

  // #4343: tell the layout's leave confirm which box is open. Withdrawn when the
  // box closes or is refused (held / cancelled) and on unmount; leaving then
  // needs no question.
  const publishOpenBox = useBenchOpenBoxPublisher();
  const openBuyerName = parcel?.buyerName ?? null;
  const openReference = parcel !== undefined && !closed && !refused ? parcel.orderReference : null;
  const openVerified =
    parcel?.lines.reduce((sum, line) => sum + line.verifiedQuantity, 0) ?? 0;
  const openTotal = parcel?.lines.reduce((sum, line) => sum + line.requiredQuantity, 0) ?? 0;
  const publishClosed = useBenchParcelClosedPublisher();
  useEffect(() => {
    publishClosed(closed);
    return () => {
      publishClosed(false);
    };
  }, [publishClosed, closed]);
  useEffect(() => {
    publishOpenBox(
      openReference === null
        ? null
        : { reference: openReference, buyerName: openBuyerName, verified: openVerified, total: openTotal }
    );
    return () => {
      publishOpenBox(null);
    };
  }, [publishOpenBox, openReference, openBuyerName, openVerified, openTotal]);

  // D4/D21. Compared against the PREVIOUS read rather than against a flag, so a
  // box that was already refused when it opened shows D2's screen and never an
  // alarm about a fact the packer is looking at.
  const previous = useRef<BenchParcel | undefined>(undefined);
  useEffect(() => {
    if (parcel === undefined) return;
    // Only an earlier read of THIS parcel: the one before a switch is another parcel's, and
    // comparing across it raised alarms about a box this person had only just opened.
    const before = previous.current?.workId === parcel.workId ? previous.current : undefined;
    if (hasBecomeUnpackable(before, parcel) && parcel.refusal !== null) {
      setInterruptedFor({ workId: parcel.workId, refusal: parcel.refusal });
    }
    const handOff = detectParcelHandOff(before, parcel, myUserId, packingHere.current === parcel.workId);
    if (handOff !== null) setEventFor({ workId: parcel.workId, kind: handOff });
    previous.current = parcel;
  }, [parcel, myUserId]);

  // The station dims its queue and box behind a blocking card. That state belongs to this
  // parcel, but the columns are the page's, so it is mirrored onto the station element rather
  // than lifted into a context the page would have to carry for this one class.
  const goneNow = parcel === undefined && query.error instanceof ApiError && query.error.isNotFound();
  const blockedNow =
    goneNow ||
    (parcel !== undefined &&
    (interrupted !== null ||
      event !== null ||
      (parcel.refusal !== null && parcel.sourceChange === null) ||
      (parcel.sourceChange?.takeOut.length ?? 0) > 0));
  useEffect(() => {
    if (!blockedNow) return undefined;
    const station = document.querySelector('.bench-station');
    station?.classList.add('is-blocked');
    return () => {
      station?.classList.remove('is-blocked');
    };
  }, [blockedNow]);

  // The parcel is read through a ref inside the scan handler for the reason the
  // scanner hook holds its callback in one: the listener is attached once, and a
  // handler closing over a stale render would match a scan against last poll's
  // counts.
  const parcelRef = useRef<BenchParcel | undefined>(undefined);
  parcelRef.current = parcel;

  // Same reason, and load-bearing for H1: the scan handler must refuse against
  // the CURRENT reachability, not the one that held when the listener attached.
  const reachabilityRef = useRef(false);
  reachabilityRef.current = reachability.unreachable;

  /**
   * Lets the `U` hotkey reach the undo, which is defined below the early
   * returns and so is out of scope where the listener is registered. A no-op
   * until then, which is correct: there is nothing to undo on a box that has
   * not loaded.
   */
  const undoRef = useRef<() => void>(() => undefined);

  /**
   * The poll is the reachability probe that needs no packer.
   *
   * `useBenchParcelQuery` re-reads on an interval, so the bench learns it is
   * back without anyone scanning into a refusal to find out — which is what
   * keeps the unreachable state from latching on a bench whose own link never
   * went down. Every answer counts, an error one included: a 500 is the server
   * talking.
   */
  // Depends on the two stable reporters and NOT on the `reachability` object: that object changes
  // identity whenever the answer does, so listing it re-ran this effect straight after a failed write
  // set "unreachable", saw the parcel poll's earlier success, and cleared the banner it had just raised.
  const { reportReached, reportUnreachable } = reachability;
  useEffect(() => {
    if (query.isFetching) return;
    if (query.isSuccess) {
      reportReached();
      return;
    }
    if (query.isError) {
      if (isUnreachableFailure(query.error)) reportUnreachable();
      else reportReached();
    }
  }, [query.isFetching, query.isSuccess, query.isError, query.error, reportReached, reportUnreachable]);

  /** The one place a refusal is both shown and sounded, so the two cannot drift. */
  const raise = (next: ScanNotice, sound: ScanSoundKind, spoken?: BenchAnswer): void => {
    // Only a NEWER gesture may replace what is on screen. An older answer
    // arriving late leaves the packer's most recent refusal standing.
    setNotice((current) => (current !== null && current.seq > next.seq ? current : next));
    if (spoken !== undefined) answerFor(next.seq, true, spoken);
    playScanSound(sound);
  };

  const lineName = (line: BenchParcelLine): string => line.name ?? copy.lines.unnamed;
  const adjustInFlight = (workLineId: string, by: number): void => {
    setInFlight((current) => {
      const next = Math.max(0, (current[workLineId] ?? 0) + by);
      const copy = { ...current };
      if (next === 0) delete copy[workLineId];
      else copy[workLineId] = next;
      return copy;
    });
  };

  /**
   * Send one gesture, and account for it however late its answer arrives.
   *
   * `mutateAsync`, deliberately, and NOT `mutate(vars, { onSuccess, onError })`.
   * One `useMutation` observer serves every gesture, and a second `mutate` call
   * ORPHANS the first: TanStack Query still runs the mutation and still fires
   * the hook's CONFIG-level callbacks for it (which is what keeps
   * `settleGesture` and the guarded cache write honest for every gesture — see
   * `use-bench-verify-mutation.ts`), but it **drops the per-call callbacks of
   * every mutation but the latest**. Measured, not assumed.
   *
   * Putting the per-gesture bookkeeping in those per-call callbacks would
   * therefore leave an overtaken gesture's in-flight marker standing for ever
   * and its refusal never shown — a packer permanently unable to tell whether
   * their scan counted, which is the exact state H2 forbids. The promise
   * `mutateAsync` returns settles for THIS call whatever else the observer does.
   */
  const submit = (line: BenchParcelLine, gestureId: string, seq: number): void => {
    // Open packing steps refuse the scan before any request (#4352); the server
    // refuses too, with `steps-pending`. The gesture is settled so the packer's
    // next scan, after ticking, mints its own id.
    const openSteps = (line.packingSteps ?? []).filter((step) => step.tickedAt === null);
    if (openSteps.length > 0) {
      settleGesture(gestureId);
      raise(
        { seq, kind: 'refused', message: stageCopy.steps.firstTitle, overPacked: false },
        'failed',
        makeAnswer(
          'warn',
          'Note',
          stageCopy.steps.firstTitle,
          interpolate(stageCopy.steps.firstSub, {
            name: lineName(line),
            steps: openSteps.map((step) => step.text).join(' · '),
          })
        )
      );
      return;
    }
    // Before the request, so the surface never has a silent window between the
    // packer's act and the screen acknowledging it.
    adjustInFlight(line.workLineId, 1);
    packingHere.current = workId;
    announcedSeq.current = seq;
    setAnnouncement(interpolate(copy.inFlight.sentAnnouncement, { name: lineName(line) }));

    verify
      .mutateAsync({ workId, workLineId: line.workLineId, gestureId })
      .then((result) => {
        adjustInFlight(line.workLineId, -1);
        // The server answered — whatever it answered, the bench is reachable.
        reachability.reportReached();

        const answered = result.parcel.lines.find(
          (candidate) => candidate.workLineId === line.workLineId
        );

        if (result.outcome === 'refused') {
          raise(
            {
              seq,
              kind: 'refused',
              message: describeVerificationRefusal(result.reason, answered),
              overPacked: result.reason === 'over-packed',
            },
            // C4's named pair. `over-packed` is the box being full, which is a
            // different act from the item being wrong, so it gets its own
            // sound rather than sharing the generic refusal one.
            result.reason === 'over-packed' ? 'over-scan' : 'failed',
            result.reason === 'over-packed'
              ? makeAnswer(
                  'err',
                  'Plus',
                  interpolate(stageCopy.answer.tooMany, { name: lineName(line) }),
                  interpolate(stageCopy.answer.tooManySub, { q: answered?.requiredQuantity ?? line.requiredQuantity })
                )
              : makeAnswer('err', 'X', describeVerificationRefusal(result.reason, answered))
          );
          return;
        }

        // Accepted: remember it on the client too, so "last saved" survives an activity feed that cannot be read.
        setLastWrite({ name: lineName(line), at: new Date() });
        // Accepted. Announced here and nowhere else — this is the only outcome
        // no `role="alert"` already speaks.
        //
        // Guarded on `seq`, exactly as the refusal below is: `answered` is THIS
        // gesture's own count, so an older answer landing last would announce a
        // lower count than the screen holds.
        if (seq >= announcedSeq.current) {
          announcedSeq.current = seq;
          setAnnouncement(
            interpolate(copy.inFlight.recordedAnnouncement, {
              name: lineName(line),
              verified: answered?.verifiedQuantity ?? 0,
              required: answered?.requiredQuantity ?? 0,
            })
          );
        }
        // Clears only what this gesture or an older one put up.
        setNotice((current) => (current !== null && current.seq > seq ? current : null));
        if (seq >= announcedSeq.current && answered !== undefined) {
          const left = result.parcel.lines.reduce(
            (sum, l) => sum + Math.max(0, l.requiredQuantity - l.verifiedQuantity),
            0
          );
          // A closing scan hands over to the closed box; nothing to say here.
          playScanSound(left === 0 ? 'closed' : 'ok');
          answerFor(
            seq,
            false,
            left === 0
              ? null
              : makeAnswer(
                  'ok',
                  'Check',
                  interpolate(stageCopy.answer.ok, {
                    name: lineName(line),
                    v: answered.verifiedQuantity,
                    q: answered.requiredQuantity,
                  }),
                  left === 1
                    ? stageCopy.answer.lastOne
                    : interpolate(stageCopy.answer.unitsLeft, { n: left })
                )
          );
        }
      })
      .catch((error: unknown) => {
        adjustInFlight(line.workLineId, -1);
        if (isUnreachableFailure(error)) reachability.reportUnreachable();
        // The gesture id is deliberately NOT settled on this path (see the
        // mutation's docblock), so scanning the same item again reuses it and
        // the server records one unit however many times it arrives.
        raise(
          { seq, kind: 'failed', lineName: lineName(line) },
          'failed',
          makeAnswer(
            'warn',
            'Clock',
            stageCopy.answer.unansTitle,
            interpolate(stageCopy.answer.unansSub, { name: lineName(line) })
          )
        );
      });
  };

  /**
   * One scanned value, from whichever way it arrived.
   *
   * Extracted from the scanner listener by the mockup-parity rebuild (#3401)
   * so the hero card's visible field can reach the IDENTICAL path: same
   * unreachability check, same matcher, same refusals, same `submit`. The one
   * difference is where the gesture id comes from — the hook mints its own
   * before it knows which line matched, while a typed value mints after,
   * exactly as the `C` hotkey below already does. Both produce the same shape,
   * so nothing downstream can tell the three paths apart (D20).
   */
  const processScannedValue = (value: string, gestureId: string | null): void => {
    const current = parcelRef.current;
    if (current === undefined) return;

    sequence.current += 1;
    const seq = sequence.current;

    // A command barcode runs the same action as its key. Only UNDO exists at this
    // bench so far; any other code is named rather than treated as a product.
    if (value.trim().toUpperCase().startsWith('OLCMD:')) {
      const command = value.trim().slice(6).toUpperCase();
      if (command === 'UNDO') {
        undoRef.current();
      } else {
        raise(
          { seq, kind: 'failed', lineName: value.trim() },
          'failed',
          makeAnswer(
            'warn',
            'Search',
            interpolate(stageCopy.answer.unknownCommand, { code: value.trim() }),
            stageCopy.answer.unknownCommandSub
          )
        );
      }
      return;
    }

    // H1, and FIRST. The listener stays attached while the bench is out of
    // touch precisely so this branch can run: detaching it would swallow the
    // scan, which is the failure C3 exists to prevent one state over. Nothing
    // is stored and nothing will be replayed — the packer is told to scan the
    // item again once the bench is back.
    if (reachabilityRef.current) {
      raise(
        { seq, kind: 'unreachable' },
        'unreachable',
        makeAnswer('err', 'X', copy.unreachable.refusedTitle, copy.unreachable.refusedBody)
      );
      return;
    }

    const match = matchScanToParcelLine(current, value);
    if (match.kind === 'matched') {
      submit(
        match.line,
        gestureId ?? beginGesture(match.line.workLineId, Date.now()).gestureId,
        seq
      );
      return;
    }

    // E2/E3 answered in the browser. Nothing is sent, and nothing is
    // recorded — including the gesture id, which stays pending because no
    // server ever saw it.
    if (match.kind === 'already-full') {
      raise(
        {
          seq,
          kind: 'refused',
          message: interpolate(copy.verify.overPacked, {
            required: match.line.requiredQuantity,
            kept: match.line.verifiedQuantity,
          }),
          overPacked: true,
        },
        'over-scan',
        makeAnswer(
          'err',
          'Plus',
          interpolate(stageCopy.answer.tooMany, { name: lineName(match.line) }),
          interpolate(stageCopy.answer.tooManySub, { q: match.line.requiredQuantity })
        )
      );
      return;
    }

    // An order number scanned over an open box is a parcel, not a wrong product: say which, change nothing.
    const scannedRef = normaliseOrderCode(value);
    const otherParcel = (workList.data?.works ?? []).find(
      (work) => normaliseOrderCode(work.orderReference) === scannedRef
    );
    if (otherParcel !== undefined) {
      const same = otherParcel.orderReference === current.orderReference;
      setAnswer(
        same
          ? makeAnswer('info', 'Info', stageCopy.answer.sameParcel)
          : makeAnswer(
              'info',
              'Info',
              interpolate(stageCopy.answer.otherParcel, { ref: otherParcel.orderReference }),
              interpolate(stageCopy.answer.otherParcelSub, { current: current.orderReference })
            )
      );
      playScanSound('failed');
      return;
    }

    const waiting = current.lines.find((candidate) => benchLineState(candidate) !== 'verified');
    // `named` is the catalogue's name for the scanned product when the API knows it, so the answer says what
    // is in the packer's hand instead of echoing a barcode.
    const raiseWrongItem = (named: string | null = null): void => {
      const shown = named ?? value;
      raise(
        {
          seq,
          kind: 'wrong-item',
          scanned: value,
          expected: outstandingScanCodes(current),
        },
        'wrong-item',
        makeAnswer(
          'err',
          'X',
          stageCopy.answer.wrongTitle,
          waiting === undefined
            ? interpolate(stageCopy.answer.wrongNone, { scanned: shown })
            : interpolate(stageCopy.answer.wrongSub, { name: lineName(waiting), scanned: shown })
        )
      );
    };
    // A code no line matched may still be a tracking number (ADR-088 D11): say
    // what it is instead of calling it a wrong item. Never opens or changes the
    // parcel; a failed lookup falls back to the wrong-item answer.
    void apiClient.bench
      .classifyScan(value.trim())
      .catch((): BenchScanClassification => ({ kind: 'unknown', productName: null }))
      .then(({ kind, productName }) => {
        if (kind === 'other-sales-space') {
          setAnswer(makeAnswer('warn', 'Lock', stageCopy.nobox.otherSpaceTitle, stageCopy.nobox.otherSpaceSub));
          playScanSound('failed');
          return;
        }
        if (kind !== 'waybill') {
          raiseWrongItem(kind === 'product' ? productName : null);
          return;
        }
        setAnswer(makeAnswer('info', 'Label', stageCopy.nobox.waybillTitle, stageCopy.nobox.waybillSub));
        playScanSound('failed');
      });
  };

  /** A code read by the scanner or typed in the field: tape, scanner clock, then the one matcher. */
  const readCode = (value: string, viaScanner: boolean, gestureId: string | null): void => {
    if (viaScanner) {
      const now = new Date();
      setScannerSeen(
        `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      );
    }
    setTape((current) => [value.trim(), ...current].slice(0, 3));
    processScannedValue(value, gestureId);
  };

  useScannerInput({
    // Off while the box is closed, refused or still loading: a scan made then
    // has nothing it could legitimately record, and accepting it would be the
    // surface pretending to work.
    //
    // And off while the bench is LOCKED (A3) — the cached parcel outlives the
    // session, so without this a scan at an unattended terminal is attributed
    // to whoever walked away. See `use-bench-interactive.ts`.
    enabled: interactive && canWrite && parcel !== undefined && !closed && !refused,
    onScan: (gesture) => {
      readCode(gesture.value, true, gesture.gestureId);
    },
  });

  /**
   * The single-key map (#4349): `C` confirms the first line still short, `U`
   * undoes, `/` and `Enter` go to the code field. A key inside a scanner burst
   * never runs (see `useBenchKeymap`); while unreachable, `C` raises the same
   * refusal a scan does, since a control that does nothing silently would be the
   * one way to lose a unit without saying why.
   */
  useBenchKeymap(
    {
      c: () => {
        if (reachabilityRef.current) {
          sequence.current += 1;
          raise(
            { seq: sequence.current, kind: 'unreachable' },
            'unreachable',
            makeAnswer('err', 'X', copy.unreachable.refusedTitle, copy.unreachable.refusedBody)
          );
          return;
        }
        const current = parcelRef.current;
        if (current === undefined) return;
        const next = current.lines.find((candidate) => benchLineState(candidate) !== 'verified');
        if (next === undefined) return;
        sequence.current += 1;
        const gesture = beginGesture(next.workLineId, Date.now());
        submit(next, gesture.gestureId, sequence.current);
      },
      u: () => {
        undoRef.current();
      },
      ...Object.fromEntries(
        Array.from({ length: 9 }, (_, position) => [
          String(position + 1),
          () => {
            const line = heroRef.current;
            const step = line?.packingSteps?.[position];
            if (line === undefined || step === undefined || step.tickedAt !== null) return;
            tickStep.mutate({ workId, workLineId: line.workLineId, index: step.index });
          },
        ])
      ),
      '/': () => {
        fieldRef.current?.focus();
      },
      Enter: () => {
        fieldRef.current?.focus();
      },
    },
    interactive && canWrite && parcel !== undefined && !closed && !refused
  );

  if (loadingNow || skeletonOn) {
    return (
      <>
        <BenchLoadState kind="loading" skeleton={skeletonOn} seed={seed} onBack={onClose} />
        {skeletonOn && seed !== undefined && layout === 'desktop' && boxSlot !== null
          ? createPortal(<BenchBoxSkeleton rows={Math.max(1, seed.lineCount)} />, boxSlot)
          : null}
      </>
    );
  }

  if (parcel === undefined) {
    // The queue row's share of the header survives a parcel that cannot be read; the amount does not.
    const seedHeader =
      seed === undefined ? null : (
        <BenchOrderHeader
          parcel={{
            orderId: seed.orderId,
            orderReference: seed.orderReference,
            channel: seed.channel ?? null,
            buyerName: seed.buyerName,
            isGiftOrder: seed.isGiftOrder ?? false,
            totalAmount: null,
            currency: null,
            dispatchByAt: seed.dispatchByAt,
          }}
          state={goneNow ? 'held' : 'open'}
          phone={layout === 'phone'}
          onBack={onClose}
        />
      );
    // A parcel that is no longer at this bench answers 404; that is an event
    // with its own words, not a failure to retry (#4354).
    return (
      <section className={`bench-parcel bench-parcel--${layout}`} data-testid="bench-parcel">
        {seedHeader}
        {goneNow ? (
          <BenchEventCard kind="gone" onBack={onClose} />
        ) : (
          <BenchLoadState
            kind="error"
            onRetry={() => {
              void query.refetch();
            }}
          />
        )}
      </section>
    );
  }

  const totals = parcelTotals(parcel);
  // H1. Never dismissible: the packer must not clear it and go on scanning into a bench that
  // cannot record. Inside the hero card when there is one, else on its own above the box.
  const bannersNode = (
    <BenchStageBanners
            connectivity={reachability.connectivity}
            activity={activityQuery.data ?? []}
            lastWrite={lastWrite}
            others={(presence.data?.others ?? []).map((viewer) => viewer.displayName)}
          />
  );
  const refusalCopy = parcel.refusal === null ? null : describeParcelRefusal(parcel.refusal);
  // One stop for both ways of learning the box cannot be packed: it turned unpackable while open
  // (the interrupt) or was already refused when it opened. A shop-change hold has its own take-out card.
  const blocker = event !== null ? 'event' : (interrupted ?? (parcel.sourceChange === null ? parcel.refusal : null));
  // As in the mockup, a blocking card IS the station body: nothing of the parcel underneath
  // (notes, banners, the closed station) is drawn beside it, only the order line above.
  const bodyBlocked = blocker !== null || (parcel.sourceChange?.takeOut.length ?? 0) > 0;
  // DERIVED, never stored — see `BenchParcelHero`'s docblock. `undefined`
  // once every line is satisfied, which is also when there is nothing to put
  // in front of the packer.
  /**
   * #3405. Voids the single most recent scan, whichever line it landed on —
   * there is no per-line target to name, so this is one control rather than a
   * button repeated on every row. Lives on the hero card (#3401), beside the
   * scan it undoes, and is offered only on an OPEN box (a closed one is
   * `reopenParcel`'s job).
   */
  const undoLastScan = (): void => {
    setUndoNotice(null);
    undo.mutate(workId, {
      onSuccess: (result) => {
        if (result.outcome === 'refused') {
          const refusal =
            result.reason === 'parcel-closed' ? copy.undo.parcelClosed : copy.undo.nothingToUndo;
          setUndoNotice(refusal);
          setAnswer(makeAnswer('info', 'Info', refusal));
          return;
        }
        const lineName =
          result.parcel.lines.find((l) => l.workLineId === result.workLineId)?.name ?? null;
        setUndoNotice(lineName === null
            ? copy.undo.voidedNotice.unnamed
            : interpolate(copy.undo.voidedNotice.named, { name: lineName }));
        const undone = result.parcel.lines.find((l) => l.workLineId === result.workLineId);
        if (undone !== undefined) {
          setAnswer(
            makeAnswer(
              'info',
              'Undo',
              interpolate(stageCopy.answer.undone, {
                name: undone.name ?? copy.lines.unnamed,
                v: undone.verifiedQuantity,
                q: undone.requiredQuantity,
              }),
              stageCopy.answer.undoneSub
            )
          );
        }
      },
    });
  };
  undoRef.current = undoLastScan;

  /** E6: the one correction path a closed box has. */
  const runReopen = (): void => {
    setReopenNotice(null);
    reopen.mutate(
      { workId, expectedVersion: parcel.version },
      {
        onSuccess: (result) => {
          setReopenNotice(
            result.outcome === 'refused'
              ? describeReopenRefusal(result.reason)
              : copy.closed.reopenedNotice
          );
        },
        onError: () => {
          setReopenNotice(copy.closed.reopenFailed);
        },
      }
    );
  };

  const nextLine = parcel.lines.find((line) => benchLineState(line) !== 'verified');
  const picked =
    pickedLineId === null
      ? undefined
      : parcel.lines.find((line) => line.workLineId === pickedLineId);
  // A picked line that is now satisfied hands back to the derived one.
  const heroLine =
    picked !== undefined && benchLineState(picked) !== 'verified' ? picked : nextLine;
  heroRef.current = heroLine;
  const stageShown =
    heroLine !== undefined && canWrite && blocker === null && (parcel.sourceChange?.takeOut.length ?? 0) === 0;
  // The company's packing rules for this parcel (#4394). Absent policy reads the safe defaults.
  const shelfRule: BenchShelfRule = parcel.packingPolicy?.shelf === 'report' ? 'report' : 'hold';
  /**
   * What happens after "mark as done" (#4394): `stay` leaves the packer on the finished box,
   * `nextMine` opens the packer's next assigned parcel, `nextFree` claims the next free one. If
   * there is nothing to open the packer simply stays (the toast already said it is done).
   */
  const afterDone = (): void => {
    const rule = parcel.packingPolicy?.afterDone ?? 'stay';
    if (rule === 'nextFree') {
      claimNext.mutate(undefined, {
        onSuccess: (result) => {
          if (result.outcome === 'claimed' && result.parcel !== null) onOpenParcel?.(result.parcel.workId);
        },
      });
    } else if (rule === 'nextMine') {
      void apiClient.bench
        .listWork(salesSpaceId)
        .then((list) => {
          const mine = list.works.find(
            (work) =>
              work.workId !== workId &&
              work.assignmentState === 'mine' &&
              work.state === 'packable' &&
              work.completedAt === null
          );
          if (mine !== undefined) onOpenParcel?.(mine.workId);
        })
        .catch(() => undefined);
    }
  };
  const blockingBundle = bundleBlockingClose(parcel.lines);
  /**
   * Computed once for the whole box, never per row: which attribute actually
   * tells these items apart is a fact about the box's contents. See
   * `shared/lib/variant-attributes.ts` for why the full set is the wrong thing to
   * print — the demo catalogue sends three attributes identical on every line.
   */
  const distinguishingAttributes = distinguishingAttributeKeys(parcel.lines);
  const isDesktop = layout === 'desktop';
  // With the page's right column available the box (lines, documents, history)
  // renders there; otherwise (compact layouts, a pane mounted alone) it stays
  // inline below the stage.
  const boxInColumn = isDesktop && boxSlot !== null;
  const orderState: BenchOrderState =
    parcel.refusal !== null || event !== null ? 'held' : parcel.completedAt !== null ? 'done' : closed ? 'closed' : 'open';
  const totalInFlight = Object.values(inFlight).reduce((sum, n) => sum + n, 0);

  return (
    <section
      className={`bench-parcel bench-parcel--${layout}`}
      data-testid="bench-parcel"
      data-work-id={parcel.workId}
    >
      {canWrite ? null : (
        <Alert tone="info" title={copy.preview.title} data-testid="bench-preview">
          {copy.preview.body}
        </Alert>
      )}
      <BenchOrderHeader
        parcel={parcel}
        state={orderState}
        phone={layout === 'phone'}
        onBack={onClose}
      />

      {/* #3406 — advisory, and deliberately `info` rather than `warning`: two
          packers on one box is a normal, supported situation, and a tone that
          reads as a problem would make them stop, which is the wrong move.
          Absent while the read has not answered or failed — see the hook. */}

      {stageShown || bodyBlocked ? null : bannersNode}

      {/* The notes are for packing: the mockup drops them once the box is shut or stopped. */}
      {bodyBlocked || closed ? null : (
        <div className="bench-notes">
          <BenchBuyerNote
            parcel={parcel}
            canAcknowledge={canWrite}
            hasBuyerNote={parcel.hasBuyerNote}
          />
          <BenchOfficeNotes notes={parcel.packerNotes} />
        </div>
      )}

      {/* #3539 (D12, mockup M2) - the buyer's own message, above the hero card.
          Read only; "I have read the note" records the reading for THIS parcel
          and never gates a scan or closes the box. */}

      {/* The mockup's hero card (#3401): the ONE line this box is waiting for
          next, with the visible scan field. Derived, never stored — see
          `BenchParcelHero`'s own docblock. Absent once every line is in,
          because there is no next item to put in front of the packer. */}
      {heroLine === undefined ||
      !canWrite ||
      blocker !== null ||
      (parcel.sourceChange?.takeOut.length ?? 0) > 0 ? null : (
        <BenchStage
          banners={bannersNode}
          line={heroLine}
          lines={parcel.lines}
          distinguishingAttributes={distinguishingAttributes}
          layout={stationLayout}
          pending={inFlight[heroLine.workLineId] ?? 0}
          offline={reachability.unreachable}
          blocked={interrupted !== null || refused}
          onConfirm={
            closed || refused
              ? undefined
              : () => {
                  sequence.current += 1;
                  const gesture = beginGesture(heroLine.workLineId, Date.now());
                  submit(heroLine, gesture.gestureId, sequence.current);
                }
          }
          steps={
            <BenchPackingSteps
              steps={heroLine.packingSteps ?? []}
              disabled={reachability.unreachable || refused}
              onTick={(index) => {
                tickStep.mutate({ workId, workLineId: heroLine.workLineId, index });
              }}
            />
          }
          info={
            <>
          <BenchNotFound
            rule={shelfRule}
            orderReference={parcel.orderReference}
            buyerName={parcel.buyerName}
            productName={lineName(heroLine)}
            verified={totals.verified}
            total={totals.required}
            disabled={reachability.unreachable || refused || notFound.isPending}
            busy={notFound.isPending}
            onConfirm={() => {
              notFound.mutate(
                {
                  rule: shelfRule,
                  workId,
                  workLineId: heroLine.workLineId,
                  version: parcel.version,
                },
                {
                  onSuccess: () => {
                    if (shelfRule === 'hold') {
                      playScanSound('failed');
                      return;
                    }
                    setAnswer(
                      makeAnswer(
                        'warn',
                        'Alert',
                        stageCopy.notFound.answerReportedTitle,
                        stageCopy.notFound.answerReportedSub
                      )
                    );
                  },
                  onError: () => {
                    playScanSound('failed');
                    setAnswer(
                      makeAnswer('warn', 'Clock', stageCopy.notFound.failed)
                    );
                  },
                }
              );
            }}
          />
            </>
          }
        >
          <BenchAnswerRow answer={stageAnswer !== null && (answer === null || stageAnswer.key > answer.key) ? stageAnswer : answer} pending={totalInFlight} />
          <BenchScanLine
            inputRef={fieldRef}
            onSubmit={(value, typed) => {
              readCode(value, !typed, null);
            }}
            offline={reachability.unreachable}
            paused={closed || refused}
            scannerSeen={scannerSeen}
            tape={tape}
            compact={layout === 'phone'}
            showActions={!closed && !refused && layout !== 'phone'}
            canConfirm
            onConfirm={() => {
              sequence.current += 1;
              const gesture = beginGesture(heroLine.workLineId, Date.now());
              submit(heroLine, gesture.gestureId, sequence.current);
            }}
            canUndo={totals.verified > 0}
            undoing={undo.isPending}
            onUndo={closed ? undefined : undoLastScan}
          />
        </BenchStage>
      )}

      {/* H2's running answer to "did that count?". POLITE, and carrying only
          acceptance and in-flight — every refusal below is already inside a
          `role="alert"`, and repeating it here would say each one twice. */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="bench-parcel-announcer">
        {announcement}
      </p>

      {/* H1. Above the lines and never dismissible: the packer must not be able
          to clear it and go on scanning into a bench that cannot record. */}
      {/* D4/D21 — the interrupt. Blocking, because the point is that the packer
          stops scanning rather than reads a note beside a box they are filling. */}
      {blocker === 'event' && event !== null ? (
        <BenchEventCard
          kind={event}
          onBack={() => {
            setEventFor(null);
            onClose();
          }}
        />
      ) : blocker === null ? null : (
        <BenchBlocker
          kind={blocker === 'held' ? 'held' : blocker === 'cancelled' ? 'cancelled' : 'unknown'}
          reason={parcel.holdReason}
          done={totals.verified}
          total={totals.required}
          onBack={() => {
            setInterruptedFor(null);
            onClose();
          }}
        />
      )}

      {/* D2 — the same eligibility rule the list uses, so the two never disagree. */}
      {/* #3961 - a box held because the shop lowered a line: name what comes
          out instead of the generic "put the tote back". */}
      {parcel.sourceChange !== null && parcel.sourceChange.takeOut.length > 0 ? (
        <BenchSourceChange
          sourceChange={parcel.sourceChange}
          lines={parcel.lines}
          pending={takeOut.isPending}
          onTakenOut={
            canWrite
              ? (workLineId) => {
                  setTakeOutFailed(false);
                  takeOut.mutate(
                    { workId, workLineId },
                    {
                      // A box whose change was already settled (a second tap,
                      // or the office deciding first) is not a failure: the
                      // refreshed parcel shows it as it now stands.
                      onSuccess: (result) => {
                        if (result.outcome === 'refused' && result.reason !== 'not-held-for-source-change') {
                          setTakeOutFailed(true);
                        }
                      },
                      onError: () => {
                        setTakeOutFailed(true);
                      },
                    },
                  );
                }
              : undefined
          }
        />
      ) : null}
      {takeOutFailed ? (
        <Alert tone="error">{sourceChangeCopy.takenOutFailed}</Alert>
      ) : null}

      {refusalCopy === null ||
      (parcel.sourceChange !== null && parcel.sourceChange.takeOut.length > 0) ||
      parcel.sourceChange === null ? null : (
        <Alert tone="error" title={refusalCopy.title}>
          {sourceChangeCopy.heldBody}
        </Alert>
      )}

      {closed && !bodyBlocked ? (
        <BenchClosed
          parcel={parcel}
          workId={workId}
          canWrite={canWrite}
          units={totals.verified}
          onReopen={runReopen}
          reopening={reopen.isPending}
          reopenNotice={reopenNotice}
          doneCheck={parcel.packingPolicy?.doneCheck}
          afterDone={parcel.packingPolicy?.afterDone}
          onCompleted={afterDone}
          onBack={onClose}
          onOpenParcel={onOpenParcel}
        />
      ) : null}

      {boxInColumn && boxSlot !== null ? (
        createPortal(
          <BenchBoxSide
                workId={workId}
                lines={parcel.lines}
                activeId={heroLine?.workLineId ?? null}
                distinguishingAttributes={distinguishingAttributes}
                canConfirm={canWrite && !closed && !refused}
                pendingByLine={inFlight}
              onConfirmLine={(target) => {
                  sequence.current += 1;
                  const gesture = beginGesture(target.workLineId, Date.now());
                  submit(target, gesture.gestureId, sequence.current);
                }}
              >
                {parcel.isGiftOrder === true ? (
                  <div className="bench-giftflag" data-testid="bench-gift-flag">
                    <BenchIcon.Gift size={16} />
                    <span>
                      <b>{stageCopy.closed.giftFlagTitle}</b>
                      <small>{stageCopy.closed.giftFlagBody}</small>
                    </span>
                  </div>
                ) : null}
                {blockingBundle === null ? null : (
                  <Alert
                    tone="warning"
                    title={bundleCopy.bench.missingTitle}
                    data-testid="bench-component-missing-alert"
                  >
                    <span data-testid="bench-missing-detail">
                      {interpolate(bundleCopy.bench.missingDetail, {
                        name: blockingBundle.name ?? bundleCopy.bench.bundleFallbackName,
                        total: blockingBundle.lines.length,
                        done: blockingBundle.lines.length - blockingBundle.missingNames.length,
                        missing: blockingBundle.missingNames.join(', '),
                      })}
                    </span>
                  </Alert>
                )}
                {canWrite ? (
                  <div className="bench-sys">
                    <h3 className="bench-h">{stageCopy.box.labelDoc}</h3>
                    <BenchDocumentsPanel
                      workId={workId}
                      unitsPacked={totals.verified}
                      closed={closed}
                      route={parcel.route}
                      orderId={seed?.orderId ?? null}
                    />
                  </div>
                ) : null}
                {office && !closed && toNoticeRows(parcel).length > 0 ? (
                  <div className="bench-sys bench-conns" data-testid="bench-box-notice">
                    <ShippingNoticeList entries={toNoticeRows(parcel)} showErrorDetail={false} />
                  </div>
                ) : null}
              </BenchBoxSide>,
          boxSlot
        )
      ) : boxInColumn ? null : (
        <div className={closed ? 'bench-inline-box is-closed' : 'bench-inline-box'} data-testid="bench-inline-box" ref={inlineBoxRef}>
          <BenchBoxSide
                workId={workId}
                lines={parcel.lines}
                activeId={heroLine?.workLineId ?? null}
                distinguishingAttributes={distinguishingAttributes}
                canConfirm={canWrite && !closed && !refused}
                pendingByLine={inFlight}
                onConfirmLine={(target) => {
                  sequence.current += 1;
                  const gesture = beginGesture(target.workLineId, Date.now());
                  submit(target, gesture.gestureId, sequence.current);
                }}
              >
                {parcel.isGiftOrder === true ? (
                  <div className="bench-giftflag" data-testid="bench-gift-flag">
                    <BenchIcon.Gift size={16} />
                    <span>
                      <b>{stageCopy.closed.giftFlagTitle}</b>
                      <small>{stageCopy.closed.giftFlagBody}</small>
                    </span>
                  </div>
                ) : null}
                {blockingBundle === null ? null : (
                  <Alert
                    tone="warning"
                    title={bundleCopy.bench.missingTitle}
                    data-testid="bench-component-missing-alert"
                  >
                    <span data-testid="bench-missing-detail">
                      {interpolate(bundleCopy.bench.missingDetail, {
                        name: blockingBundle.name ?? bundleCopy.bench.bundleFallbackName,
                        total: blockingBundle.lines.length,
                        done: blockingBundle.lines.length - blockingBundle.missingNames.length,
                        missing: blockingBundle.missingNames.join(', '),
                      })}
                    </span>
                  </Alert>
                )}
                {canWrite ? (
                  <div className="bench-sys">
                    <h3 className="bench-h">{stageCopy.box.labelDoc}</h3>
                    <BenchDocumentsPanel
                      workId={workId}
                      unitsPacked={totals.verified}
                      closed={closed}
                      route={parcel.route}
                      orderId={seed?.orderId ?? null}
                    />
                  </div>
                ) : null}
                {office && !closed && toNoticeRows(parcel).length > 0 ? (
                  <div className="bench-sys bench-conns" data-testid="bench-box-notice">
                    <ShippingNoticeList entries={toNoticeRows(parcel)} showErrorDetail={false} />
                  </div>
                ) : null}
              </BenchBoxSide>
        </div>
      )}

      {/* The compact bench's own scan surface (#3401). It replaces the hero
          rather than joining it: two scan fields would be two things the
          scanner listener and `Esc` could focus, and two counts a packer
          could read differently. The closed-box camera (the NEXT parcel's number) is a
          phone-only dock: a tablet reads the scan field on the stage. */}
      {layout === 'desktop' || (closed && layout !== 'phone') || !canWrite || blocker !== null || (parcel.sourceChange?.takeOut.length ?? 0) > 0 ? null : (
        <BenchScanDock
          packed={totals.verified}
          total={totals.required}
          open={!closed && !refused}
          closed={closed}
          unreachable={reachability.unreachable}
          onScanValue={(value) => {
            processScannedValue(value, null);
          }}
          onUndo={closed ? undefined : undoLastScan}
          undoing={undo.isPending}
          onShowBox={() => {
            inlineBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      )}
    </section>
  );
}
