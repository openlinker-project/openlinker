/**
 * The events with no rule yet (#4397)
 *
 * One row per event: icon, name, and how many of its legal steps work today.
 * An event nothing raises says so instead. Admins get a "+" per row.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useMessages } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type { AutomationTrigger, AutomationVocabulary } from '../api/automation.types';
import { isActionWorking } from '../lib/action-availability';
import { isTriggerEmitted } from '../lib/automation-trigger-emission';
import { describeTrigger } from '../lib/automation-trigger-labels';
import { isClockTrigger } from './automation-event-group';
import { AutoIcon } from './automation-icons';

export interface AutomationOtherEventsProps {
  triggers: readonly AutomationTrigger[];
  vocabulary: AutomationVocabulary;
  /** True when no rule exists at all: the heading then reads "Events", not "Other events". */
  noRulesAtAll: boolean;
  canWrite: boolean;
  readOnlyLocked?: boolean;
  readOnlyMessage?: string;
  onAdd: (trigger: AutomationTrigger) => void;
}

export function AutomationOtherEvents({
  triggers,
  vocabulary,
  noRulesAtAll,
  canWrite,
  readOnlyLocked = false,
  readOnlyMessage = '',
  onAdd,
}: AutomationOtherEventsProps): ReactElement | null {
  const copy = useMessages('automation').index;
  if (triggers.length === 0) return null;

  return (
    <section className="auto-others">
      <h2 className="auto-h2">{noRulesAtAll ? copy.eventsTitle : copy.othersTitle}</h2>
      <ul>
        {triggers.map((trigger) => {
          const legal = vocabulary.triggers.find((entry) => entry.value === trigger)?.legalActions ?? [];
          const ready = legal.filter((action) => isActionWorking(vocabulary, action)).length;
          const label = describeTrigger(trigger).label;
          const Icon = isClockTrigger(vocabulary, trigger) ? AutoIcon.Clock : AutoIcon.Bolt;
          return (
            <li key={trigger}>
              <Link to={`/automations/${encodeURIComponent(trigger)}`}>
                <span className="auto-group__ic">
                  <Icon size={14} />
                </span>
                <span>
                  <b>{label}</b>
                  <small>
                    {isTriggerEmitted(vocabulary, trigger)
                      ? interpolate(copy.workingSteps, { ready, total: legal.length })
                      : copy.soonShort}
                  </small>
                </span>
              </Link>
              {canWrite || readOnlyLocked ? (
                <ReadOnlyLock active={readOnlyLocked} message={readOnlyMessage}>
                  <Button
                    tone="ghost"
                    className="auto-icon-btn"
                    aria-label={interpolate(copy.addRuleFor, { label })}
                    disabled={readOnlyLocked}
                    onClick={() => onAdd(trigger)}
                  >
                    <AutoIcon.Plus size={15} />
                  </Button>
                </ReadOnlyLock>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
