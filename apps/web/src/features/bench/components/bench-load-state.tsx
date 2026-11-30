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
  /** Loading only: show the skeleton (the caller delays it so a quick open never flashes one). */
  readonly skeleton?: boolean;
}

export function BenchLoadState({ kind, onRetry, skeleton = true }: BenchLoadStateProps): ReactElement {
  const copy = useMessages('bench').stage.load;
  if (kind === 'loading' && !skeleton) {
    // The box has not taken shape yet: keep the stage's space, say nothing (a quick open never flashes).
    return <section className="bench-blocker bench-blocker--load bench-blocker--quiet" aria-busy="true" data-testid="bench-load-state" />;
  }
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
