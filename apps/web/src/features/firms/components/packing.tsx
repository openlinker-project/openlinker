/**
 * Packing
 *
 * Where orders are packed: in OpenLinker, or somewhere else. It is one answer for
 * the whole install, so it hangs over OpenLinker on the map and has its own row
 * below the firms.
 *
 * @module features/firms/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  OmsAttentionBadges,
  useOmsAttentionQuery,
  useOmsRoutingState,
} from '../../fulfillment-authority';
import type { FirmsOverview } from '../api/firms.types';
import { useFirmCopy } from '../hooks/use-firm-copy';
import { cx } from './bits';

const PACKING_PATH = '/settings/packing';

const BoxIcon = (): ReactElement => (
  <span className="c-mark c-mark--big p-mark" aria-hidden="true">
    <svg width="22" height="22" viewBox="0 0 24 24">
      <path d="M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10M8 5l8 4" />
    </svg>
  </span>
);

/** The card over OpenLinker on the map. */
export function PackingCard({ frame }: { frame: ReactNode }): ReactElement {
  const { packing } = useFirmCopy().copy;
  const state = useOmsRoutingState();
  return (
    <Link className={cx('m-node m-pack', state !== 'on' && 'is-soft')} to={PACKING_PATH} data-up>
      {frame}
      <BoxIcon />
      <span>
        <b>{packing.title}</b>
        <small>{packing.short[state]}</small>
      </span>
    </Link>
  );
}

/** The row below the firms. */
export function PackingRow({ oms }: { oms: FirmsOverview['oms'] }): ReactElement {
  const { packing } = useFirmCopy().copy;
  const attention = useOmsAttentionQuery();
  const state = useOmsRoutingState();
  return (
    <section className="p-row">
      <BoxIcon />
      <div>
        <b>{packing.title}</b>
        <small>{packing.long[state]}</small>
      </div>
      {oms && <OmsAttentionBadges entries={attention.byConnectionId.get(oms.id) ?? []} compact />}
      <Link className="button button--secondary" to={PACKING_PATH}>
        {state === 'off' ? packing.turnOn : packing.settings}
      </Link>
    </section>
  );
}
