/**
 * Courier handover rail (#831)
 *
 * The left column of "Odbiór kuriera", built like the pack bench's queue: one
 * row per carrier account, the account a seller recognises first, then how
 * many parcels and what state its courier is in, and on the right when the
 * courier comes. The whole row opens the account. Two tabs split what is still
 * waiting from what already went today. State is words as well as colour.
 *
 * @module features/shipments/components
 */
import type { ReactElement } from 'react';
import { PlatformChip } from '@openlinker/ui';
import { useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { CardFacts } from '../lib/courier-handover-day';
import { cardHasProblem, pickupTimeIsOver } from '../lib/courier-handover-day';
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
  if (!p) return { state: 'none', tone: 'soon' };
  if (p.status === 'confirmed') return { state: 'booked', tone: 'ok' };
  return { state: 'requested', tone: 'soon' };
}

export function CourierHandoverRail(props: CourierHandoverRailProps): ReactElement {
  const t = useMessages('shipments').courierHandover;
  const plural = usePlural();
  const format = useFormat();
  const now = new Date();
  const today = toLocalYmd(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const waiting = props.accounts.filter((a) => !a.done).length;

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
              <small>{tab === 'waiting' ? waiting : (props.handedCount ?? '')}</small>
            </button>
          ))}
        </div>
      </div>

      {props.tab === 'waiting' ? (
        props.accounts.length === 0 ? (
          <p className="courier-rail__empty">{t.rail.empty}</p>
        ) : (
          <ul className="courier-rail__list">
            {props.accounts.map((a) => {
              const { state, tone } = stateOf(a, now);
              const p = a.facts.pickup;
              const w = p && p.status !== 'refused' && p.status !== 'missed' ? p.window : null;
              const parcels = a.facts.courierParcels.length + a.facts.dropOffParcels.length;
              const late = p?.status === 'confirmed' && pickupTimeIsOver(p, now);
              return (
                <li key={a.key}>
                  <button
                    type="button"
                    className={a.key === props.selectedKey ? 'courier-row is-open' : 'courier-row'}
                    aria-current={a.key === props.selectedKey ? 'true' : undefined}
                    onClick={() => props.onSelect(a.key)}
                  >
                    {a.key === props.selectedKey ? <span className="courier-row__bar" aria-hidden="true" /> : null}
                    <span className="courier-row__body">
                      <span className="courier-row__1">{a.connectionName}</span>
                      <span className="courier-row__2">
                        <PlatformChip platform={a.carrier} name={a.carrierLabel} />
                        {parcels > 0 ? <span>{plural(parcels, t.summary)}</span> : null}
                      </span>
                      <span className={`courier-row__3 is-${tone}`}>{t.rail.state[state]}</span>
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
            })}
          </ul>
        )
      ) : null}
    </nav>
  );
}
