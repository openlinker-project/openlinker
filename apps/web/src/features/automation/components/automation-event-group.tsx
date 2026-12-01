/**
 * One event and the rules on it (#4397)
 *
 * Header: clock or bolt, the event name as a link to its page, the "does not
 * happen yet" chip when the vocabulary says nothing raises it, and an admin-only
 * "Add". Body: the rule cards.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type { AutomationTrigger, AutomationVocabulary } from '../api/automation.types';
import { isTriggerEmitted } from '../lib/automation-trigger-emission';
import { describeTrigger } from '../lib/automation-trigger-labels';
import { AutoIcon } from './automation-icons';

export function isClockTrigger(
  vocabulary: Pick<AutomationVocabulary, 'triggers'> | undefined,
  trigger: AutomationTrigger,
): boolean {
  return vocabulary?.triggers.find((entry) => entry.value === trigger)?.firingMode === 'deadline-sweep';
}

export interface AutomationEventGroupProps {
  trigger: AutomationTrigger;
  vocabulary: AutomationVocabulary;
  canWrite: boolean;
  readOnlyLocked?: boolean;
  readOnlyMessage?: string;
  onAdd: (trigger: AutomationTrigger) => void;
  children: ReactNode;
}

export function AutomationEventGroup({
  trigger,
  vocabulary,
  canWrite,
  readOnlyLocked = false,
  readOnlyMessage = '',
  onAdd,
  children,
}: AutomationEventGroupProps): ReactElement {
  const copy = useMessages('automation').index;
  const clock = isClockTrigger(vocabulary, trigger);
  const Icon = clock ? AutoIcon.Clock : AutoIcon.Bolt;
  const headingId = `automation-group-${trigger}`;

  return (
    <section className="auto-group" aria-labelledby={headingId} data-tour="automations-groups">
      <header className="auto-group__head">
        <span className="auto-group__ic">
          <Icon size={15} />
        </span>
        <h2 id={headingId}>
          <Link to={`/automations/${encodeURIComponent(trigger)}`}>{describeTrigger(trigger).label}</Link>
          {isTriggerEmitted(vocabulary, trigger) ? null : <span className="auto-soon">{copy.soonChip}</span>}
        </h2>
        {canWrite || readOnlyLocked ? (
          <ReadOnlyLock active={readOnlyLocked} message={readOnlyMessage}>
            <Button
              tone="ghost"
              className="auto-link"
              disabled={readOnlyLocked}
              onClick={() => onAdd(trigger)}
            >
              <AutoIcon.Plus size={14} />
              {copy.groupAdd}
            </Button>
          </ReadOnlyLock>
        ) : null}
      </header>
      <div className="auto-list">{children}</div>
    </section>
  );
}
