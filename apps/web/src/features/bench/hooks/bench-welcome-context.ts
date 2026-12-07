/**
 * "Welcome back" for the open parcel (#4360)
 *
 * The sign-in that ends an idle lock says the parcel is exactly where it was.
 * In the mockup that is the stage's own answer line, not a bar across the page,
 * so `BenchSurface` publishes a counter and the parcel pane turns each increment
 * into an answer. A counter rather than a boolean: two locks in a row must say
 * it twice.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { createContext, useContext } from 'react';

export const BenchWelcomeContext = createContext<number>(0);

export function useBenchWelcomeNonce(): number {
  return useContext(BenchWelcomeContext);
}
