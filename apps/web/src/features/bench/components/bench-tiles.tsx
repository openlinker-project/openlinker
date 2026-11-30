/**
 * Units of the current line: tiles up to 8, a count bar above (#4348)
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';

export interface BenchTilesProps {
  readonly verified: number;
  readonly required: number;
  /** Gestures out and unanswered for this line. */
  readonly pending: number;
}

const MAX_TILES = 8;

export function BenchTiles({ verified, required, pending }: BenchTilesProps): ReactElement {
  const copy = useMessages('bench').stage;
  const aria = interpolate(copy.unitsAria, { v: verified, q: required });
  if (required > MAX_TILES) {
    const percent = Math.round((verified / required) * 100);
    return (
      <div className="bench-tiles bench-count" aria-label={aria} data-testid="bench-count">
        <span className="bench-tiles__n">
          <b>{verified}</b> {copy.of} {required}
          {pending > 0 ? <small> · {interpolate(copy.inFlight, { n: pending })}</small> : null}
        </span>
        <span className="bench-count__bar">
          <i style={{ width: `${String(percent)}%` }} />
        </span>
        <small className="bench-count__left">
          {interpolate(copy.countLeft, { n: required - verified })}
        </small>
      </div>
    );
  }
  return (
    <div className="bench-tiles" aria-label={aria} data-testid="bench-tiles">
      <span className="bench-tiles__row">
        {Array.from({ length: required }, (_, index) => (
          <i
            key={index}
            className={index < verified ? 'on' : index < verified + pending ? 'wait' : ''}
          />
        ))}
      </span>
      <span className="bench-tiles__n">
        <b>{verified}</b> {copy.of} {required}
      </span>
    </div>
  );
}
