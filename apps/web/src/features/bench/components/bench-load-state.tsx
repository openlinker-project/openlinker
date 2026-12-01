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
import type { BenchWork } from '../api/bench-work.types';
import { BenchIcon } from './bench-icons';
import { BenchStageSkeleton } from './bench-parcel-skeleton';

export interface BenchLoadStateProps {
  readonly kind: 'loading' | 'error';
  readonly onRetry?: () => void;
  /** Loading only: show the skeleton (the caller delays it so a quick open never flashes one). */
  readonly skeleton?: boolean;
  /** The queue row this parcel was opened from: its facts render at once. */
  readonly seed?: BenchWork;
  readonly onBack?: () => void;
}

export function BenchLoadState({ kind, onRetry, skeleton = true, seed, onBack }: BenchLoadStateProps): ReactElement {
  const copy = useMessages('bench').stage.load;
  if (kind === 'loading' && !skeleton) {
    // The box has not taken shape yet: keep the stage's space, say nothing (a quick open never flashes).
    return <section className="bench-blocker bench-blocker--load bench-blocker--quiet" aria-busy="true" data-testid="bench-load-state" />;
  }
  if (kind === 'loading') {
    return (
      <div role="status" data-testid="bench-load-state">
        {/* The skeleton is shapes only; this is what the status region says. */}
        <span className="bench-sr">{copy.loadingTitle}</span>
        <BenchStageSkeleton seed={seed} onBack={onBack} />
      </div>
    );
  }
  return (
    <section className="bench-stage bench-block" role="alert" data-testid="bench-load-error">
      <span className="bench-block__ic">
        <BenchIcon.Alert size={26} />
      </span>
      <h2>{copy.errorTitle}</h2>
      <p>{copy.errorBody}</p>
      {onRetry !== undefined ? (
        <button type="button" className="bench-btn bench-btn--primary bench-btn--lg" onClick={onRetry}>
          {copy.retry}
        </button>
      ) : null}
    </section>
  );
}
