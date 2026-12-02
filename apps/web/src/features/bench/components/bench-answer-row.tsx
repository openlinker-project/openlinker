/**
 * The answer row (#4348)
 *
 * Says what the last scan did. Polite live region for ok / info, assertive for
 * warn / err; "Saving the scan…" when only gestures in flight are known.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { interpolate, useMessages } from '../../../shared/i18n';
import { isAssertive, type BenchAnswer } from '../lib/bench-answer';
import { BenchIcon } from './bench-icons';

export interface BenchAnswerRowProps {
  readonly answer: BenchAnswer | null;
  readonly pending: number;
}

export function BenchAnswerRow({ answer, pending }: BenchAnswerRowProps): ReactElement | null {
  const copy = useMessages('bench').stage.answer;
  const Icon = answer === null ? BenchIcon.Check : BenchIcon[answer.icon];
  const spoken = answer === null ? '' : `${answer.title}. ${answer.sub ?? ''}`;
  return (
    <>
      <div className="bench-sr" aria-live="polite" data-testid="bench-answer-polite">
        {answer !== null && !isAssertive(answer) ? spoken : ''}
      </div>
      <div className="bench-sr" aria-live="assertive" data-testid="bench-answer-assertive">
        {answer !== null && isAssertive(answer) ? spoken : ''}
      </div>
      {answer !== null ? (
        <div key={answer.key} className={`bench-answer bench-answer--${answer.tone}`} data-testid="bench-answer">
          <span className="bench-answer__ic">
            <Icon size={22} />
          </span>
          <span className="bench-answer__t">
            <b>{answer.title}</b>
            {answer.sub === undefined ? null : <small>{answer.sub}</small>}
          </span>
          {pending > 0 ? (
            <span className="bench-answer__q">
              <BenchIcon.Clock size={14} />
              {interpolate(copy.inFlightN, { n: pending })}
            </span>
          ) : null}
        </div>
      ) : pending > 0 ? (
        <div className="bench-answer bench-answer--wait" data-testid="bench-answer">
          <span className="bench-answer__ic">
            <BenchIcon.Clock size={22} />
          </span>
          <span className="bench-answer__t">
            <b>{copy.saving}</b>
            <small>{interpolate(copy.inFlightN, { n: pending })}</small>
          </span>
        </div>
      ) : null}
    </>
  );
}
