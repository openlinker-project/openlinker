/**
 * Pack bench — public surface (#2413, widened by #2416)
 *
 * #2413 shipped Surface A only — who is at the bench, the idle lock and the
 * handover — and recorded that the bench's CONTENT would widen this barrel.
 * #2416 is the first half of that: the work list, and the scanner primitive
 * Surfaces D and E consume. Opening and verifying a parcel is still #2418.
 *
 * Deliberately NOT exported, per the start-narrow rule: the copy module (it is
 * read by the two components inside this folder and by nothing outside), and
 * `BenchIdentityOverlay` on its own - a caller composing it by hand could
 * render a body with no idle lock and ship a bench that never locks.
 * `BenchSurface` is the composition, and it is what leaves.
 *
 * @module apps/web/src/features/bench
 */
export { BenchSurface } from './components/bench-surface';
export type { BenchSurfaceProps } from './components/bench-surface';
export {
  BENCH_IDLE_TIMEOUT_DEFAULT_MS,
  resolveBenchIdleTimeoutMs,
} from './hooks/use-bench-identity';

// #2416 — Surface B. The page composes the list inside `BenchSurface`.
export { BenchQueue } from './components/bench-queue';
export type { BenchQueueProps } from './components/bench-queue';

// #2416 — Surface C. The primitive #2418/#2420 consume, and the durable
// per-gesture id that makes a legitimate second scan a second unit (G3).
export { useBenchLabelPreviewQuery, type BenchLabelPreview } from './hooks/use-bench-label-preview-query';
export { useScannerInput } from './hooks/use-scanner-input';
export type {
  ScannerGesture,
  UseScannerInputOptions,
  UseScannerInputResult,
} from './hooks/use-scanner-input';
export { listPendingGestures, settleGesture } from './lib/scanner-gesture-log';
export type { PendingGesture } from './lib/scanner-gesture-log';

// #2418 — Surfaces D, E and F. ONE component: the box, its verification and
// the paper that travels with it are only correct together. `BenchDocumentsPanel`
// is deliberately not exported on its own — a caller rendering it beside the
// parcel rather than inside it could show a "ready to print" label next to a box
// that is still open, and `BenchParcelLineRow` alone would be a list of lines
// with no surface owning the scan.
export { BenchParcelView } from './components/bench-parcel';
export type { BenchParcelProps } from './components/bench-parcel';

// #3401's two-pane rebuild. The page composes the metric row above the grid
// and the placeholder in the parcel pane while nothing is open — both are
// facts about the WHOLE bench, so neither belongs inside the rail.

// The mobile-first rebuild. The PAGE picks the layout, because the compact
// bench is a different tree rather than the same one narrowed — see
// `use-bench-layout.ts`. `BenchScanDock` is deliberately NOT exported: it is
// only correct inside `BenchParcelView`, which owns the submit path it calls.
export {
  useBenchLayout,
  useBenchStationLayout,
  BENCH_PHONE_MAX_WIDTH,
  BENCH_TWO_PANE_MIN_WIDTH,
} from './hooks/use-bench-layout';
export type { BenchLayout, BenchStationLayout } from './hooks/use-bench-layout';

// #2421 — Surface H and C4 are BEHAVIOUR of the parcel view, not a component a
// caller composes, so nothing new leaves this barrel. The reachability hook and
// the in-flight ledger are deliberately private: a second consumer of the
// reachability hook would be a second answer to "can this bench reach
// OpenLinker" with its own recovery rule.
//
// #831 - the courier handover panel scans with the same camera and sounds the
// same notes, so `CameraScan` and `playScanSound` leave. C4 still holds there:
// the panel renders the visible answer to every read and the sound only follows
// it. A new caller must do the same - never sound a refusal the screen does not show.
export { CameraScan } from './components/camera-scan';
export type { CameraScanProps } from './components/camera-scan';
export { playScanSound } from './lib/bench-scan-sound';

export type { BenchWork, BenchWorkList as BenchWorkListData } from './api/bench-work.types';
export type { BenchParcel, BenchParcelLine } from './api/bench-parcel.types';

// Deliberately NOT exported, per the start-narrow rule: the copy module and the
// presentation rules (read only inside this folder), the row and the two empty
// states (composed by `BenchWorkList`, and a caller assembling them by hand
// could render rows without the sections that carry state by POSITION — story
// B4), the api client and the query keys (the list reaches transport through
// its hooks, and the mutation already invalidates the whole feature), and the
// scanner's pure rules (the hook is the seam; a second consumer of the raw
// thresholds would be a second scan-versus-typing rule).

// #4342 - the topbar's slot content and the instance it shares with the surface.
export { BenchTopbarStatus } from './components/bench-topbar-status';
export { BenchReachabilityProvider } from './components/bench-reachability-provider';

// #4343 - the staff way back, and the open-box fact it quotes.
export { BenchBackButton, useBenchLeave } from './components/bench-leave-button';
export {
  BenchOpenBoxProvider,
  useBenchParcelClosed,
  useBenchQueueDrawer,
} from './hooks/bench-open-box-context';

export { BenchQueueRail } from './components/bench-queue-rail';

export { BenchNoBox } from './components/bench-no-box';
export { useBenchKeymap } from './hooks/use-bench-keymap';

// The order page mounts the same Change size dialog on its label card, pointed at the shipment-scoped route.
export { BenchChangeParcelDialog } from './components/bench-change-parcel-dialog';
export type { BenchLabelReplaceResult } from './api/bench-parcel.types';

/** The bench's hand-drawn icon set, so the courier screen speaks the same visual language (#831). */
export { BenchIcon } from './components/bench-icons';
