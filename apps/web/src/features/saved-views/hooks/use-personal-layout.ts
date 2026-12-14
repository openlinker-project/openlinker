/**
 * usePersonalLayout
 *
 * The operator's own column layout for one view of one list (#4557). A
 * per-person display preference, so it lives in localStorage keyed by user,
 * list and view rather than on the view itself. Switching views shows that
 * view's own layout, or its suggested one. Every access is guarded: storage may
 * be unavailable or hold a value an older build wrote, and the list must still
 * render, from the suggested layout.
 *
 * The stored value also records which fields the list had when it was saved,
 * so a field a registry gains later is appended instead of staying hidden.
 *
 * `null` means "no layout of my own": the caller shows the suggested one.
 *
 * @module apps/web/src/features/saved-views/hooks
 */
import { useCallback, useState } from 'react';
import { useSession } from '../../../shared/auth/use-session';
import { appendNewFields, sanitizeLayout, type FieldLayout } from '../lib/field-layout';

export const personalLayoutKey = (userId: string, pageKey: string, viewId: string): string =>
  `ol.saved-views.layout.${userId}.${pageKey}.${viewId}`;

/** Where builds before the per-view layout kept one layout for the whole list. */
export const legacyPersonalLayoutKey = (userId: string, pageKey: string): string =>
  `ol.saved-views.layout.${userId}.${pageKey}`;

export interface LayoutFieldIds {
  /** Every field the list has now. */
  known: ReadonlySet<string>;
  /** The fields a list shows before anyone changes it, in registry order. */
  defaultVisible: readonly string[];
}

interface StoredLayout {
  layout: FieldLayout;
  known: string[];
}

const isString = (value: unknown): value is string => typeof value === 'string';

function parseStored(value: unknown, ids: LayoutFieldIds): FieldLayout | null {
  // A bare array is the shape older builds wrote: no field ids were recorded, so nothing is appended to it.
  if (Array.isArray(value)) return sanitizeLayout(value, ids.known);
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Partial<Record<keyof StoredLayout, unknown>>;
  const layout = sanitizeLayout(record.layout, ids.known);
  if (!layout) return null;
  return Array.isArray(record.known)
    ? appendNewFields(layout, new Set(record.known.filter(isString)), ids.defaultVisible)
    : layout;
}

/**
 * Reads the stored layout at `key`. With a `legacyKey`, a value found only
 * there is moved to `key` once (the per-list layout becomes the default
 * view's layout).
 */
export function readPersonalLayout(key: string, ids: LayoutFieldIds, legacyKey: string | null = null): FieldLayout | null {
  try {
    let raw = window.localStorage.getItem(key);
    if (raw === null && legacyKey) {
      raw = window.localStorage.getItem(legacyKey);
      if (raw !== null) {
        window.localStorage.setItem(key, raw);
        window.localStorage.removeItem(legacyKey);
      }
    }
    return raw ? parseStored(JSON.parse(raw), ids) : null;
  } catch {
    return null;
  }
}

export function writePersonalLayout(key: string, layout: FieldLayout | null, known: ReadonlySet<string>): void {
  try {
    if (layout) {
      const stored: StoredLayout = { layout, known: [...known] };
      window.localStorage.setItem(key, JSON.stringify(stored));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Not persisting a display preference is acceptable; the in-memory layout still applies.
  }
}

/** Copies the stored value at `from` to `to` as it is; nothing stored means nothing to copy. */
export function copyPersonalLayout(from: string, to: string): void {
  try {
    const raw = window.localStorage.getItem(from);
    if (raw !== null) window.localStorage.setItem(to, raw);
  } catch {
    // The copy just opens with the suggested layout.
  }
}

export function removePersonalLayout(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // A leftover key for a deleted view is harmless.
  }
}

export interface UsePersonalLayoutOptions {
  pageKey: string;
  viewId: string;
  ids: LayoutFieldIds;
  /** Move a layout stored under the old per-list key to this view (true for the default view once views load). */
  migrateLegacy: boolean;
}

export interface UsePersonalLayoutResult {
  layout: FieldLayout | null;
  setLayout: (layout: FieldLayout | null) => void;
  /** Stores `layout` as another view's own layout (a view saved from the current screen). */
  copyTo: (viewId: string, layout: FieldLayout) => void;
  /** Gives `toViewId` the layout stored for `fromViewId` (a duplicated view). */
  copyView: (fromViewId: string, toViewId: string) => void;
  /** Drops the layout stored for a deleted view. */
  forget: (viewId: string) => void;
}

export function usePersonalLayout({ pageKey, viewId, ids, migrateLegacy }: UsePersonalLayoutOptions): UsePersonalLayoutResult {
  const { session } = useSession();
  // Before the session hydrates there is no user yet; the key changes once it does, and the layout is re-read.
  const userId = session.user?.id ?? 'anonymous';
  const key = personalLayoutKey(userId, pageKey, viewId);
  const legacyKey = migrateLegacy ? legacyPersonalLayoutKey(userId, pageKey) : null;
  const cacheKey = `${key}|${legacyKey ?? ''}`;
  const [state, setState] = useState(() => ({ cacheKey, layout: readPersonalLayout(key, ids, legacyKey) }));
  const current = state.cacheKey === cacheKey ? state : { cacheKey, layout: readPersonalLayout(key, ids, legacyKey) };
  if (current !== state) setState(current);

  const { known } = ids;
  const setLayout = useCallback(
    (layout: FieldLayout | null) => {
      setState({ cacheKey, layout });
      writePersonalLayout(key, layout, known);
    },
    [cacheKey, key, known],
  );
  const copyTo = useCallback(
    (target: string, layout: FieldLayout) => writePersonalLayout(personalLayoutKey(userId, pageKey, target), layout, known),
    [userId, pageKey, known],
  );
  const copyView = useCallback(
    (from: string, to: string) => copyPersonalLayout(personalLayoutKey(userId, pageKey, from), personalLayoutKey(userId, pageKey, to)),
    [userId, pageKey],
  );
  const forget = useCallback((target: string) => removePersonalLayout(personalLayoutKey(userId, pageKey, target)), [userId, pageKey]);
  return { layout: current.layout, setLayout, copyTo, copyView, forget };
}
