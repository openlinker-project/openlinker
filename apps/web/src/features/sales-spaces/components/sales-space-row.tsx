/**
 * Sales space Row
 *
 * One sales space of the connections page. On the page of all of them it is a line of
 * a table, with the platforms of each place; the open one is named by the page.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement, ReactNode } from 'react';
import { interpolate } from '../../../shared/i18n';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceRowView } from '../hooks/use-sales-space-rows';
import { PLACES, connectedIn } from '../lib/sales-space-view';
import { cx, PlatformMark } from './bits';

const HITS_SHOWN = 3;
const MARKS_SHOWN = 3;

interface SalesSpaceRowProps {
  row: SalesSpaceRowView;
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
}

export function SalesSpaceRow({ row, open, onOpen, children }: SalesSpaceRowProps): ReactElement {
  return (
    <section className="f-item" data-f={row.salesSpace.id} data-tour="space">
      {!open && <SalesSpaceLine row={row} onOpen={onOpen} />}
      {children}
    </section>
  );
}

/** Names the columns; on a phone each cell says its own. */
export function SalesSpaceHead(): ReactElement {
  const { copy } = useSalesSpaceCopy();
  return (
    <div className="s-row s-head" aria-hidden="true">
      <span>{copy.page.columnSpace}</span>
      {PLACES.map((place) => (
        <span key={place}>{copy.places[place].title}</span>
      ))}
      <span>{copy.page.columnState}</span>
    </div>
  );
}

function SalesSpaceLine({ row, onOpen }: Pick<SalesSpaceRowProps, 'row' | 'onOpen'>): ReactElement {
  const { copy, format, when, platformName, salesSpaceName } = useSalesSpaceCopy();
  const { salesSpace, list, need, activity, hits } = row;
  const found = hits.slice(0, HITS_SHOWN).map((a) => a.name);
  if (hits.length > HITS_SHOWN) {
    found.push(interpolate(copy.tiles.more, { count: hits.length - HITS_SHOWN }));
  }
  const orders =
    activity.today > 0
      ? interpolate(copy.page.nToday, { n: activity.today })
      : activity.lastAt
        ? interpolate(copy.page.lastAt, { at: when(activity.lastAt) })
        : connectedIn(list, 'sales').some((a) => a.live !== 'off')
          ? copy.map.waiting
          : list.length > 0 && copy.map.off;
  return (
    <button type="button" className="s-row" onClick={onOpen} data-tour="space-connection">
      <span className="s-name">
        <i style={{ background: salesSpace.color }} aria-hidden="true" />
        <span>
          <b>{salesSpaceName(salesSpace)}</b>
          {found.length > 0 && <small>{format.list(found)}</small>}
        </span>
      </span>
      {PLACES.map((place) => {
        // Working platforms first; a platform is grey when every connection of it is turned off.
        const works = new Map<string, boolean>();
        for (const a of connectedIn(list, place)) {
          works.set(a.platformType, works.get(a.platformType) === true || a.live !== 'off');
        }
        const types = [...works].sort((a, b) => Number(b[1]) - Number(a[1]));
        return (
          <span key={place} className="s-cell">
            <small>{copy.places[place].title}</small>
            <span className="s-marks">
              {types.slice(0, MARKS_SHOWN).map(([type, on]) => (
                <span key={type} className={on ? undefined : 'is-off'} title={platformName(type)}>
                  <PlatformMark platformType={type} />
                </span>
              ))}
              {types.length > MARKS_SHOWN && <em>{`+${types.length - MARKS_SHOWN}`}</em>}
              {types.length === 0 && <em>{copy.page.placeEmpty}</em>}
              <span className="c-sr">{format.list(types.map(([type]) => platformName(type)))}</span>
            </span>
          </span>
        );
      })}
      <span className="s-state">
        <span>{orders}</span>
        {need.text && !need.missing && (
          <span className={cx(need.bad && 'is-bad')}>{need.text}</span>
        )}
      </span>
      <span className="c-chev" aria-hidden="true" />
    </button>
  );
}
