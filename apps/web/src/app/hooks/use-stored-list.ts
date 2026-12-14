/**
 * useStoredList
 *
 * A list of strings kept in component state and mirrored to localStorage, for
 * per-browser sidebar conveniences (open submenus, pinned entries, #4551).
 * Every access is guarded: storage can be unavailable (private window, blocked
 * site data) and the menu must still work from its defaults. An update made by
 * the app rather than the user passes `persist: false`, so it is not written
 * back as if it were the user's choice.
 *
 * @module app/hooks
 */
import { useCallback, useState } from 'react';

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
): [string[], (update: (current: string[]) => string[], options?: { persist?: boolean }) => void] {
  const [list, setList] = useState<string[]>(() => read(key) ?? [...defaults]);
  const update = useCallback(
    (fn: (current: string[]) => string[], { persist = true }: { persist?: boolean } = {}) => {
      setList((current) => {
        const next = fn(current);
        if (!persist) return next;
        try {
          window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // Not persisting is acceptable; the in-memory list still applies.
        }
        return next;
      });
    },
    [key]
  );
  return [list, update];
}
