/**
 * One parcel in the queue (#4345)
 *
 * Leads with what the packer recognises: the goods (photo and first item), then
 * the order and buyer, then the deadline on the right. The whole row is the open
 * control; actions sit behind one menu so they cannot be hit by a thumb aiming
 * at the row. State is words as well as colour.
 *
 * @module apps/web/src/features/bench/components
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

import { interpolate, useMessages, usePlural, type Messages, type ResolvedCopy } from '../../../shared/i18n';
import type { BenchWork } from '../api/bench-work.types';
import {
  describeQueueDeadline,
  type QueueDeadline,
  type QueueRelative,
} from '../lib/bench-queue-deadline';
import { expediteActionFor } from '../lib/bench-work-presentation';
import { BenchChannelChip } from './bench-channel-chip';
import { BenchIcon } from './bench-icons';
import { BenchThumb } from './bench-thumb';
import { OrderNumber } from '../../orders';

type QueueCopy = ResolvedCopy<Messages['bench']>['queue'];

export function formatQueueRelative(relative: QueueRelative, copy: QueueCopy['deadline']): string {
  switch (relative.kind) {
    case 'none':
      return copy.none;
    case 'tomorrow':
      return copy.tomorrow;
    case 'date':
      return relative.date.toLocaleDateString();
    case 'in':
      if (relative.hours === 0) return interpolate(copy.inMinutes, { m: relative.minutes });
      return relative.minutes === 0
        ? interpolate(copy.inHours, { h: relative.hours })
        : interpolate(copy.inHoursMinutes, { h: relative.hours, m: relative.minutes });
    case 'late':
      // Past two days an hour count stops being readable ("581 h").
      if (relative.hours >= 48) {
        return interpolate(copy.lateDays, { d: Math.floor(relative.hours / 24) });
      }
      return relative.hours === 0
        ? interpolate(copy.lateMinutes, { m: relative.minutes })
        : interpolate(copy.lateHours, { h: relative.hours });
  }
}

/** One short answer to "when": the queue has room for one, the rest is in the row's tooltip. */
function formatQueueDue(due: QueueDeadline, copy: QueueCopy['deadline']): string {
  const { relative, tone, at } = due;
  if (relative.kind === 'late') {
    if (relative.hours >= 48) return interpolate(copy.agoDays, { d: Math.floor(relative.hours / 24) });
    return relative.hours === 0
      ? interpolate(copy.agoMinutes, { m: relative.minutes })
      : interpolate(copy.agoHours, { h: relative.hours });
  }
  return relative.kind === 'in' && tone !== 'soon' ? at : formatQueueRelative(relative, copy);
}

interface QueueMenuProps {
  readonly items: readonly { readonly label: string; readonly run: () => void }[];
  readonly label: string;
}

function QueueMenu({ items, label }: QueueMenuProps): ReactElement | null {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return undefined;
    // Portalled and fixed: the next row paints over anything left inside this one, and
    // a rail that scrolls would clip it. Flips above the button near the bottom edge.
    const rect = trigger.current?.getBoundingClientRect();
    if (rect !== undefined) {
      // Portalled content sits under the text-size zoom like the rest of the page, so
      // the screen-pixel rect is divided by it to land where the button is.
      const zoom =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1;
      const needed = items.length * 34 + 16;
      const flip = window.innerHeight - rect.bottom < needed * zoom && rect.top > needed * zoom;
      setPlace({
        right: (window.innerWidth - rect.right) / zoom,
        ...(flip
          ? { bottom: (window.innerHeight - rect.top) / zoom + 4 }
          : { top: rect.bottom / zoom + 4 }),
      });
    }
    const close = (): void => {
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, items.length]);
  if (items.length === 0) return null;
  return (
    <span className="bench-qmenu">
      <button
        ref={trigger}
        type="button"
        className="bench-qmore"
        aria-label={label}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        <BenchIcon.More size={16} />
      </button>
      {open
        ? createPortal(
            <span className="bench-qmenu__pop" role="menu" style={place}>
              {items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpen(false);
                    item.run();
                  }}
                >
                  {item.label}
                </button>
              ))}
            </span>,
            document.body
          )
        : null}
    </span>
  );
}

export interface BenchQueueRowProps {
  readonly work: BenchWork;
  readonly now: Date;
  /** This parcel is the one on the stage. */
  readonly active?: boolean;
  /** "Open · 3/6" / "Closed" / "Done", only for the active row. */
  readonly openLabel?: string | null;
  readonly canClaim: boolean;
  readonly canExpedite: boolean;
  readonly claiming?: boolean;
  readonly expediting?: boolean;
  /** A held or cancelled row: muted, with its reason in place of the deadline. */
  readonly muted?: boolean;
  /** Staff only: who this parcel is assigned to (#4346). */
  readonly assignee?: { readonly name: string; readonly initials: string } | null;
  readonly onOpen?: (workId: string) => void;
  readonly onClaim?: (work: BenchWork) => void;
  readonly onExpedite?: (work: BenchWork, action: 'expedite' | 'release_expedite') => void;
}

