/**
 * Sales space Row
 *
 * One sales space of the connections page. A folded sales space opens on a click; the line of
 * the open one unfolds its colour and name.
 *
 * @module features/sales-spaces/components
 */
import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { interpolate } from '../../../shared/i18n';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
import type { SalesSpaceRowView } from '../hooks/use-sales-space-rows';
import { cx } from './bits';

const HITS_SHOWN = 3;

interface SalesSpaceRowProps {
  row: SalesSpaceRowView;
  open: boolean;
  /** The only sales space: a new one is then "your company", not "a new" one. */
  only: boolean;
  onOpen: () => void;
  /** The colour and the name, for whoever may change them. */
  settings?: ReactNode;
  children: ReactNode;
}

export function SalesSpaceRow({
  row,
  open,
  only,
  onOpen,
  settings,
  children,
}: SalesSpaceRowProps): ReactElement {
  const [unfolded, setUnfolded] = useState(false);
  const settingsId = useId();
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
        {!salesSpace.draft
          ? salesSpaceName(salesSpace)
          : only
            ? copy.page.yourSalesSpace
            : copy.page.newSalesSpace}
        {!salesSpace.draft && <i style={{ background: salesSpace.color }} aria-hidden="true" />}
        {found.length > 0 && !open && <small>{format.list(found)}</small>}
      </b>
      <span className={cx('c-sales_space__s', need.bad && 'is-bad')}>{open ? '' : need.text}</span>
      <span className="c-sales_space__n">
        {activity.today > 0 && interpolate(copy.page.nToday, { n: activity.today })}
      </span>
      <span className="c-sales_space__at">
        {activity.lastAt && interpolate(copy.page.lastAt, { at: when(activity.lastAt) })}
      </span>
    </>
  );
  const showsSettings = open && Boolean(settings) && unfolded;
  return (
    <section className={cx('f-item', open && 'is-open')} data-f={salesSpace.id}>
      <div className="f-head">
        {open && !settings ? (
          <div className="c-sales-space is-still">{line}</div>
        ) : (
          <button
            type="button"
            className="c-sales-space"
            aria-expanded={open ? unfolded : false}
            aria-controls={showsSettings ? settingsId : undefined}
            onClick={open ? () => setUnfolded(!unfolded) : onOpen}
          >
            {line}
          </button>
        )}
        {showsSettings && (
          <div className="f-settings" id={settingsId}>
            {settings}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
