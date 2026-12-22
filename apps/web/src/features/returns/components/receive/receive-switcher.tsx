/**
 * Receive screen - the parcel switcher (#4624 E3)
 *
 * The only thing above the work: the open parcel, its place in the queue, and a
 * searchable list of the parcels waiting. Ported 1:1 from the RMA v2 mockup.
 *
 * @module apps/web/src/features/returns/components/receive
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import type { ReturnReceiveView } from '../../api/return-receive.api';
import { parcelTitle } from '../../lib/receive-parcel';
import { Chevron, Thumb } from './receive-shared';

export function ReceiveSwitcher({
  queue,
  current,
  onPick,
  onUnknown,
}: {
  queue: readonly ReturnReceiveView[];
  current: ReturnReceiveView | null;
  onPick: (returnId: string) => void;
  onUnknown: () => void;
}): ReactElement {
  const copy = useMessages('return-receive');
  const plural = usePlural();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    search.current?.focus();
    const close = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const idx = current ? queue.findIndex((p) => p.returnId === current.returnId) : -1;
  const needle = q.toLocaleLowerCase();
  const list = queue.filter((p) =>
    `${p.displayNumber} ${parcelTitle(p, copy.switcher, plural)} ${p.buyerName ?? ''}`
      .toLocaleLowerCase()
      .includes(needle)
  );
  const pick = (p: ReturnReceiveView): void => {
    setOpen(false);
    setQ('');
    onPick(p.returnId);
  };
  const step = (d: number): void => {
    const n = queue[idx + d];
    if (n) pick(n);
  };

  return (
    <div className="rv-sw" ref={box}>
      <button
        type="button"
        className="rv-sw__nav"
        aria-label={copy.switcher.prev}
        disabled={idx <= 0}
        onClick={() => step(-1)}
      >
        <Chevron dir="left" />
      </button>
      <button
        type="button"
        className="rv-sw__pick"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {current ? (
          <>
            <span className="rv-mono">#{current.displayNumber}</span>
            <b>{parcelTitle(current, copy.switcher, plural)}</b>
            <span className="rv-sw__pos">
              {interpolate(copy.switcher.position, { n: idx + 1, total: queue.length })}
            </span>
          </>
        ) : (
          <>
            <b>{copy.switcher.pick}</b>
            <span className="rv-sw__pos">
              {plural(queue.length, copy.switcher.waiting, { count: queue.length })}
            </span>
          </>
        )}
        <Chevron dir="down" />
      </button>
      <button
        type="button"
        className="rv-sw__nav"
        aria-label={copy.switcher.next}
        disabled={idx < 0 ? queue.length === 0 : idx >= queue.length - 1}
        onClick={() => step(1)}
      >
        <Chevron dir="right" />
      </button>
      {open && (
        <div className="rv-pop" role="dialog" aria-label={copy.switcher.listLabel}>
          <input
            ref={search}
            className="rv-pop__search"
            placeholder={copy.switcher.search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && list[0]) pick(list[0]);
            }}
          />
          <ul className="rv-pop__list">
            {list.map((p) => (
              <li key={p.returnId}>
                <button
                  type="button"
                  className="rv-pop__row"
                  aria-current={p.returnId === current?.returnId || undefined}
                  onClick={() => pick(p)}
                >
                  <Thumb src={p.lines[0]?.imageUrl} size={36} />
                  <span className="rv-pop__text">
                    <b>{parcelTitle(p, copy.switcher, plural)}</b>
                    <small>
                      <span className="rv-mono">#{p.displayNumber}</span>
                      {p.buyerName ? <span>{p.buyerName}</span> : null}
                    </small>
                  </span>
                  <span className="rv-pop__note">
                    {p.waybill
                      ? interpolate(copy.switcher.waybill, { waybill: p.waybill })
                      : copy.switcher.noWaybill}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.length === 0 && <p className="rv-pop__empty">{copy.switcher.empty}</p>}
          <button
            type="button"
            className="rv-pop__foot"
            onClick={() => {
              setOpen(false);
              onUnknown();
            }}
          >
            {copy.switcher.unknown}
          </button>
        </div>
      )}
    </div>
  );
}
