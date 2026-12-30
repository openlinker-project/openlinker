/**
 * Sales space Row
 *
 * One sales space of the connections page. A folded one is a line that opens on a click;
 * the open one is named by the page.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement, ReactNode } from 'react';
import { interpolate } from '../../../shared/i18n';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceRowView } from '../hooks/use-sales-space-rows';
import { cx } from './bits';

const HITS_SHOWN = 3;

interface SalesSpaceRowProps {
  row: SalesSpaceRowView;
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
}

export function SalesSpaceRow({ row, open, onOpen, children }: SalesSpaceRowProps): ReactElement {
  const { copy, format, when, salesSpaceName } = useSalesSpaceCopy();
  const { salesSpace, need, activity, hits } = row;
  const found = hits.slice(0, HITS_SHOWN).map((a) => a.name);
  if (hits.length > HITS_SHOWN) {
    found.push(interpolate(copy.tiles.more, { count: hits.length - HITS_SHOWN }));
  }
  const line = (
    <>
      <span className="c-chev" aria-hidden="true" />
      <b>
        {salesSpaceName(salesSpace)}
        <i style={{ background: salesSpace.color }} aria-hidden="true" />
        {found.length > 0 && <small>{format.list(found)}</small>}
      </b>
      <span className={cx('c-sales_space__s', need.bad && 'is-bad')}>{need.text}</span>
      <span className="c-sales_space__n">
        {activity.today > 0 && interpolate(copy.page.nToday, { n: activity.today })}
      </span>
      <span className="c-sales_space__at">
        {activity.lastAt && interpolate(copy.page.lastAt, { at: when(activity.lastAt) })}
      </span>
    </>
  );
  return (
    <section className={cx('f-item', open && 'is-open')} data-f={salesSpace.id}>
      {!open && (
        <div className="f-head">
          <button type="button" className="c-sales-space" aria-expanded={false} onClick={onOpen}>
            {line}
          </button>
        </div>
      )}
      {children}
    </section>
  );
}
