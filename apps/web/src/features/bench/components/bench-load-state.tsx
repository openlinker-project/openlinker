/**
 * Opening a parcel, and failing to (#4354)
 *
 * "Opening the parcel / One moment." while it loads; "Could not open the parcel /
 * Nothing changed. Try again." with a retry when it does not.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';

export interface BenchLoadStateProps {
  readonly kind: 'loading' | 'error';
  readonly onRetry?: () => void;
}

export function BenchLoadState({ kind, onRetry }: BenchLoadStateProps): ReactElement {
  const copy = useMessages('bench').stage.load;
  return (
    <section
      className="bench-blocker bench-blocker--load"
      role={kind === 'error' ? 'alert' : 'status'}
      aria-busy={kind === 'loading'}
      data-testid={kind === 'error' ? 'bench-load-error' : 'bench-load-state'}
    >
      <div>
        <h2>{kind === 'error' ? copy.errorTitle : copy.loadingTitle}</h2>
        <p>{kind === 'error' ? copy.errorBody : copy.loadingBody}</p>
      </div>
      {kind === 'error' && onRetry !== undefined ? (
        <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onRetry}>
          {copy.retry}
        </button>
      ) : null}
    </section>
  );
}
