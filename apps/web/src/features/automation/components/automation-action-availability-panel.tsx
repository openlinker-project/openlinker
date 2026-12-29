/**
 * "What a rule can do" (#4398, #4472)
 *
 * One row per step: icon, name, "spends money" when it cannot be undone, and
 * one plain sentence on what the step does. A step that does not work yet says
 * why instead (our own sentence; the server's reason is only a fallback).
 *
 * @module apps/web/src/features/automation/components
 */
import { AutomationMoneyWarning } from './automation-money-warning';
import type { ReactElement } from 'react';
import { useMessages } from '../../../shared/i18n';
import type { AutomationActionVocabulary } from '../api/automation.types';
import { describeActionReason } from '../lib/action-availability';
import { actionIcon } from './automation-icons';

export function AutomationActionAvailabilityPanel({
  actions,
}: {
  actions: readonly AutomationActionVocabulary[];
}): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.aside;
  const vocabulary = { actions: [...actions] };

  return (
    <aside className="auto-page__aside">
      <h2>{copy.title}</h2>
      <ul className="auto-acts">
        {actions.map((action) => {
          const Icon = actionIcon(action.action);
          const reason = describeActionReason(vocabulary, action.action);
          const works = reason === null && action.availability !== 'unavailable';
          return (
            <li
              key={action.action}
              className={works ? undefined : 'is-off'}
              data-tour={!action.irreversible ? undefined : 'automations-money'}
            >
              <span className="auto-acts__ic">
                <Icon size={14} />
              </span>
              <span>
                <span className="auto-acts__name">
                  <b>{(messages.actions as Record<string, string>)[action.action] ?? action.action}</b>
                  {action.irreversible ? <AutomationMoneyWarning action={action.action} /> : null}
                </span>
                <small>
                  {works
                    ? ((copy.does as Record<string, string>)[action.action] ?? '')
                    : (reason ?? action.reason ?? '')}
                </small>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="auto-fine">{copy.footer}</p>
    </aside>
  );
}
