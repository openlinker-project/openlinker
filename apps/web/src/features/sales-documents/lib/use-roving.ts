/**
 * useRoving (#4437)
 *
 * Roving focus for a radio group whose options are not a `Seg`: one tab stop, arrows (and Home /
 * End) move both the choice and the focus, as the ARIA radiogroup pattern asks. Options carry
 * `data-v` so the hook can focus the one it moved to.
 *
 * @module features/sales-documents/lib
 */
import { useRef, type KeyboardEvent, type RefObject } from 'react';

export interface Roving<V extends string> {
  ref: RefObject<HTMLDivElement | null>;
  onKeyDown: (event: KeyboardEvent) => void;
  /** The option's tabIndex: the chosen one (or the first, when nothing is chosen) is the stop. */
  tab: (value: V) => 0 | -1;
}

export function useRoving<V extends string>(values: readonly V[], value: V | '', onChange: (v: V) => void): Roving<V> {
  const ref = useRef<HTMLDivElement | null>(null);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!values.length) return;
    const at = values.indexOf(value as V);
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const next =
      event.key in step
        ? values[(Math.max(at, 0) + step[event.key] + values.length) % values.length]
        : event.key === 'Home'
          ? values[0]
          : event.key === 'End'
            ? values[values.length - 1]
            : null;
    if (next === null) return;
    event.preventDefault();
    onChange(next);
    ref.current?.querySelector<HTMLElement>(`[data-v="${CSS.escape(next)}"]`)?.focus();
  };
  const tab = (v: V): 0 | -1 => (v === value || (!values.includes(value as V) && v === values[0]) ? 0 : -1);
  return { ref, onKeyDown, tab };
}
