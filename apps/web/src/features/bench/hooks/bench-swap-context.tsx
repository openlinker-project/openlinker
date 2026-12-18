/**
 * Where the parcel switch is (#4361)
 *
 * The page runs the mockup's three-beat sequence when a parcel is opened (slide out, skeleton,
 * content slides in) and publishes the beat here. The parcel pane reads it for one reason: during
 * the skeleton beat the page has ALREADY waited the 150 ms the skeleton is held back for, so the
 * pane must show it at once rather than wait that long a second time.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { createContext, useContext } from 'react';

export type BenchSwapPhase = 'out' | 'skel' | 'in' | null;

export const BenchSwapContext = createContext<BenchSwapPhase>(null);

export function useBenchSwapPhase(): BenchSwapPhase {
  return useContext(BenchSwapContext);
}
