/**
 * A skeleton that does not flash (#4361)
 *
 * While `loading`, the skeleton appears only after `showAfterMs` (a parcel that opens
 * quickly never shows one) and, once shown, stays at least `minVisibleMs` so it does not
 * blink out the instant the data lands. Known facts render at once elsewhere.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useEffect, useRef, useState } from 'react';

export function useDelayedSkeleton(loading: boolean, showAfterMs = 150, minVisibleMs = 300): boolean {
  const [visible, setVisible] = useState(false);
  const shownAt = useRef<number | null>(null);

  useEffect(() => {
    if (loading) {
      const timer = window.setTimeout(() => {
        shownAt.current = Date.now();
        setVisible(true);
      }, showAfterMs);
      return () => {
        window.clearTimeout(timer);
      };
    }
    if (shownAt.current === null) {
      setVisible(false);
      return undefined;
    }
    const remaining = Math.max(0, minVisibleMs - (Date.now() - shownAt.current));
    const timer = window.setTimeout(() => {
      shownAt.current = null;
      setVisible(false);
    }, remaining);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loading, showAfterMs, minVisibleMs]);

  return visible;
}
