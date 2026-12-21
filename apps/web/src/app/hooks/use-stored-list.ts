/**
 * useStoredList
 *
 * A list of strings kept in component state and mirrored to localStorage, for
 * per-browser sidebar conveniences (open submenus, pinned entries, #4551).
 * Every access is guarded: storage can be unavailable (private window, blocked
 * site data) and the menu must still work from its defaults. Nothing is written
 * until the first update, so an untouched list keeps following its defaults.
 *
 * @module app/hooks
 */
import { useCallback, useEffect, useRef, useState } from 'react';

function read(key: string): string[] | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : null;
  } catch {
    return null;
  }
}

export function useStoredList(
  key: string,
  defaults: readonly string[]
): [string[], (update: (current: string[]) => string[]) => void] {
  const [list, setList] = useState<string[]>(() => read(key) ?? [...defaults]);
  const touched = useRef(false);
  // Written from an effect, not inside the state updater: React may run an
  // updater twice and expects it to have no side effects.
  useEffect(() => {
    if (!touched.current) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(list));
    } catch {
      // Not persisting is acceptable; the in-memory list still applies.
    }
  }, [key, list]);
  const update = useCallback((fn: (current: string[]) => string[]) => {
    touched.current = true;
    setList(fn);
  }, []);
  return [list, update];
}
