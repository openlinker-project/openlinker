/**
 * "Gdy": the event, its description and its hours (#4402)
 *
 * The trigger select is locked on an existing rule - changing the event of a
 * rule would change what it IS, so the way to a different event is a duplicate.
 * An event nothing raises says so, both in the option and in a note.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import type { UseFormRegister } from 'react-hook-form';
import { useMessages } from '../../../shared/i18n';
import type { AutomationTrigger, AutomationVocabulary } from '../api/automation.types';
import type { AutomationComposerValues } from '../lib/automation-composer.schema';
import { isTriggerEmitted } from '../lib/automation-trigger-emission';
import { describeTrigger } from '../lib/automation-trigger-labels';
import { AutoIcon } from './automation-icons';
import { AutomationNote } from './automation-note';

export interface AutomationComposerWhenProps {
  trigger: AutomationTrigger;
  vocabulary: AutomationVocabulary;
  register: UseFormRegister<AutomationComposerValues>;
  /** An existing rule's event cannot change. */
  locked: boolean;
  hasHours: boolean;
  hoursError?: string;
  /** What the last trigger change removed, as a ready sentence; null when nothing was. */
  droppedNote: string | null;
  onTriggerChange: (trigger: AutomationTrigger) => void;
}

export function AutomationComposerWhen({
  trigger,
  vocabulary,
  register,
  locked,
  hasHours,
  hoursError,
  droppedNote,
  onTriggerChange,
}: AutomationComposerWhenProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.composer;
  const described = describeTrigger(trigger);
  const hoursLabel =
    trigger === 'order.on_hold_for'
      ? copy.hoursOnHold
      : trigger === 'order.dispatch_deadline_near'
        ? copy.hoursBeforeDeadline
        : copy.hoursGeneric;

  return (
    <div className="auto-sent__body">
      <select
        className="auto-select auto-wide"
        aria-label={copy.whenLabel}
        value={trigger}
        disabled={locked}
        onChange={(event) => onTriggerChange(event.target.value as AutomationTrigger)}
      >
        {vocabulary.triggers.map((entry) => (
          <option key={entry.value} value={entry.value}>
            {describeTrigger(entry.value).label}
            {isTriggerEmitted(vocabulary, entry.value) ? '' : copy.triggerSoonSuffix}
          </option>
        ))}
      </select>
      <small className="auto-fine">
        {described.description}
        {locked ? copy.triggerLocked : ''}
      </small>
      {hasHours ? (
        <label className="auto-f auto-f--inline">
          <span>{hoursLabel}</span>
          <input
            type="number"
            min={1}
            aria-invalid={hoursError ? true : undefined}
            {...register('triggerConfigValue')}
          />
          {hoursError ? (
            <small className="auto-err" role="alert">
              {hoursError}
            </small>
          ) : null}
        </label>
      ) : null}
      {isTriggerEmitted(vocabulary, trigger) ? null : (
        <AutomationNote tone="warn" icon={<AutoIcon.Info size={14} />}>
          {messages.index.soonNote}
        </AutomationNote>
      )}
      {droppedNote ? (
        <AutomationNote tone="warn" icon={<AutoIcon.Info size={14} />}>
          {droppedNote}
        </AutomationNote>
      ) : null}
    </div>
  );
}
