/**
 * View transitions for the bench (#4361)
 *
 * `vt(kind, fn)` runs a state change inside `document.startViewTransition` (with
 * `flushSync`, so the new DOM is in place when the browser takes the "after"
 * snapshot). It does nothing special - `fn()` runs as is - under
 * `prefers-reduced-motion`, where the API is missing, or when `fn` throws before the
 * transition starts. The `kind` is set as a class on the root for the duration so CSS can
 * time a parcel switch differently from an item hand-off.
 *
 * @module apps/web/src/features/bench/lib
 */
import { flushSync } from 'react-dom';

export type BenchTransitionKind = 'item' | 'parcel';

interface ViewTransitionLike {
  readonly finished: Promise<void>;
}
type StartViewTransition = (update: () => void) => ViewTransitionLike;

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function vt(kind: BenchTransitionKind, fn: () => void): void {
  const start = (document as unknown as { startViewTransition?: StartViewTransition })
    .startViewTransition;
  if (typeof start !== 'function' || prefersReducedMotion()) {
    fn();
    return;
  }
  const root = document.documentElement;
  root.classList.add(`bench-vt-${kind}`);
  try {
    const transition = start.call(document, () => {
      flushSync(fn);
    });
    void transition.finished
      .catch(() => undefined)
      .finally(() => {
        root.classList.remove(`bench-vt-${kind}`);
      });
  } catch {
    root.classList.remove(`bench-vt-${kind}`);
    fn();
  }
}
