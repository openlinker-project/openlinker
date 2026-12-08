/**
 * The bench's one keymap (#4349)
 *
 * A keyboard-wedge scanner types a code as a burst of keystrokes, so a letter
 * inside a burst is data and must never run a shortcut. Rule: a key acts only
 * when it arrives after a gap (>= 40 ms since the previous key) AND no other key
 * follows within 60 ms. `/` and `Enter` act at once, since neither is a letter a
 * barcode carries (an `Enter` that ends a burst arrives fast and is ignored).
 *
 * Ignored in inputs, with modifiers, while a dialog is open, and when disabled
 * (locked bench). Bindings are looked up at fire time, so callers may pass fresh
 * closures every render without re-registering the listener.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useEffect, useRef } from 'react';

import { isEditableTarget } from '../lib/scanner-gesture';

/** Keys are single lower-case characters, `Enter`, `Escape` or `/`. */
export type BenchKeyBindings = Readonly<Partial<Record<string, () => void>>>;

const BURST_GAP_MS = 40;
const SETTLE_MS = 60;

export function useBenchKeymap(bindings: BenchKeyBindings, enabled: boolean): void {
  const ref = useRef(bindings);
  ref.current = bindings;

  useEffect(() => {
    if (!enabled) return undefined;
    let last = Number.NEGATIVE_INFINITY;
    let pending: number | null = null;

    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (isEditableTarget(event.target)) return;
      // A closed drawer stays mounted as an aria-hidden dialog; only an open one owns the keys.
      if (
        document.querySelector(
          '[role="dialog"]:not([aria-hidden="true"]), [role="alertdialog"]:not([aria-hidden="true"])'
        ) !== null
      )
        return;

      const now = performance.now();
      const fast = now - last < BURST_GAP_MS;
      last = now;
      if (pending !== null) {
        window.clearTimeout(pending);
        pending = null;
      }
      if (fast) return;

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const action = ref.current[key];
      if (action === undefined) return;

      if (key === 'Enter') {
        // The target is not always an element (an event dispatched on `document`).
        const target = event.target;
        if (target instanceof Element && target.closest('button, a, summary, select') !== null) return;
      }
      if (key === '/' || key === 'Enter' || key === 'Escape') {
        event.preventDefault();
        action();
        return;
      }
      pending = window.setTimeout(() => {
        pending = null;
        ref.current[key]?.();
      }, SETTLE_MS);
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (pending !== null) window.clearTimeout(pending);
    };
  }, [enabled]);
}
