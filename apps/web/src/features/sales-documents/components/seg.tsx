/**
 * Seg
 *
 * A small segmented radio group: two to four short options on one line. Arrow keys move the choice,
 * as a native radio group does, and only the chosen option is a tab stop. Where a choice writes to
 * the server at once, `selectOnArrow={false}` makes arrows move focus only, so a sweep across the
 * group never fires a write per option; Space or Enter then chooses.
 *
 * @module features/sales-documents/components
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

export interface SegProps<V extends string> {
  /** `null` checks nothing, e.g. when the options a control stands for disagree. */
  value: V | null;
  onChange: (value: V) => void;
  options: readonly (readonly [V, ReactNode])[];
  /** Accessible name of the group. */
  label: string;
  /** Arrows move the choice (the radio-group default); `false` moves focus only. */
  selectOnArrow?: boolean;
}

export function Seg<V extends string>({
  value,
  onChange,
  options,
  label,
  selectOnArrow = true,
}: SegProps<V>): ReactElement {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const checkedIndex = options.findIndex(([v]) => v === value);
  // With nothing chosen the first option takes the tab stop, or the group is unreachable.
  const chosenStop = checkedIndex === -1 ? 0 : checkedIndex;
  // Focus without a choice (`selectOnArrow` off) carries the tab stop until the value moves.
  const [focused, setFocused] = useState<{ index: number; for: V | null } | null>(null);
  const tabStop = !selectOnArrow && focused && focused.for === value ? focused.index : chosenStop;

  const move = (event: KeyboardEvent<HTMLSpanElement>): void => {
    const last = options.length - 1;
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: number;
    if (event.key in step) next = (tabStop + step[event.key] + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    if (selectOnArrow) onChange(options[next][0]);
    else setFocused({ index: next, for: value });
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
