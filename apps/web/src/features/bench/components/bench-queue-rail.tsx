/**
 * The collapsed queue column (#4344; filled out by #4346)
 *
 * The queue folds to a narrow rail so the stage keeps its room. This is the
 * rail's frame - the expand control - and #4346 puts the parcel thumbnails and
 * the overdue count into it.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';

export function BenchQueueRail({ onExpand }: { readonly onExpand: () => void }): ReactElement {
  const label = useMessages('bench').station.showQueue;
  return (
    <div className="bench-rail-col" data-testid="bench-queue-rail">
      <button
        type="button"
        className="bench-rail-col__open"
        onClick={onExpand}
        aria-label={label}
        title={label}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
        </svg>
      </button>
    </div>
  );
}
