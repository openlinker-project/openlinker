/**
 * What the open box looks like, for the layout above it (#4343)
 *
 * The leave confirm lives in the shared topbar (`BenchAppLayout`) but the facts
 * it quotes - which parcel, how many units are packed - live in the parcel pane
 * far below it. The pane publishes them here and withdraws them when the box
 * closes, is held, or unmounts. Publishing a fact for the layout to read keeps
 * the parcel subtree where it is: nothing is lifted, so a scan or the idle
 * lock is never remounted by this.
 *
 * @module apps/web/src/features/bench/hooks
 */
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
  type ReactElement,
} from 'react';

import type { BenchAnswer } from '../lib/bench-answer';

export interface BenchOpenBox {
  readonly reference: string;
  /** For sentences that cannot quote a UUID-shaped reference. */
  readonly buyerName?: string | null;
  readonly verified: number;
  readonly total: number;
}

interface BenchOpenBoxStore {
  readonly box: BenchOpenBox | null;
  readonly setBox: (box: BenchOpenBox | null) => void;
  /** The parcel on screen has just been closed (the glow settles on it). */
  readonly closed: boolean;
  readonly setClosed: (closed: boolean) => void;
  /** The queue drawer / sheet (tablet and phone), opened from the topbar. */
  readonly queueDrawerOpen: boolean;
  readonly setQueueDrawerOpen: (open: boolean) => void;
  /** Bumped by the closed box's "Change size" link; the documents panel owns the dialog. */
  readonly changeSizeRequest: number;
  readonly requestChangeSize: () => void;
  /** An answer raised away from the scan (a print or a label replace) for the stage's answer row. */
  readonly stageAnswer: BenchAnswer | null;
  readonly setStageAnswer: (answer: BenchAnswer | null) => void;
  /** A Change size that voided the label and bought none: the documents read can still say `ready`. */
  readonly replaceVoid: 'confirmed' | 'in-doubt' | null;
  readonly setReplaceVoid: (state: 'confirmed' | 'in-doubt' | null) => void;
}

const BenchOpenBoxContext = createContext<BenchOpenBoxStore | null>(null);

export function BenchOpenBoxProvider({ children }: PropsWithChildren): ReactElement {
  const [box, setBox] = useState<BenchOpenBox | null>(null);
  const [closed, setClosed] = useState(false);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [changeSizeRequest, setChangeSizeRequest] = useState(0);
  const [stageAnswer, setStageAnswer] = useState<BenchAnswer | null>(null);
  const [replaceVoid, setReplaceVoid] = useState<'confirmed' | 'in-doubt' | null>(null);
  const value = useMemo(
    () => ({
      box,
      setBox,
      closed,
      setClosed,
      queueDrawerOpen,
      setQueueDrawerOpen,
      changeSizeRequest,
      requestChangeSize: () => {
        setChangeSizeRequest((n) => n + 1);
      },
      stageAnswer,
      setStageAnswer,
      replaceVoid,
      setReplaceVoid,
    }),
    [box, closed, queueDrawerOpen, changeSizeRequest, stageAnswer, replaceVoid]
  );
  return <BenchOpenBoxContext.Provider value={value}>{children}</BenchOpenBoxContext.Provider>;
}

/** The open box, or `null` when none is open or there is no provider. */
export function useBenchOpenBox(): BenchOpenBox | null {
  return useContext(BenchOpenBoxContext)?.box ?? null;
}

/** For the pane that knows the box; a no-op without a provider. */
export function useBenchOpenBoxPublisher(): (box: BenchOpenBox | null) => void {
  return useContext(BenchOpenBoxContext)?.setBox ?? noop;
}

function noop(): void {
  // Without a layout above there is nobody to tell.
}

/** True while the parcel on screen is closed; drives the bench's glow. */
export function useBenchParcelClosed(): boolean {
  return useContext(BenchOpenBoxContext)?.closed ?? false;
}

export function useBenchParcelClosedPublisher(): (closed: boolean) => void {
  return useContext(BenchOpenBoxContext)?.setClosed ?? noop;
}

/**
 * The queue drawer's open state. It lives above the page because the button
 * that opens it is the shared topbar's menu button, which the layout renders.
 */
export function useBenchQueueDrawer(): readonly [boolean, (open: boolean) => void] {
  const store = useContext(BenchOpenBoxContext);
  return [store?.queueDrawerOpen ?? false, store?.setQueueDrawerOpen ?? noopSet] as const;
}

function noopSet(_open: boolean): void {
  // Without a layout above there is no topbar button to answer to.
}

/** Asks the documents panel to open its Change size dialog (a no-op without a provider). */
export function useBenchChangeSize(): {
  readonly request: number;
  readonly open: () => void;
} {
  const store = useContext(BenchOpenBoxContext);
  return { request: store?.changeSizeRequest ?? 0, open: store?.requestChangeSize ?? noop };
}

/**
 * The answer raised by something other than a scan (a failed print, a label
 * replace), shown in the stage's answer row like every other answer. A no-op
 * without a provider.
 */
export function useBenchStageAnswer(): readonly [
  BenchAnswer | null,
  (answer: BenchAnswer | null) => void,
] {
  const store = useContext(BenchOpenBoxContext);
  return [store?.stageAnswer ?? null, store?.setStageAnswer ?? noopAnswer] as const;
}

function noopAnswer(_answer: BenchAnswer | null): void {
  // Without a layout above there is no answer row to show it in.
}

/** What a Change size left the old label as, until the box goes away (a no-op without a provider). */
export function useBenchReplaceVoid(): readonly [
  'confirmed' | 'in-doubt' | null,
  (state: 'confirmed' | 'in-doubt' | null) => void,
] {
  const store = useContext(BenchOpenBoxContext);
  return [store?.replaceVoid ?? null, store?.setReplaceVoid ?? noopVoid] as const;
}

function noopVoid(_state: 'confirmed' | 'in-doubt' | null): void {
  // Without a layout above nothing else needs to know.
}
