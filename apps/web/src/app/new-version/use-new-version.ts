/**
 * When to show the "new version" bar (#4466)
 *
 * The bar pushes the page down, so it must not appear under a moving cursor. It
 * waits for a quiet moment: a page change, a return to the tab, or ten seconds
 * without a click, a key or a scroll.
 *
 * @module app/new-version
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  getNewerBuild,
  subscribeToNewerBuild,
  watchPublishedBuild,
  type PublishedBuild,
} from './published-build';
import { hasUnsavedChanges } from './full-reload';

export const QUIET_MS = 10_000;
const POLL_MS = 500;
export const DISMISSED_BUILD_KEY = 'ol.dismissedBuildId';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_BUILD_KEY);
  } catch {
    return null;
  }
}

export function useNewVersion(pathname: string): {
  build: PublishedBuild | null;
  dismiss: () => void;
} {
  const newer = useSyncExternalStore(subscribeToNewerBuild, getNewerBuild);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [revealed, setRevealed] = useState(false);
  const lastActivity = useRef(0);
  const pending = newer !== null && newer.buildId !== dismissed;

  useEffect(watchPublishedBuild, []);

  useEffect(() => {
    const active = (): void => {
      lastActivity.current = Date.now();
    };
    const returned = (): void => {
      lastActivity.current = 0;
    };
    const options = { capture: true, passive: true };
    ACTIVITY.forEach((type) => {
      window.addEventListener(type, active, options);
    });
    document.addEventListener('visibilitychange', returned);
    return () => {
      ACTIVITY.forEach((type) => {
        window.removeEventListener(type, active, options);
      });
      document.removeEventListener('visibilitychange', returned);
    };
  }, []);

  useEffect(() => {
    lastActivity.current = 0;
  }, [pathname]);

  useEffect(() => {
    if (!pending) {
      setRevealed(false);
      return undefined;
    }
    if (revealed) return undefined;
    const revealWhenQuiet = (): void => {
      if (Date.now() - lastActivity.current >= QUIET_MS) setRevealed(true);
    };
    revealWhenQuiet();
    const timer = window.setInterval(revealWhenQuiet, POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [pending, revealed, pathname]);

  const dismiss = useCallback((): void => {
    if (!newer) return;
    setDismissed(newer.buildId);
    try {
      window.localStorage.setItem(DISMISSED_BUILD_KEY, newer.buildId);
    } catch {
      // Storage blocked: it stays closed until this page is loaded again.
    }
  }, [newer]);

  return { build: pending && revealed ? newer : null, dismiss };
}

/** Whether the page holds unsaved work, re-read after the operator does something. */
export function useUnsavedChanges(enabled: boolean, pathname: string): boolean {
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    if (!enabled) return undefined;
    let timer = 0;
    const read = (): void => {
      window.clearTimeout(timer);
      // After React has rendered the change and the form re-armed its guard.
      timer = window.setTimeout(() => {
        setUnsaved(hasUnsavedChanges());
      }, 100);
    };
    read();
    const events = ['input', 'change', 'click'] as const;
    events.forEach((type) => {
      document.addEventListener(type, read);
    });
    return () => {
      window.clearTimeout(timer);
      events.forEach((type) => {
        document.removeEventListener(type, read);
      });
    };
  }, [enabled, pathname]);
  return unsaved;
}
