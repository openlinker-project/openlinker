/**
 * "What the system can do now" (#4398)
 *
 * One row per action: icon, name, "spends money" when it cannot be undone, and
 * either "Works." or our own sentence for why not (the server's reason is only a
 * fallback). A status dot closes the row.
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
              className={works ? '' : 'is-off'}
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
                <small>{works ? copy.works : (reason ?? action.reason ?? '')}</small>
              </span>
              <i className={`auto-dot auto-dot--${works ? 'ok' : 'off'}`} aria-hidden="true" />
            </li>
          );
        })}
      </ul>
      <p className="auto-fine">{copy.footer}</p>
    </aside>
  );
}
