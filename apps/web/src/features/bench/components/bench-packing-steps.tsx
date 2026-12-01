/**
 * Packing steps on the stage (#4352)
 *
 * The product card's "do this before the box" list: one toggle per step with a
 * check box and a `1`-`9` keycap, and a done/total count in the header. A scan or
 * hand confirm for the line is refused until every step is ticked (the server
 * refuses too), and the answer row says which steps are still open.
 *
 * Disabled while the parcel is stopped or the bench is offline. The "scan the IMEI"
 * step type is not shipped.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import type { BenchPackingStep } from '../api/bench-parcel.types';
import { BenchIcon } from './bench-icons';

export interface BenchPackingStepsProps {
  readonly steps: readonly BenchPackingStep[];
  readonly disabled: boolean;
  readonly onTick: (index: number) => void;
}

export function BenchPackingSteps({
  steps,
  disabled,
  onTick,
}: BenchPackingStepsProps): ReactElement | null {
  const copy = useMessages('bench').stage.steps;
  if (steps.length === 0) return null;
  const done = steps.filter((step) => step.tickedAt !== null).length;
  const complete = done === steps.length;
  return (
    <div className="bench-steps" data-testid="bench-packing-steps">
      <h3 className="bench-h">
        <BenchIcon.Note size={15} />{copy.title}
        <span className="bench-steps__count">
          {done}/{steps.length}
        </span>
      </h3>
      <ul>
        {steps.map((step, position) => {
          const ticked = step.tickedAt !== null;
          return (
            <li key={step.index}>
              <button
                type="button"
                className={`bench-step${ticked ? ' is-done' : ''}`}
                aria-pressed={ticked}
                disabled={disabled}
                onClick={() => {
                  onTick(step.index);
                }}
              >
                <span className="bench-step__box" aria-hidden="true">
                  {ticked ? <BenchIcon.Check size={14} /> : null}
                </span>
                <span className="bench-step__text">{step.text}</span>
                {position < 9 ? <kbd className="bench-kbd">{position + 1}</kbd> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {complete ? <p className="bench-fine">{copy.allDone}</p> : null}
    </div>
  );
}
