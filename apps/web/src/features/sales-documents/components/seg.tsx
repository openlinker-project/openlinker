/**
 * Seg
 *
 * A small segmented radio group: two to four short options on one line. Arrow keys move the choice,
 * as a native radio group does, and only the chosen option is a tab stop.
 *
 * @module features/sales-documents/components
 */
import { useRef, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

export interface SegProps<V extends string> {
  value: V;
  onChange: (value: V) => void;
  options: readonly (readonly [V, ReactNode])[];
  /** Accessible name of the group. */
  label: string;
}

export function Seg<V extends string>({ value, onChange, options, label }: SegProps<V>): ReactElement {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const checkedIndex = options.findIndex(([v]) => v === value);
  // With nothing chosen the first option takes the tab stop, or the group is unreachable.
  const tabStop = checkedIndex === -1 ? 0 : checkedIndex;

  const move = (event: KeyboardEvent<HTMLSpanElement>): void => {
    const last = options.length - 1;
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: number;
    if (event.key in step) next = (tabStop + step[event.key] + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    onChange(options[next][0]);
    buttons.current[next]?.focus();
  };

  return (
    <span
      className="sd-seg"
      role="radiogroup"
      aria-label={label}
      style={{ '--n': options.length } as CSSProperties}
      onKeyDown={move}
    >
      {options.map(([v, text], index) => (
        <button
          key={v}
          ref={(node) => {
            buttons.current[index] = node;
          }}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={index === tabStop ? 0 : -1}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </span>
  );
}
