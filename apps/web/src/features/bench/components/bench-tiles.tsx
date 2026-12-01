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
        {Array.from({ length: required }, (_, index) => {
          const counted = index < verified;
          const waiting = !counted && index < verified + pending;
          // The first tile with nothing said about it yet is the one a scan will count.
          const next = !counted && !waiting && index === verified + pending;
          const state = counted ? 'on' : waiting ? 'wait' : next ? 'next' : 'todo';
          const title = counted
            ? interpolate(copy.tileDone, { n: index + 1, q: required })
            : waiting
              ? copy.tileSent
              : next
                ? copy.tileNext
                : copy.tileTodo;
          return (
            <i key={index} className={state === 'todo' ? '' : state} title={title} aria-label={title} role="img">
              {counted ? (
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.6l4.2 4.2L19 7.2" />
                </svg>
              ) : null}
            </i>
          );
        })}
      </span>
      <span className="bench-tiles__n">
        <b>{verified}</b> {copy.of} {required}
      </span>
    </div>
  );
}
