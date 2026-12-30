/**
 * Firm Row
 *
 * One firm of the connections page: its line, and below it whatever unfolds.
 *
 * @module features/firms/components
 */
import type { ReactElement, ReactNode } from 'react';
import { interpolate } from '../../../shared/i18n';
import { useFirmCopy } from '../hooks/use-firm-copy';
import type { FirmRowView } from '../hooks/use-firm-rows';
import { cx } from './bits';

const HITS_SHOWN = 3;

interface FirmRowProps {
  row: FirmRowView;
  open: boolean;
  /** The only firm: a new one is then "your company", not "a new" one. */
  only: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function FirmRow({ row, open, only, onToggle, children }: FirmRowProps): ReactElement {
  const { copy, format, when, firmName } = useFirmCopy();
  const { firm, need, activity, hits } = row;
  const found = hits.slice(0, HITS_SHOWN).map((a) => a.name);
  if (hits.length > HITS_SHOWN) {
    found.push(interpolate(copy.tiles.more, { count: hits.length - HITS_SHOWN }));
  }
  return (
    <section className={cx('f-item', open && 'is-open')} data-f={firm.id}>
      <button type="button" className="c-firm" aria-expanded={open} onClick={onToggle}>
        <span className="c-chev" aria-hidden="true" />
        <b>
          {!firm.draft ? firmName(firm) : only ? copy.page.yourFirm : copy.page.newFirm}
          {!firm.draft && !open && <i style={{ background: firm.color }} aria-hidden="true" />}
          {found.length > 0 && !open && <small>{format.list(found)}</small>}
        </b>
        <span className={cx('c-firm__s', need.bad && 'is-bad')}>{open ? '' : need.text}</span>
        <span className="c-firm__n">
          {activity.today > 0 && interpolate(copy.page.nToday, { n: activity.today })}
        </span>
        <span className="c-firm__at">
          {activity.lastAt && interpolate(copy.page.lastAt, { at: when(activity.lastAt) })}
        </span>
      </button>
      {children}
    </section>
  );
}
