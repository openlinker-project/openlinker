/**
 * "Tylko jeśli": the AND-only conditions (#4402)
 *
 * Offers only the fields the vocabulary lists as legal for the trigger, so a
 * return never offers country or value (its facts carry neither, and such a
 * condition would always read "unknown"). The hint for that case is stated, not
 * left to be inferred from the missing options.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import type {
  FieldArrayWithId,
  FieldErrors,
  UseFieldArrayRemove,
  UseFormRegister,
  UseFormSetValue,
} from 'react-hook-form';
import { Button } from '@openlinker/ui';
import { useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import {
  newConditionDraft,
  type AutomationComposerValues,
  type AutomationConditionDraft,
} from '../lib/automation-composer.schema';
import { AutomationConditionRow } from './automation-condition-row';
import { AutoIcon } from './automation-icons';

export interface AutomationComposerConditionsProps {
  fields: FieldArrayWithId<AutomationComposerValues, 'conditions'>[];
  values: readonly AutomationConditionDraft[];
  legalFields: readonly string[];
  holdReasons: readonly string[];
  connections: readonly Connection[];
  isReturnTrigger: boolean;
  errors: FieldErrors<AutomationComposerValues>['conditions'];
  register: UseFormRegister<AutomationComposerValues>;
  setValue: UseFormSetValue<AutomationComposerValues>;
  onAppend: (draft: AutomationConditionDraft) => void;
  onRemove: UseFieldArrayRemove;
}

export function AutomationComposerConditions({
  fields,
  values,
  legalFields,
  holdReasons,
  connections,
  isReturnTrigger,
  errors,
  register,
  setValue,
  onAppend,
  onRemove,
}: AutomationComposerConditionsProps): ReactElement {
  const copy = useMessages('automation').composer;

  return (
    <div className="auto-sent__body">
      {fields.length === 0 ? <p className="auto-fine">{copy.noConditions}</p> : null}
      {fields.map((field, index) => (
        <AutomationConditionRow
          key={field.id}
          index={index}
          draft={values[index] ?? newConditionDraft()}
          legalFields={legalFields}
          holdReasons={holdReasons}
          connections={connections}
          errors={{
            field: errors?.[index]?.field?.message,
            value: errors?.[index]?.value?.message,
            amount: errors?.[index]?.amount?.message,
            currency: errors?.[index]?.currency?.message,
          }}
          register={register}
          setValue={setValue}
          onRemove={() => onRemove(index)}
        />
      ))}
      {legalFields.length > 0 ? (
        <Button
          tone="ghost"
          className="auto-link"
          onClick={() =>
            onAppend({ ...newConditionDraft(), field: legalFields[0] as AutomationConditionDraft['field'] })
          }
        >
          <AutoIcon.Plus size={14} />
          {copy.addCondition}
        </Button>
      ) : null}
      {isReturnTrigger ? <small className="auto-fine">{copy.returnHint}</small> : null}
      {fields.length > 1 ? <small className="auto-fine">{copy.allMet}</small> : null}
    </div>
  );
}
