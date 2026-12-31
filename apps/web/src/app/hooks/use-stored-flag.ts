/**
 * useStoredFlag
 *
 * One on/off choice kept in component state and mirrored to localStorage (the
 * folded sidebar, #4725). Guarded like `useStoredList`: storage can be
 * unavailable, and the flag then lives only in memory. Off until it is set.
 *
 * @module app/hooks
 */
import { useCallback, useState } from 'react';

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

export function useStoredFlag(key: string): [boolean, (next: boolean) => void] {
  const [flag, setFlag] = useState(() => read(key));
  const update = useCallback(
    (next: boolean): void => {
      setFlag(next);
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        // Not persisting is acceptable; the in-memory flag still applies.
      }
    },
    [key]
  );
  return [flag, update];
}
