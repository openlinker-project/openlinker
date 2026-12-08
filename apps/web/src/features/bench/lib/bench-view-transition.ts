/**
 * View transitions for the bench (#4361)
 *
 * `vt(kind, fn)` runs a state change inside `document.startViewTransition` (with
 * `flushSync`, so the new DOM is in place when the browser takes the "after"
 * snapshot). It does nothing special - `fn()` runs as is - under
 * `prefers-reduced-motion`, where the API is missing, or when `fn` throws before the
 * transition starts. The `kind` is set on the root for the duration as `data-vt` so
 * CSS can time a parcel switch differently from an item hand-off; the page root itself
 * never animates (only the named parts do).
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

/**
 * The item hand-off flight (#4361): the hero photo flies to its row in the box. The two
 * ends get DIFFERENT names - the source before the DOM swap, the target after it - so
 * the browser never sees two elements with one name at once (a collision that aborts the
 * whole transition).
 */
export interface BenchFlight {
  readonly source: () => HTMLElement | null;
  readonly target: () => HTMLElement | null;
}
export const BENCH_FLIGHT_PHOTO = 'bench-flight-photo';
export const BENCH_FLIGHT_ROW = 'bench-flight-row';

export function vt(kind: BenchTransitionKind, fn: () => void, flight?: BenchFlight): void {
  const start = (document as unknown as { startViewTransition?: StartViewTransition })
    .startViewTransition;
  if (typeof start !== 'function' || prefersReducedMotion()) {
    fn();
    return;
  }
  const root = document.documentElement;
  root.dataset.vt = kind;
  const named: HTMLElement[] = [];
  const name = (el: HTMLElement | null, value: string): void => {
    if (el === null) return;
    el.style.viewTransitionName = value;
    named.push(el);
  };
  name(flight?.source() ?? null, BENCH_FLIGHT_PHOTO);
  try {
    const transition = start.call(document, () => {
      flushSync(fn);
      name(flight?.target() ?? null, BENCH_FLIGHT_ROW);
    });
    void transition.finished
      .catch(() => undefined)
      .finally(() => {
        if (root.dataset.vt === kind) delete root.dataset.vt;
        for (const el of named) el.style.viewTransitionName = '';
      });
  } catch {
    if (root.dataset.vt === kind) delete root.dataset.vt;
    for (const el of named) el.style.viewTransitionName = '';
    fn();
  }
}