export function BenchQueueRow({
  work,
  now,
  active = false,
  openLabel = null,
  canClaim,
  canExpedite,
  claiming = false,
  expediting = false,
  muted = false,
  assignee = null,
  onOpen,
  onClaim,
  onExpedite,
}: BenchQueueRowProps): ReactElement {
  const copy = useMessages('bench').queue;
  const plural = usePlural();
  const due: QueueDeadline = describeQueueDeadline(work.dispatchByAt, now);
  const first = work.items[0];
  // A single-product line with more than one unit reads "Kawa 250 g ×3": the quantity is part of what the packer recognises.
  const goods =
    first?.name === undefined || first.name === null
      ? interpolate(copy.row.units, { n: work.unitsToVerify })
      : first.quantity > 1
        ? `${first.name} ×${String(first.quantity)}`
        : first.name;
  const more = Math.max(0, work.lineCount - 1);
  const locked = !work.claimable && work.assignmentState === 'assigned-other';
  const expedited = work.expeditedAt !== null;
  const expediteAction = expediteActionFor(work);
  const showClaim = canClaim && work.assignmentState === 'unassigned' && !muted;
  const menu: { label: string; run: () => void }[] = [];
  if (showClaim && onClaim !== undefined && !claiming) {
    menu.push({ label: copy.row.claim, run: () => onClaim(work) });
  }
  if (canExpedite && expediteAction !== null && onExpedite !== undefined && !expediting && !muted) {
    menu.push({
      label: expediteAction === 'expedite' ? copy.row.expedite : copy.row.releaseExpedite,
      run: () => onExpedite(work, expediteAction),
    });
  }

  const flags: ReactElement[] = [];
  if ((work.giftUnits ?? 0) > 0 || work.isGiftOrder === true) {
    flags.push(<BenchIcon.Gift key="g" size={13} aria-label={copy.row.gift} />);
  }
  if (work.hasBuyerNote) {
    flags.push(
      <BenchIcon.Note key="n" size={13} aria-label={copy.row.note} data-testid="bench-work-row-buyer-note" />
    );
  }
  if (work.parcelTotal > 1) {
    flags.push(
      <span key="p" className="bench-qflag">
        {interpolate(copy.row.parcel, { n: work.parcelIndex, total: work.parcelTotal })}
      </span>
    );
  }

  const cancelled = work.state === 'cancelled';
  return (
    <div
      className={[
        'bench-qr',
        active ? 'is-open' : '',
        locked ? 'is-locked' : '',
        muted ? 'is-muted' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid="bench-work-row"
      data-work-id={work.workId}
      data-assignment-state={work.assignmentState}
      title={first?.name ?? undefined}
    >
      {active ? <i className="bench-qr__bar" aria-hidden="true" /> : null}
      {muted || onOpen === undefined ? null : (
        <button
          type="button"
          className="bench-qrow__hit"
          disabled={locked}
          aria-current={active ? 'true' : undefined}
          aria-label={interpolate(copy.row.openAria, {
            reference: work.orderReference,
            goods,
          })}
          onClick={() => {
            onOpen(work.workId);
          }}
        />
      )}
      <span className="bench-qr__thumb">
        <BenchThumb
          className="bench-qr__plinth"
          imageUrl={first?.imageUrl ?? null}
          name={first?.name ?? null}
        />
        {more > 0 ? (
          <>
            <b title={plural(more, copy.row.more)} aria-hidden="true">
              +{more}
            </b>
            <span className="sr-only">{plural(more, copy.row.more)}</span>
          </>
        ) : null}
        {assignee === null ? null : (
          <i
            className="bench-qr__who"
            title={interpolate(copy.row.assignedTo, { name: assignee.name })}
            aria-label={interpolate(copy.row.assignedTo, { name: assignee.name })}
          >
            {assignee.initials}
          </i>
        )}
      </span>
      <span className="bench-qr__body">
        <span className="bench-qr__1">
          <b>{goods}</b>
        </span>
        <span className="bench-qr__2">
          <OrderNumber value={work.orderReference} />
          {work.buyerName === null ? null : <span>{work.buyerName}</span>}
          <QueueMenu items={menu} label={copy.row.menu} />
        </span>
        <span className="bench-qr__3">
          {muted ? (
            <span className={`bench-qflag${cancelled ? '' : ' is-warn'}`}>
              {cancelled ? <BenchIcon.Cancel size={12} /> : <BenchIcon.Pause size={12} />}
              {cancelled
                ? copy.hold.cancelled
                : (copy.hold.reasons as Readonly<Record<string, string>>)[work.holdReason ?? ''] ??
                  copy.hold.generic}
            </span>
          ) : (
            <>
              {active && openLabel !== null ? <b className="bench-qr__open">{openLabel}</b> : null}
              {work.channel == null ? null : <BenchChannelChip channel={work.channel} />}
              {locked ? (
                <span className="bench-qflag" title={copy.row.locked}>
                  <BenchIcon.Lock size={12} />
                </span>
              ) : null}
              {flags}
            </>
          )}
        </span>
      </span>
      <span className={`bench-qr__due is-${muted ? 'none' : due.tone}`}>
        {muted ? null : (
          <b title={due.at === '' ? undefined : `${due.at}, ${formatQueueRelative(due.relative, copy.deadline)}`}>
            {expedited ? (
              <span className="bench-qr__pin" title={copy.row.pin}>
                <BenchIcon.Bolt size={11} />
              </span>
            ) : null}
            {due.tone === 'late' ? <BenchIcon.Alert size={11} /> : null}
            {formatQueueDue(due, copy.deadline)}
          </b>
        )}
        {muted ? <small>{cancelled ? copy.hold.cancelledTag : copy.hold.heldTag}</small> : null}
      </span>
    </div>
  );
}
