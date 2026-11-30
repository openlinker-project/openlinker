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

export interface BenchOpenBox {
  readonly reference: string;
  readonly verified: number;
  readonly total: number;
}

interface BenchOpenBoxStore {
  readonly box: BenchOpenBox | null;
  readonly setBox: (box: BenchOpenBox | null) => void;
}

const BenchOpenBoxContext = createContext<BenchOpenBoxStore | null>(null);

export function BenchOpenBoxProvider({ children }: PropsWithChildren): ReactElement {
  const [box, setBox] = useState<BenchOpenBox | null>(null);
  const value = useMemo(() => ({ box, setBox }), [box]);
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
