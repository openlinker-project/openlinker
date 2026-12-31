/**
 * Packing
 *
 * Where orders are packed: in OpenLinker, or somewhere else. It is one answer for
 * the whole install, so it hangs over OpenLinker on the map of every sales space.
 *
 * @module features/sales-spaces/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useOmsRoutingState } from '../../fulfillment-authority';
import { useSalesSpaceCopy } from '../hooks/use-sales-space-copy';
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
  const { packing } = useSalesSpaceCopy().copy;
  const state = useOmsRoutingState();
  return (
    <Link className={cx('m-node m-pack', state !== 'on' && 'is-soft')} to={PACKING_PATH} data-up>
      {frame}
      <BoxIcon />
      <span>
        <b>{packing.title}</b>
        <small>{packing[state]}</small>
      </span>
    </Link>
  );
}
