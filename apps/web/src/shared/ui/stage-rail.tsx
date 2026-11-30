/**
 * StageRail
 *
 * A horizontal rail of stages: the ones behind the current one are done, the
 * current one is marked, and a stage can instead be a stop (`err` for a failure,
 * `off` for something that ended). Generic: the caller names the steps and the
 * stop, this only decides how each draws.
 *
 * @module shared/ui
 */
import type { ReactElement } from 'react';

export interface StageRailStep {
  key: string;
  label: string;
}

export interface StageRailProps {
  steps: readonly StageRailStep[];
  /** Index of the current step. `-1` is before the first, `steps.length` is past the last. */
  at: number;
  /** Replaces the step at `at`: the rail stopped there. */
  stop?: { tone: 'err' | 'off'; label: string };
  ariaLabel: string;
}

export function StageRail({ steps, at, stop, ariaLabel }: StageRailProps): ReactElement {
  return (
    <ol className="stage-rail" aria-label={ariaLabel}>
      {steps.map((step, i) => {
        const isStop = stop !== undefined && i === at;
        const classes = [
          i < at ? 'is-done' : '',
          i === at && stop === undefined ? 'is-now' : '',
          isStop ? `is-stop is-stop--${stop.tone}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <li
            key={step.key}
            className={classes || undefined}
            aria-current={i === at && stop === undefined ? 'step' : undefined}
          >
            <span aria-hidden="true" />
            {isStop ? stop.label : step.label}
          </li>
        );
      })}
    </ol>
  );
}
