/**
 * Firm Row
 *
 * One firm of the connections page. A folded firm opens on a click; the line of
 * the open one unfolds its colour and name.
 *
 * @module features/firms/components
 */
import { useId, useState, type ReactElement, type ReactNode } from 'react';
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
  onOpen: () => void;
  /** The colour and the name, for whoever may change them. */
  settings?: ReactNode;
  children: ReactNode;
}

export function FirmRow({
  row,
  open,
  only,
  onOpen,
  settings,
  children,
}: FirmRowProps): ReactElement {
  const [unfolded, setUnfolded] = useState(false);
  const settingsId = useId();
  const { copy, format, when, firmName } = useFirmCopy();
  const { firm, need, activity, hits } = row;
  const found = hits.slice(0, HITS_SHOWN).map((a) => a.name);
  if (hits.length > HITS_SHOWN) {
    found.push(interpolate(copy.tiles.more, { count: hits.length - HITS_SHOWN }));
  }
  const line = (
    <>
      <span className="c-chev" aria-hidden="true" />
      <b>
        {!firm.draft ? firmName(firm) : only ? copy.page.yourFirm : copy.page.newFirm}
        {!firm.draft && <i style={{ background: firm.color }} aria-hidden="true" />}
        {found.length > 0 && !open && <small>{format.list(found)}</small>}
      </b>
      <span className={cx('c-firm__s', need.bad && 'is-bad')}>{open ? '' : need.text}</span>
      <span className="c-firm__n">
        {activity.today > 0 && interpolate(copy.page.nToday, { n: activity.today })}
      </span>
      <span className="c-firm__at">
        {activity.lastAt && interpolate(copy.page.lastAt, { at: when(activity.lastAt) })}
      </span>
    </>
  );
  const showsSettings = open && Boolean(settings) && unfolded;
  return (
    <section className={cx('f-item', open && 'is-open')} data-f={firm.id}>
      <div className="f-head">
        {open && !settings ? (
          <div className="c-firm is-still">{line}</div>
        ) : (
          <button
            type="button"
            className="c-firm"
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
