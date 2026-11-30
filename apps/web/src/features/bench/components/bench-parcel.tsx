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
import { Fragment, useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { bundleBlockingClose, bundleGroups, clusterBundleLines } from '../lib/bench-bundle-groups';

import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { ApiError } from '../../../shared/api/api-error';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { formatAbsoluteTime } from '../../../shared/format/format-date';
import { formatAmount } from '../../../shared/format/format-amount';
import type { BenchParcel, BenchParcelLine } from '../api/bench-parcel.types';
import { usePermission } from '../../../shared/auth/use-permission';
import { useBenchInteractive } from '../hooks/use-bench-interactive';
import { vt } from '../lib/bench-view-transition';
import { useBenchWorkQuery } from '../hooks/use-bench-work-query';
import { BenchBoxSkeleton } from './bench-parcel-skeleton';
import { useBenchParcelQuery } from '../hooks/use-bench-parcel-query';
import {
  useBenchOpenBoxPublisher,
  useBenchParcelClosedPublisher,
} from '../hooks/bench-open-box-context';
import { useBenchLayout, useBenchStationLayout } from '../hooks/use-bench-layout';
import { useBenchKeymap } from '../hooks/use-bench-keymap';
import { useBenchBoxSlot } from '../hooks/bench-box-slot-context';
import { useBenchPresenceQuery } from '../hooks/use-bench-presence';
import { isUnreachableFailure, useBenchReachability } from '../hooks/use-bench-reachability';
import { useBenchReachabilityContext } from '../hooks/bench-reachability-context';
import { useBenchReopenMutation } from '../hooks/use-bench-reopen-mutation';
import { useBenchUndoMutation } from '../hooks/use-bench-undo-mutation';
import { useBenchVerifyMutation } from '../hooks/use-bench-verify-mutation';
import { useScannerInput } from '../hooks/use-scanner-input';
import { describeBenchDeadline } from '../lib/bench-work-presentation';
import {
  benchLineState,
  describeParcelRefusal,
  describeReopenRefusal,
  describeVerificationRefusal,
  hasBecomeUnpackable,
  isParcelClosed,
  parcelTotals,
} from '../lib/bench-parcel-presentation';
import { distinguishingAttributeKeys } from '../../../shared/lib/variant-attributes';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import {
  isBenchAudioMuted,
  playScanSound,
  setBenchAudioMuted,
  type ScanSoundKind,
} from '../lib/bench-scan-sound';
import { matchScanToParcelLine, outstandingScanCodes } from '../lib/parcel-scan-match';
import { beginGesture, settleGesture } from '../lib/scanner-gesture-log';
import { BenchActivityPanel } from './bench-activity-panel';
import { BenchCompletionPanel } from './bench-completion-panel';
import { BenchIcon } from './bench-icons';
import { BenchCopyButton } from './bench-copy-button';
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
import { BenchEventCard } from './bench-event-card';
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
import { BenchParcelLineRow } from './bench-parcel-line';
import { BenchScanDock } from './bench-scan-dock';

export interface BenchParcelProps {
  readonly workId: string;
  /** Leaving this box. The bench's only exit from the parcel, per story C2. */
  readonly onClose: () => void;
  /**
   * Opens the work list (mobile-first rebuild, #3401). On a compact bench the
   * rail is a sheet rather than a pane beside this one, so the dock needs a
   * way to summon it. Absent on desktop, where the rail is always on screen.
   */
  readonly onSwitchParcel?: () => void;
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
  onSwitchParcel,
  onOpenParcel,
}: BenchParcelProps): ReactElement {
  const copy = useMessages('bench').parcel;
  const plural = usePlural();
  const format = useFormat();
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

  const [notice, setNotice] = useState<ScanNotice | null>(null);
  const [interrupted, setInterrupted] = useState<string | null>(null);
  const [reopenNotice, setReopenNotice] = useState<string | null>(null);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => isBenchAudioMuted());
  /**
   * The mockup's `Group by location`, renamed for what it does here: it sorts
   * THIS parcel's own items by bin. Deliberately not a picking route across
   * several orders, which is what most tools mean by the phrase — the note
   * beside the control says so, because the difference matters to a packer
   * who has used one of those tools.
   */
  const [groupByBin, setGroupByBin] = useState(false);
  /**
   * Which line the scan surface is counting into (#3401).
   *
   * `null` means "whichever is next", which is what the desktop hero has
   * always shown. The compact bench's accordion lets a packer PICK one
   * instead - a box where the next unscanned item is not the one in their
   * hand is the ordinary case on a phone, where they are walking a shelf
   * rather than working a laid-out tote.
   *
   * Cleared the moment the picked line is satisfied, so the surface falls
   * back to "whichever is next" rather than parking on a finished item.
   */
  const [pickedLineId, setPickedLineId] = useState<string | null>(null);
  const layout = useBenchLayout();
  const stationLayout = useBenchStationLayout();
  const boxSlot = useBenchBoxSlot();
  const workList = useBenchWorkQuery();
  const seed = workList.data?.works.find((row) => row.workId === workId);
  const stageCopy = useMessages('bench').stage;
  // The scan answer, the scanner's last read and the last three codes (#4348, #4349).
  const [answer, setAnswer] = useState<BenchAnswer | null>(null);
  const [scannerSeen, setScannerSeen] = useState<string | null>(null);
  const [tape, setTape] = useState<readonly string[]>([]);
  const fieldRef = useRef<HTMLInputElement | null>(null);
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

  const parcel = query.data;
  // A skeleton only for a slow open (#4361): after 150 ms, then at least 300 ms.
  const loadingNow = parcel === undefined && query.isPending;
  const skeletonOn = useDelayedSkeleton(loadingNow);
  const closed = parcel !== undefined && isParcelClosed(parcel);
  const refused = parcel !== undefined && parcel.refusal !== null;

  // #4343: tell the layout's leave confirm which box is open. Withdrawn when the
  // box closes or is refused (held / cancelled) and on unmount; leaving then
  // needs no question.
  const publishOpenBox = useBenchOpenBoxPublisher();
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
        : { reference: openReference, verified: openVerified, total: openTotal }
    );
    return () => {
      publishOpenBox(null);
    };
  }, [publishOpenBox, openReference, openVerified, openTotal]);

  // D4/D21. Compared against the PREVIOUS read rather than against a flag, so a
  // box that was already refused when it opened shows D2's screen and never an
  // alarm about a fact the packer is looking at.
  const previous = useRef<BenchParcel | undefined>(undefined);
  useEffect(() => {
    if (parcel === undefined) return;
    if (hasBecomeUnpackable(previous.current, parcel) && parcel.refusal !== null) {
      setInterrupted(parcel.refusal);
    }
    previous.current = parcel;
  }, [parcel]);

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
  useEffect(() => {
    if (query.isFetching) return;
    if (query.isSuccess) {
      reachability.reportReached();
      return;
    }
    if (query.isError) {
      if (isUnreachableFailure(query.error)) reachability.reportUnreachable();
      else reachability.reportReached();
    }
    // `reachability`'s two reporters are `useCallback`-stable, so this runs on a
    // change of query state rather than on every render.
  }, [query.isFetching, query.isSuccess, query.isError, query.error, reachability]);

  /** The one place a refusal is both shown and sounded, so the two cannot drift. */
  const raise = (next: ScanNotice, sound: ScanSoundKind, spoken?: BenchAnswer): void => {
    // Only a NEWER gesture may replace what is on screen. An older answer
    // arriving late leaves the packer's most recent refusal standing.
    setNotice((current) => (current !== null && current.seq > next.seq ? current : next));
    if (spoken !== undefined) setAnswer(spoken);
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
          'Info',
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
          setAnswer(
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

    const waiting = current.lines.find((candidate) => benchLineState(candidate) !== 'verified');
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
          ? interpolate(stageCopy.answer.wrongNone, { scanned: value })
          : interpolate(stageCopy.answer.wrongSub, { name: lineName(waiting), scanned: value })
      )
    );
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
        <BenchLoadState kind="loading" skeleton={skeletonOn} seed={seed} />
        {skeletonOn && seed !== undefined && layout === 'desktop' && boxSlot !== null
          ? createPortal(<BenchBoxSkeleton rows={Math.max(1, seed.lineCount)} />, boxSlot)
          : null}
      </>
    );
  }

  if (parcel === undefined) {
    // A parcel that is no longer at this bench answers 404; that is an event
    // with its own words, not a failure to retry (#4354).
    if (query.error instanceof ApiError && query.error.isNotFound()) {
      return <BenchEventCard kind="gone" onBack={onClose} />;
    }
    return (
      <BenchLoadState
        kind="error"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const totals = parcelTotals(parcel);
  const refusalCopy = parcel.refusal === null ? null : describeParcelRefusal(parcel.refusal);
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
        .listWork()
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
  /**
   * A COPY, sorted — never a mutation of `parcel.lines`, which is the query
   * cache's own array. A line with no bin sorts last rather than first, so
   * turning the control on never buries the items that do have one.
   */
  // #3624 - components of one bundle stay together whichever order was chosen.
  const orderedLines = clusterBundleLines(
    groupByBin
      ? [...parcel.lines].sort((a, b) => (a.binCode ?? '\uffff').localeCompare(b.binCode ?? '\uffff'))
      : parcel.lines,
  );
  const bundleGroupByLine = new Map(bundleGroups(parcel.lines).map((group) => [group.lineId, group]));
  const blockingBundle = bundleBlockingClose(parcel.lines);
  const progressPercent =
    totals.required === 0 ? 100 : Math.round((totals.verified / totals.required) * 100);
  /**
   * Computed once for the whole box, never per row: which attribute actually
   * tells these items apart is a fact about the box's contents. See
   * `shared/lib/variant-attributes.ts` for why the full set is the wrong thing to
   * print — the demo catalogue sends three attributes identical on every line.
   */
  const distinguishingAttributes = distinguishingAttributeKeys(parcel.lines);
  /**
   * Whether ANY line in this box has a bin. `binCode` is real and
   * operator-authored (#3402), but an install that has never entered one
   * renders an empty Location column on every row and a "Group by bin"
   * checkbox that regroups nothing — a heading promising information that is
   * not coming, and a control that cannot do anything. Both come back the
   * moment a single bin is set.
   */
  const hasBins = parcel.lines.some((line) => line.binCode !== null);
  const deadline = describeBenchDeadline(parcel.dispatchByAt);
  const isDesktop = layout === 'desktop';
  // With the page's right column available the box (lines, documents, history)
  // renders there; otherwise (compact layouts, a pane mounted alone) it stays
  // inline below the stage.
  const boxInColumn = isDesktop && boxSlot !== null;
  const orderState: BenchOrderState =
    parcel.refusal !== null ? 'held' : parcel.completedAt !== null ? 'done' : closed ? 'closed' : 'open';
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
      {isDesktop ? (
        <BenchOrderHeader
          parcel={parcel}
          state={orderState}
          phone={false}
          onBack={onClose}
        />
      ) : (
      <>
      <header className="bench-parcel__header">
        <div className="bench-parcel__identity">
          <span className="bench-parcel__field-label">{copy.header.orderLabel}</span>
          <span className="bench-parcel__reference">
            {parcel.orderReference}
            <BenchCopyButton
              value={parcel.orderReference}
              what={copy.copy.orderReference}
            />
          </span>
        </div>
        {parcel.buyerName === null ? null : (
          <div className="bench-parcel__identity">
            <span className="bench-parcel__field-label">{copy.header.buyerLabel}</span>
            <span className="bench-parcel__buyer">{parcel.buyerName}</span>
          </div>
        )}
        {/* D3. Always shown, on every state — never conditional like the
            fields below it. Rendered as a FIELD (#3418), matching the
            mockup's own Order/Buyer/Parcel/Total/Carrier/Ship-by row, rather
            than the badge it was before; the parcel-index STATUS pill is the
            state signal now, so a badge here would duplicate that role. */}
        <div className="bench-parcel__identity">
          <span className="bench-parcel__field-label">{copy.header.parcelLabel}</span>
          <span>{interpolate(copy.header.parcelOf, { index: parcel.parcelIndex, total: parcel.parcelTotal })}</span>
        </div>
        {/* #3409 (epic #3401) — a deliberate PII-exclusion reversal. */}
        {parcel.totalAmount === null ? null : (
          <div className="bench-parcel__identity">
            <span className="bench-parcel__field-label">{copy.header.totalLabel}</span>
            <span className="bench-parcel__total">
              {formatAmount(parcel.totalAmount, parcel.currency ?? undefined)}
            </span>
          </div>
        )}
        {parcel.carrierName === null ? null : (
          <div className="bench-parcel__identity">
            <span className="bench-parcel__field-label">{copy.header.carrierLabel}</span>
            <span>{parcel.carrierName}</span>
          </div>
        )}
        {parcel.dispatchByAt === null ? null : (
          <div className="bench-parcel__identity">
            <span className="bench-parcel__field-label">
              {copy.header.dispatchByLabel}
            </span>
            {/* The CLOCK TIME, as the mockup shows it — a packer reads this
                against the clock on the wall — AND how long is left, which
                used to live only in a `title`. This is a touch kiosk with no
                hover, so a tooltip is unreachable here; the mockup's own round-3
                note ("every tooltip-only hint moved onto the screen as visible
                text") is the rule being followed. Without it the head read
                `5:44 AM` while the row the packer had just left read
                `Past its deadline` — two surfaces, one parcel, no way to tell
                from this one that the time had already gone. */}
            <span className="bench-parcel__ship-by">
              <span className="mono">{formatAbsoluteTime(parcel.dispatchByAt)}</span>
              {deadline.remaining === null ? null : (
                <span
                  className={`bench-parcel__ship-by-remaining bench-parcel__ship-by-remaining--${
                    deadline.level ?? 'ok'
                  }`}
                >
                  {deadline.remaining}
                </span>
              )}
            </span>
          </div>
        )}
        <div className="bench-parcel__header-spacer" />
        {/* Grouped so the pill and the exit wrap TOGETHER — split across two
            rows, "Back to the list" sat alone under the fields. */}
        <div className="bench-parcel__header-trailing">
          {/* #3418 — the order-head's own status pill. `pulse` only on the
            genuinely in-progress state, matching the mockup's own
            `status-badge--pulse`; a held/cancelled/packed box is a settled
            fact, not something happening right now. */}
          {parcel.refusal === 'held' ? (
            <StatusBadge tone="error" withDot>
              {copy.header.statusHeld}
            </StatusBadge>
          ) : parcel.refusal === 'cancelled' ? (
            <StatusBadge tone="neutral" withDot>
              {copy.header.statusCancelled}
            </StatusBadge>
          ) : closed ? (
            <StatusBadge tone="success" withDot>
              {copy.header.statusPacked}
            </StatusBadge>
          ) : (
            <StatusBadge tone="warning" pulse>
              {copy.header.statusInProgress}
            </StatusBadge>
          )}
          <Button tone="ghost" onClick={onClose}>
            {copy.header.backAction}
          </Button>
        </div>
      </header>

      <p className="bench-parcel__scope">{copy.header.thisBoxOnly}</p>
      </>
      )}

      {/* #3406 — advisory, and deliberately `info` rather than `warning`: two
          packers on one box is a normal, supported situation, and a tone that
          reads as a problem would make them stop, which is the wrong move.
          Absent while the read has not answered or failed — see the hook. */}

      <BenchOfficeNotes notes={parcel.packerNotes} />

      {/* #3539 (D12, mockup M2) - the buyer's own message, above the hero card.
          Read only; "I have read the note" records the reading for THIS parcel
          and never gates a scan or closes the box. */}
      <BenchBuyerNote
        parcel={parcel}
        canAcknowledge={canWrite}
        hasBuyerNote={parcel.hasBuyerNote}
      />

      {/* The mockup's hero card (#3401): the ONE line this box is waiting for
          next, with the visible scan field. Derived, never stored — see
          `BenchParcelHero`'s own docblock. Absent once every line is in,
          because there is no next item to put in front of the packer. */}
      {heroLine === undefined || !isDesktop || !canWrite ? null : (
        <BenchStage
          line={heroLine}
          lines={parcel.lines}
          distinguishingAttributes={distinguishingAttributes}
          layout={stationLayout}
          pending={inFlight[heroLine.workLineId] ?? 0}
          offline={reachability.unreachable}
          blocked={interrupted !== null || refused}
        >
          <BenchPackingSteps
            steps={heroLine.packingSteps ?? []}
            disabled={reachability.unreachable || refused}
            onTick={(index) => {
              tickStep.mutate({ workId, workLineId: heroLine.workLineId, index });
            }}
          />
          <BenchNotFound
            rule={shelfRule}
            orderReference={parcel.orderReference}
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
                        'info',
                        'Info',
                        stageCopy.notFound.answerReportedTitle,
                        interpolate(stageCopy.notFound.answerReportedSub, {
                          product: lineName(heroLine),
                        })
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
          <BenchAnswerRow answer={answer} pending={totalInFlight} />
          <BenchScanLine
            inputRef={fieldRef}
            onSubmit={(value, typed) => {
              readCode(value, !typed, null);
            }}
            offline={reachability.unreachable}
            paused={closed || refused}
            scannerSeen={scannerSeen}
            tape={tape}
            showActions={!closed && !refused}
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

      {/* The mockup's `.progress-block`. The BAR is an addition to the words
          beside it, never their replacement — deleting this whole block
          leaves the count on screen and the surface correct. */}
      {isDesktop ? null : (
      <div className="bench-parcel__progress-block">
        <div className="bench-parcel__progress-top">
          <span>{interpolate(copy.header.progress, { verified: totals.verified, required: totals.required })}</span>
          <span className="mono">{format.percent(progressPercent / 100)}</span>
        </div>
        <div
          className="bench-parcel__progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={totals.required}
          aria-valuenow={totals.verified}
          aria-label={interpolate(copy.header.progress, { verified: totals.verified, required: totals.required })}
        >
          <div
            className="bench-parcel__progress-fill"
            style={{ width: `${String(progressPercent)}%` }}
          />
        </div>
      </div>

      )}

      {undoNotice === null || isDesktop ? null : (
        <p
          className="bench-parcel__undo-notice"
          role="status"
          data-testid="bench-parcel-undo-notice"
        >
          {undoNotice}
        </p>
      )}

      {/* H2's running answer to "did that count?". POLITE, and carrying only
          acceptance and in-flight — every refusal below is already inside a
          `role="alert"`, and repeating it here would say each one twice. */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="bench-parcel-announcer">
        {announcement}
      </p>

      {/* H1. Above the lines and never dismissible: the packer must not be able
          to clear it and go on scanning into a bench that cannot record. */}
      <BenchStageBanners
        connectivity={reachability.connectivity}
        activity={activityQuery.data ?? []}
        others={(presence.data?.others ?? []).map((viewer) => viewer.displayName)}
      />

      {/* D4/D21 — the interrupt. Blocking, because the point is that the packer
          stops scanning rather than reads a note beside a box they are filling. */}
      {interrupted === null ? null : (
        <BenchBlocker
          kind={interrupted === 'held' ? 'held' : interrupted === 'cancelled' ? 'cancelled' : 'unknown'}
          reason={parcel.holdReason}
          onBack={() => {
            setInterrupted(null);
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
      (parcel.sourceChange !== null && parcel.sourceChange.takeOut.length > 0) ? null : parcel.sourceChange !== null ? (
        <Alert tone="error" title={refusalCopy.title}>
          {sourceChangeCopy.heldBody}
        </Alert>
      ) : (
        <Alert tone="error" title={refusalCopy.title}>
          {refusalCopy.body}
          {parcel.holdReason === null ? null : (
            <span className="bench-parcel__hold-reason">
              {' '}
              {copy.refusal.reasonLabel}: {parcel.holdReason}
            </span>
          )}
        </Alert>
      )}

      {notice === null || isDesktop ? null : (
        <Alert
          tone="error"
          title={
            notice.kind === 'wrong-item'
              ? copy.verify.wrongItemTitle
              : notice.kind === 'failed'
                ? copy.inFlight.unresolvedTitle
                : notice.kind === 'unreachable'
                  ? copy.unreachable.refusedTitle
                  : copy.verify.overPackedBadge
          }
          action={
            <Button
              tone="secondary"
              onClick={() => {
                setNotice(null);
              }}
            >
              {copy.verify.dismissAction}
            </Button>
          }
        >
          {notice.kind === 'wrong-item' ? (
            <>
              {notice.expected.length === 0
                ? interpolate(copy.verify.wrongItemBody.nothingLeft, { scanned: notice.scanned })
                : interpolate(copy.verify.wrongItemBody.waiting, {
                    scanned: notice.scanned,
                    expected: format.list(notice.expected, 'unit'),
                  })}{' '}
              <span className="bench-parcel__scanned">
                {copy.verify.scannedLabel}: <code>{notice.scanned}</code>
              </span>
            </>
          ) : notice.kind === 'failed' ? (
            // Names WHICH scan, because with several gestures in flight a bare
            // "that did not go through" leaves the packer unable to tell which
            // one — the state H2 forbids.
            interpolate(copy.inFlight.unresolved, { name: notice.lineName })
          ) : notice.kind === 'unreachable' ? (
            copy.unreachable.refusedBody
          ) : (
            notice.message
          )}
        </Alert>
      )}

      {closed && boxInColumn ? (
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
        />
      ) : closed ? (
        <div className="bench-parcel__closed" data-testid="bench-parcel-closed">
          <h2 className="bench-parcel__closed-title">{copy.closed.title}</h2>
          <p className="bench-parcel__closed-summary">
            {interpolate(copy.closed.summary, {
              orderReference: parcel.orderReference,
              index: parcel.parcelIndex,
              total: parcel.parcelTotal,
            })}
          </p>
          <p>{plural(totals.verified, copy.closed.body)}</p>
          <p className="bench-parcel__closed-next">{copy.closed.next}</p>

          {/* Pack-bench completion — the second, explicit act after a box
              closes. See `BenchCompletionPanel`'s own docblock: this is a
              genuine write with a genuine control, distinct from the
              no-commit rule above, which is about the box's CONTENTS having
              nothing to press rather than about this later question. */}
          {canWrite ? <BenchCompletionPanel workId={workId} parcel={parcel} /> : null}

          {reopenNotice === null ? null : <Alert tone="warning">{reopenNotice}</Alert>}

          {/* E6. The only correction path this surface has, because auto-close
              removed the pause a mistake would have been caught in. */}
          {canWrite ? (
            <Button
              tone="secondary"
              disabled={reopen.isPending}
              onClick={() => {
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
              }}
            >
              {copy.closed.reopenAction}
            </Button>
          ) : null}
          {canWrite ? (
            <p className="bench-parcel__reopen-hint">{copy.closed.reopenHint}</p>
          ) : null}
        </div>
      ) : boxInColumn ? null : (
        <div className="bench-parcel__lines-wrap">
          {/* The mockup's `.lines-wrap__head` plus its column labels. Labels
              are `aria-hidden`: each row already carries its own words, so a
              screen reader reading six column headings before every line
              would say each fact twice. */}
          <div className="bench-parcel__lines-caption">
            <span>{copy.lines.allItemsCaption}</span>
            {hasBins ? (
              <label className="bench-parcel__group-by">
                <input
                  type="checkbox"
                  checked={groupByBin}
                  onChange={(event) => {
                    setGroupByBin(event.target.checked);
                  }}
                />
                {copy.lines.groupByLocationLabel}
              </label>
            ) : null}
          </div>
          {hasBins ? (
            <p className="bench-parcel__lines-note">{copy.lines.groupByLocationNote}</p>
          ) : null}
          <div
            className={`bench-parcel__lines-head${hasBins ? '' : ' bench-parcel__lines-head--no-bins'}`}
            aria-hidden="true"
          >
            <span />
            <span>{copy.lines.colItem}</span>
            <span>{copy.lines.colIdentifiers}</span>
            {hasBins ? <span>{copy.lines.colLocation}</span> : <span />}
            <span className="bench-parcel__lines-head-right">
              {copy.lines.colScanned}
            </span>
            <span className="bench-parcel__lines-head-right">
              {copy.lines.colStatus}
            </span>
            <span />
          </div>
          {/* #3624 - the only thing keeping the parcel open is a bundle with a
              component missing. The box still closes by itself on the system's
              count; this says why it has not, in plain words. */}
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
          <ul className="bench-parcel__lines" data-testid="bench-lines">
            {orderedLines.map((line, lineIndex) => (
              <Fragment key={line.workLineId}>
                {line.bundle && orderedLines[lineIndex - 1]?.bundle?.lineId !== line.bundle.lineId ? (
                  <li
                    className="bench-parcel__bundle-head"
                    data-testid="bench-bundle-group"
                    style={{ listStyle: 'none', padding: 'var(--space-2) var(--space-3)', background: 'var(--bg-surface-muted)', display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}
                  >
                    <span data-testid="bench-bundle-header">
                      {interpolate(bundleCopy.bench.bundleHeader, {
                        name: line.bundle.name ?? bundleCopy.bench.bundleFallbackName,
                      })}
                    </span>
                    <span className="text-muted" data-testid="bench-bundle-progress">
                      {interpolate(bundleCopy.bench.bundleProgress, {
                        done: bundleGroupByLine.get(line.bundle.lineId)?.done ?? 0,
                        total: bundleGroupByLine.get(line.bundle.lineId)?.total ?? 0,
                      })}
                    </span>
                  </li>
                ) : null}
              <BenchParcelLineRow
                key={line.workLineId}
                line={line}
                distinguishingAttributes={distinguishingAttributes}
                hasBins={hasBins}
                open={!refused && canWrite}
                pendingCount={inFlight[line.workLineId] ?? 0}
                unreachable={reachability.unreachable}
                // E4 sends exactly what a scan sends, through the SAME mint. The
                // id therefore has the identical shape, and the request the
                // identical body — D20 by construction rather than by discipline.
                onConfirm={(target) => {
                  sequence.current += 1;
                  const gesture = beginGesture(target.workLineId, Date.now());
                  submit(target, gesture.gestureId, sequence.current);
                }}
              />
              </Fragment>
            ))}
          </ul>
        </div>
      )}

      {boxInColumn && boxSlot !== null
        ? createPortal(
            <BenchBoxSide
              workId={workId}
              lines={parcel.lines}
              activeId={heroLine?.workLineId ?? null}
              distinguishingAttributes={distinguishingAttributes}
              canConfirm={canWrite && !closed && !refused}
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
                <Alert tone="warning" title={bundleCopy.bench.missingTitle}>
                  {interpolate(bundleCopy.bench.missingDetail, {
                    name: blockingBundle.name ?? bundleCopy.bench.bundleFallbackName,
                    total: blockingBundle.lines.length,
                    done: blockingBundle.lines.length - blockingBundle.missingNames.length,
                    missing: blockingBundle.missingNames.join(', '),
                  })}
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
                  />
                </div>
              ) : null}
            </BenchBoxSide>,
            boxSlot
          )
        : null}

      {boxInColumn ? null : (
        <>
      {/* Surface F, on EVERY state (#3401). It used to render only inside the
          `closed` branch, so the paper that travels with the box was invisible
          for the whole time the box was being filled — and the mockup shows
          both doc cards beside the open parcel, because a packer prints the
          invoice while they pack rather than after. The panel already states
          per document whether it is ready, so an open box is never told a
          label exists that does not — nor told an open box is closed. */}
      {canWrite ? (
        <BenchDocumentsPanel
          workId={workId}
          unitsPacked={totals.verified}
          closed={closed}
          route={parcel.route}
        />
      ) : null}

      {/* #3411 (epic #3401). Rendered on every state — activity happened
          throughout packing, not only once the box is open. */}
      <BenchActivityPanel workId={workId} />

      {/* E5's promise. Rendered while verifying, where the missing button is. */}
      {closed || !canWrite ? null : (
        <footer className="bench-parcel__footer">
          <span>{copy.footer.noCommit}</span>
          <span className="bench-parcel__footer-right">
            {/* C4. Silencing the bench must not silence the screen — the mute
                reaches `bench-scan-sound` and nothing else, so every refusal
                still renders. `bench-scan-sound.test.tsx` compares the markup
                with sound on and off and requires it identical. */}
            <Button
              tone="ghost"
              onClick={() => {
                const next = !muted;
                setBenchAudioMuted(next);
                setMuted(next);
                // A short confirmation the packer can hear, so switching the
                // sound ON tells them it works without waiting for a refusal.
                // `confirm`, never a refusal signature: hearing the over-scan
                // tone as a "sound is on" chirp is exactly what would stop it
                // meaning "this box already has enough of these".
                if (!next) playScanSound('confirm');
              }}
            >
              {muted ? copy.audio.unmuteAction : copy.audio.muteAction}
            </Button>
            <span className="bench-parcel__audio-state">
              {muted ? copy.audio.offLabel : copy.audio.onLabel}
            </span>
            <span>{copy.footer.scannerReady}</span>
            <span>{copy.footer.keyboardHint}</span>
          </span>
        </footer>
      )}

        </>
      )}

      {/* The compact bench's own scan surface (#3401). It replaces the hero
          rather than joining it: two scan fields would be two things the
          scanner listener and `Esc` could focus, and two counts a packer
          could read differently. */}
      {layout === 'desktop' || !canWrite ? null : (
        <BenchScanDock
          layout={layout}
          lines={parcel.lines}
          activeLine={heroLine}
          open={!closed && !refused}
          unreachable={reachability.unreachable}
          pendingCount={heroLine === undefined ? 0 : inFlight[heroLine.workLineId] ?? 0}
          onSelectLine={(line) => {
            vt(
              'item',
              () => {
                setPickedLineId(line.workLineId);
              },
              {
                source: () => document.querySelector<HTMLElement>('.bench-now .bench-plinth'),
                target: () =>
                  document.querySelector<HTMLElement>(`[data-line-id="${line.workLineId}"] .bench-plinth`),
              }
            );
          }}
          onScanValue={(value) => {
            processScannedValue(value, null);
          }}
          onConfirm={(target) => {
            sequence.current += 1;
            const gesture = beginGesture(target.workLineId, Date.now());
            submit(target, gesture.gestureId, sequence.current);
          }}
          onUndo={closed ? undefined : undoLastScan}
          undoing={undo.isPending}
          onSwitchParcel={onSwitchParcel}
        />
      )}
    </section>
  );
}
