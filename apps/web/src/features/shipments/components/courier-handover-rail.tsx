/**
 * Courier handover rail (#831)
 *
 * The left column of "Odbiór kuriera", built like the pack bench's queue: one
 * row per carrier account, the account a seller recognises first, then how
 * many parcels and what state its courier is in, and on the right when the
 * courier comes. Accounts are grouped like a departure board: couriers coming
 * (what needs the operator first, then the soonest), locker drop-offs, and what
 * already left. Two tabs split what is waiting from what went today.
 *
 * @module features/shipments/components
 */
import type { ReactElement, ReactNode } from 'react';
import { BenchIcon } from '../../bench';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { CardFacts } from '../lib/courier-handover-day';
import {
  cardHasProblem,
  daysWaiting,
  LIVE_PICKUP,
  pickupTimeIsOver,
} from '../lib/courier-handover-day';
import { toLocalYmd } from '../lib/pickup-days';

export interface RailAccount {
  key: string;
  carrier: string | null;
  carrierLabel: string;
  connectionName: string;
  facts: CardFacts;
  /** All of the account's parcels left today and nothing waits. */
  done: boolean;
}

export type RailTab = 'waiting' | 'handed';

export interface CourierHandoverRailProps {
  accounts: readonly RailAccount[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  tab: RailTab;
  onTabChange: (tab: RailTab) => void;
  /** How many parcels left today, for the second tab. */
  handedCount: number | null;
  /** What the second tab lists: the handovers, built by the page. */
  handedContent?: ReactNode;
}

type RailState = keyof ReturnType<typeof useMessages<'shipments'>>['courierHandover']['rail']['state'];

function stateOf(a: RailAccount, now: Date): { state: RailState; tone: 'ok' | 'bad' | 'soon' | 'muted' } {
  const f = a.facts;
  if (a.done) return { state: 'done', tone: 'muted' };
  if (f.courierParcels.length === 0) return { state: 'lockers', tone: 'muted' };
  if (cardHasProblem(f, now)) {
    const s = f.pickup?.status;
    return { state: s === 'refused' ? 'refused' : s === 'failed' ? 'failed' : 'missed', tone: 'bad' };
  }
  const p = f.pickup;
  // A failed read is not "no courier": saying so would invite a second booking.
  if (f.unknown) return { state: 'unknown', tone: 'soon' };
  if (!p) return { state: 'none', tone: 'soon' };
  if (p.status === 'confirmed') return { state: 'booked', tone: 'ok' };
  return { state: 'requested', tone: 'soon' };
}

/** When the courier comes, as minutes since midnight of its day; no window sorts last. */
function arrival(a: RailAccount): number {
  const p = a.facts.pickup;
  const w = p?.window;
  if (!p || !w || !LIVE_PICKUP.has(p.status)) return Number.MAX_SAFE_INTEGER;
  const [h, m] = w.from.split(':').map(Number);
  return Date.parse(`${w.date}T00:00:00`) / 60000 + (h ?? 0) * 60 + (m ?? 0);
}

export function CourierHandoverRail(props: CourierHandoverRailProps): ReactElement {
  const t = useMessages('shipments').courierHandover;
  const plural = usePlural();
  const format = useFormat();
  const now = new Date();
  const today = toLocalYmd(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const waitingParcels = props.accounts.reduce(
    (n, a) => n + a.facts.courierParcels.length + a.facts.dropOffParcels.length,
    0
  );
  // A departure board: what needs the operator first, then the soonest courier.
  const courier = props.accounts
    .filter((a) => !a.done && a.facts.courierParcels.length > 0)
    .sort((x, y) => {
      const px = cardHasProblem(x.facts, now) ? 0 : 1;
      const py = cardHasProblem(y.facts, now) ? 0 : 1;
      return px - py || arrival(x) - arrival(y);
    });
  const lockers = props.accounts.filter((a) => !a.done && a.facts.courierParcels.length === 0);
  const done = props.accounts.filter((a) => a.done);

  const row = (a: RailAccount): ReactElement => {
    const { state, tone } = stateOf(a, now);
    const p = a.facts.pickup;
    const w = p && LIVE_PICKUP.has(p.status) ? p.window : null;
    const parcels = a.facts.courierParcels.length + a.facts.dropOffParcels.length;
    const late = p?.status === 'confirmed' && pickupTimeIsOver(p, now);
    const oldest = [...a.facts.courierParcels, ...a.facts.dropOffParcels].reduce(
      (max, s) => Math.max(max, daysWaiting(s.createdAt, now)),
      0
    );
    const open = a.key === props.selectedKey;
    return (
      <li key={a.key}>
        <button
          type="button"
          className={open ? 'courier-row is-open' : 'courier-row'}
          aria-current={open ? 'true' : undefined}
          onClick={() => props.onSelect(a.key)}
        >
          <span className="courier-row__tile" aria-hidden="true">
            {a.facts.courierParcels.length > 0 ? <BenchIcon.Truck size={18} /> : <BenchIcon.Box size={18} />}
          </span>
          <span className="courier-row__body">
            <span className="courier-row__1">{a.carrierLabel}</span>
            <span className="courier-row__2" title={a.connectionName}>
              {a.connectionName}
            </span>
            <span className="courier-row__3">
              <span className={`courier-row__state is-${tone}`}>{t.rail.state[state]}</span>
              {parcels > 0 ? <span>{plural(parcels, t.summary)}</span> : null}
              {oldest >= 3 && state !== 'booked' ? (
                <span className="courier-row__old">{interpolate(t.rail.oldest, { n: String(oldest) })}</span>
              ) : null}
            </span>
          </span>
          <span className={late ? 'courier-row__due is-late' : 'courier-row__due'}>
            {w ? (
              <>
                <b>{w.from}</b>
                <small>
                  {w.date === today
                    ? t.rail.today
                    : w.date === toLocalYmd(tomorrow)
                      ? t.rail.tomorrow
                      : format.date(w.date)}
                </small>
              </>
            ) : null}
          </span>
        </button>
      </li>
    );
  };
  const group = (title: string, list: RailAccount[]): ReactElement | null =>
    list.length > 0 ? (
      <div className="courier-rail__group">
        <h3 className="courier-rail__group-title">{title}</h3>
        <ul className="courier-rail__list">{list.map(row)}</ul>
      </div>
    ) : null;

  return (
    <nav className="courier-rail" aria-label={t.rail.label}>
      <div className="courier-rail__head">
        <span className="courier-rail__date">{format.longDate(now.toISOString())}</span>
        <div className="courier-rail__tabs" role="tablist" aria-label={t.rail.label}>
          {(['waiting', 'handed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={props.tab === tab}
              className={props.tab === tab ? 'courier-rail__tab is-on' : 'courier-rail__tab'}
              onClick={() => props.onTabChange(tab)}
            >
              {tab === 'waiting' ? t.rail.toPickup : t.rail.handed}
              <small>{tab === 'waiting' ? waitingParcels : (props.handedCount ?? '')}</small>
            </button>
          ))}
        </div>
      </div>

      {props.tab === 'waiting' ? (
        props.accounts.length === 0 ? (
          <p className="courier-rail__empty">{t.rail.empty}</p>
        ) : (
          <>
            {group(t.rail.groups.courier, courier)}
            {group(t.rail.groups.lockers, lockers)}
            {group(t.rail.groups.done, done)}
          </>
        )
      ) : (
        props.handedContent
      )}
    </nav>
  );
}
