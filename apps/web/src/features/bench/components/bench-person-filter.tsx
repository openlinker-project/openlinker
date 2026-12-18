/**
 * Narrow the Assigned tab to one person (#4346, staff only)
 *
 * A button with the chosen person, a clear control and a popover listing the
 * roster with each person's assigned-parcel count. Keyboard: arrows move, Enter
 * picks, Esc closes. Shows the role only: the mockup's "stanowisko 1" sub-label
 * has no backing, since ADR-071 gives the bench no station principal.
 *
 * Mounted for staff only, so its roster read is never made for a packer.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { usePackersQuery } from '../../users';
import { BenchIcon } from './bench-icons';

export interface BenchPersonFilterProps {
  readonly value: string | null;
  readonly onChange: (userId: string | null) => void;
  /** Assigned parcels per user id. */
  readonly counts: Readonly<Record<string, number>>;
}

export function initialsOf(username: string): string {
  const parts = username.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function BenchPersonFilter({ value, onChange, counts }: BenchPersonFilterProps): ReactElement {
  const copy = useMessages('bench').queue.person;
  const roster = usePackersQuery().data?.packers ?? [];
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

  const list = roster.filter((p) => text === '' || p.username.toLowerCase().includes(text.toLowerCase()));
  const selected = roster.find((p) => p.id === value);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const pick = (id: string | null): void => {
    onChange(id);
    setOpen(false);
    setText('');
  };

  return (
    <div className="bench-pf" ref={ref} data-testid="bench-person-filter">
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
            <BenchIcon.User size={14} />
            <span>{copy.everyone}</span>
          </>
        ) : (
          <>
            <span className="bench-pf__av">{initialsOf(selected.username)}</span>
            <span>{selected.username}</span>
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
              <span className="bench-pf__av bench-pf__av--all">
                <BenchIcon.User size={13} />
              </span>
              <span>
                <b>{copy.everyone}</b>
                <small>{copy.everyoneHint}</small>
              </span>
              <em>{total}</em>
            </li>
            {list.map((person, index) => (
              <li
                key={person.id}
                role="option"
                aria-selected={value === person.id}
                className={highlight === index + 1 ? 'is-hi' : undefined}
                onMouseEnter={() => {
                  setHighlight(index + 1);
                }}
                onClick={() => {
                  pick(person.id);
                }}
              >
                <span className="bench-pf__av">{initialsOf(person.username)}</span>
                <span>
                  <b>{person.username}</b>
                  <small>{copy.role}</small>
                </span>
                <em>{counts[person.id] ?? 0}</em>
              </li>
            ))}
            {list.length === 0 ? <li className="bench-pf__none">{copy.none}</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
