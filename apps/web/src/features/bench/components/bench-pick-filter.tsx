/**
 * One choice that narrows the queue: a person (#4346) or a sales space (#4667)
 *
 * A button with what is chosen, a clear control and a popover with a search and
 * the count of parcels behind each choice. Keyboard: arrows move, Enter picks,
 * Esc closes.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

import { BenchIcon } from './bench-icons';

export interface BenchPickOption {
  readonly id: string;
  readonly name: string;
  readonly hint?: string;
  readonly mark: ReactNode;
  readonly count: ReactNode;
}

export interface BenchPickFilterProps {
  readonly value: string | null;
  readonly onChange: (id: string | null) => void;
  readonly options: readonly BenchPickOption[];
  /** Parcels with nothing chosen. */
  readonly total: ReactNode;
  readonly allMark: ReactNode;
  readonly copy: {
    readonly everyone: string;
    readonly everyoneHint: string;
    readonly showEveryone: string;
    readonly search: string;
    readonly list: string;
    readonly none: string;
  };
  readonly testId: string;
}

export function BenchPickFilter({
  value,
  onChange,
  options,
  total,
  allMark,
  copy,
  testId,
}: BenchPickFilterProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [highlight, setHighlight] = useState(0);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent): void => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const list = options.filter((o) => text === '' || o.name.toLowerCase().includes(text.toLowerCase()));
  const selected = options.find((o) => o.id === value);
  const pick = (id: string | null): void => {
    onChange(id);
    setOpen(false);
    setText('');
  };

  return (
    <div className="bench-pf" ref={ref} data-testid={testId}>
      <button
        type="button"
        className="bench-pf__btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        {selected === undefined ? (
          <>
            {allMark}
            <span>{copy.everyone}</span>
          </>
        ) : (
          <>
            {selected.mark}
            <span>{selected.name}</span>
          </>
        )}
        <BenchIcon.Chevron size={13} />
      </button>
      {selected === undefined ? null : (
        <button
          type="button"
          className="bench-pf__clear"
          onClick={() => {
            pick(null);
          }}
          aria-label={copy.showEveryone}
        >
          <BenchIcon.X size={13} />
        </button>
      )}
      {open ? (
        <div className="bench-pf__pop">
          <label className="bench-qsearch">
            <BenchIcon.Search size={14} />
            <input
              autoFocus
              value={text}
              placeholder={copy.search}
              aria-label={copy.search}
              onChange={(event) => {
                setText(event.target.value);
                setHighlight(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setHighlight((h) => Math.min(h + 1, list.length));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setHighlight((h) => Math.max(h - 1, 0));
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  pick(highlight === 0 ? null : (list[highlight - 1]?.id ?? null));
                } else if (event.key === 'Escape') {
                  setOpen(false);
                }
              }}
            />
          </label>
          <ul role="listbox" aria-label={copy.list}>
            <li
              role="option"
              aria-selected={value === null}
              className={highlight === 0 ? 'is-hi' : undefined}
              onMouseEnter={() => {
                setHighlight(0);
              }}
              onClick={() => {
                pick(null);
              }}
            >
              <span className="bench-pf__av bench-pf__av--all">{allMark}</span>
              <span>
                <b>{copy.everyone}</b>
                <small>{copy.everyoneHint}</small>
              </span>
              <em>{total}</em>
            </li>
            {list.map((option, index) => (
              <li
                key={option.id}
                role="option"
                aria-selected={value === option.id}
                className={highlight === index + 1 ? 'is-hi' : undefined}
                onMouseEnter={() => {
                  setHighlight(index + 1);
                }}
                onClick={() => {
                  pick(option.id);
                }}
              >
                {option.mark}
                <span>
                  <b>{option.name}</b>
                  {option.hint === undefined ? null : <small>{option.hint}</small>}
                </span>
                <em>{option.count}</em>
              </li>
            ))}
            {list.length === 0 ? <li className="bench-pf__none">{copy.none}</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
