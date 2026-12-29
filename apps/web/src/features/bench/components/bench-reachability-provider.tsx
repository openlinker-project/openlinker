/**
 * Holds the bench's ONE reachability instance above the topbar (#4342)
 *
 * The connectivity readout moved into the shared topbar, which `BenchAppLayout`
 * renders ABOVE `BenchSurface`. The instance therefore has to be held by the
 * layout so the topbar readout and the parcel pane that reports into it still
 * read the same state (see `bench-reachability-context.ts` for why a second
 * call of the hook would be inert). `BenchSurface` reuses this instance when it
 * finds one and only creates its own when mounted without a layout (tests).
 *
 * @module apps/web/src/features/bench/components
 */
import type { PropsWithChildren, ReactElement } from 'react';

import { BenchReachabilityContext } from '../hooks/bench-reachability-context';
import { useBenchReachability } from '../hooks/use-bench-reachability';

export function BenchReachabilityProvider({ children }: PropsWithChildren): ReactElement {
  const reachability = useBenchReachability();
  return (
    <BenchReachabilityContext.Provider value={reachability}>
      {children}
    </BenchReachabilityContext.Provider>
  );
}
