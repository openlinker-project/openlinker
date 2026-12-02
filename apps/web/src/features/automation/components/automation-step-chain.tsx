/**
 * Automation step chain (#4387, 4.5)
 *
 * A rule's steps as numbered chips in order. A step the backend reports as
 * `unavailable` is faded and struck through with the backend's own reason as its
 * tooltip; every step after the first unavailable one is dimmed too, because a
 * rule stops at the first failure and never reaches them.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import type { AutomationActionAvailabilityEntry } from '../api/automation.types';
import { AUTOMATION_ACTION_LABELS } from '../lib/automation-labels';

export function AutomationStepChain({
  steps,
}: {
  readonly steps: readonly AutomationActionAvailabilityEntry[];
}): ReactElement {
  const copy = useMessages('automation').stepChain;
  const stop = steps.findIndex((step) => step.availability === 'unavailable');
  return (
    <ol className="automation-chain" aria-label={copy.label}>
      {steps.map((step, index) => {
        const off = step.availability === 'unavailable';
        const never = stop >= 0 && index > stop;
        const className = ['automation-chain__s', off ? 'is-off' : '', never ? 'is-never' : '']
          .filter(Boolean)
          .join(' ');
        return (
          <li
            key={`${step.action}-${index}`}
            className={className}
            title={off ? (step.reason ?? undefined) : never ? copy.neverReached : undefined}
          >
            {AUTOMATION_ACTION_LABELS[step.action] ?? step.action}
          </li>
        );
      })}
    </ol>
  );
}
