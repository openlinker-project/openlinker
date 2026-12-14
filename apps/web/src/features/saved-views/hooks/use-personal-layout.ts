/**
 * usePersonalLayout
 *
 * The operator's own column layout for one list (#4557). A per-person display
 * preference, so it lives in localStorage keyed by user and list rather than on
 * a view, the way the old pinned-views strip was kept. Every access is
 * guarded: storage may be unavailable or hold a value an older build wrote, and
 * the list must still render, from the suggested layout.
 *
 * `null` means "no layout of my own": the caller shows the suggested one.
 *
 * @module apps/web/src/features/saved-views/hooks
 */
import { useCallback, useState } from 'react';
import { useSession } from '../../../shared/auth/use-session';
import { sanitizeLayout, type FieldLayout } from '../lib/field-layout';

export const personalLayoutKey = (userId: string, pageKey: string): string =>
  `ol.saved-views.layout.${userId}.${pageKey}`;

export function readPersonalLayout(key: string, knownIds: ReadonlySet<string>): FieldLayout | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? sanitizeLayout(JSON.parse(raw), knownIds) : null;
  } catch {
    return null;
  }
}

function write(key: string, layout: FieldLayout | null): void {
  try {
    if (layout) window.localStorage.setItem(key, JSON.stringify(layout));
    else window.localStorage.removeItem(key);
  } catch {
    // Not persisting a display preference is acceptable; the in-memory layout still applies.
  }
}

export interface UsePersonalLayoutResult {
  layout: FieldLayout | null;
  setLayout: (layout: FieldLayout | null) => void;
}

export function usePersonalLayout(pageKey: string, knownIds: ReadonlySet<string>): UsePersonalLayoutResult {
  const { session } = useSession();
  // Before the session hydrates there is no user yet; the key changes once it does, and the layout is re-read.
  const key = personalLayoutKey(session.user?.id ?? 'anonymous', pageKey);
  const [state, setState] = useState(() => ({ key, layout: readPersonalLayout(key, knownIds) }));
  const current = state.key === key ? state : { key, layout: readPersonalLayout(key, knownIds) };
  if (current !== state) setState(current);

  const setLayout = useCallback(
    (layout: FieldLayout | null) => {
      setState({ key, layout });
      write(key, layout);
    },
    [key],
  );
  return { layout: current.layout, setLayout };
}
