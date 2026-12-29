/**
 * "Wtedy": one to three steps (#4403)
 *
 * The cap is the vocabulary's (`stepBounds.max`), never a literal. "Add a step"
 * offers the first legal action not yet used. The rule-level fact - steps run in
 * order and stop at the first failure - is stated once here, not per step.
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
import { usePlural, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import type { AutomationVocabulary } from '../api/automation.types';
import {
  newActionDraft,
  type AutomationActionDraft,
  type AutomationComposerValues,
} from '../lib/automation-composer.schema';
import { AutomationActionRow } from './automation-action-row';
import { AutoIcon } from './automation-icons';

export interface AutomationComposerStepsProps {
  trigger: string;
  fields: FieldArrayWithId<AutomationComposerValues, 'actions'>[];
  values: readonly AutomationActionDraft[];
  legalActions: readonly string[];
  vocabulary: AutomationVocabulary;
  carriers: readonly Connection[];
  orderSources: readonly Connection[];
  channelsScoped?: boolean;
  autoDispatchOn: boolean;
  errors: FieldErrors<AutomationComposerValues>['actions'];
  register: UseFormRegister<AutomationComposerValues>;
  setValue: UseFormSetValue<AutomationComposerValues>;
  onAppend: (draft: AutomationActionDraft) => void;
  onRemove: UseFieldArrayRemove;
}

export function AutomationComposerSteps({
  trigger,
  fields,
  values,
  legalActions,
  vocabulary,
  carriers,
  orderSources,
  channelsScoped = false,
  autoDispatchOn,
  errors,
  register,
  setValue,
  onAppend,
  onRemove,
}: AutomationComposerStepsProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.composer;
  const plural = usePlural();
  const max = vocabulary.stepBounds.max;
  const atMax = fields.length >= max;

  function addStep(): void {
    const used = new Set<string>(values.map((draft) => draft.action));
    const next = legalActions.find((action) => !used.has(action)) ?? legalActions[0];
    onAppend(
      next === undefined ? newActionDraft() : ({ ...newActionDraft(), action: next } as AutomationActionDraft),
    );
  }

  return (
    <div className="auto-sent__body">
      {fields.map((field, index) => (
        <AutomationActionRow
          key={field.id}
          index={index}
          draft={values[index] ?? newActionDraft()}
          trigger={trigger}
          legalActions={legalActions}
          vocabulary={vocabulary}
          holdReasons={vocabulary.holdReasons}
          carriers={carriers}
          orderSources={orderSources}
          channelsScoped={channelsScoped}
          autoDispatchOn={autoDispatchOn}
          errors={{
            action: errors?.[index]?.action?.message,
            carrierId: errors?.[index]?.carrierId?.message,
            address: errors?.[index]?.address?.message,
            body: errors?.[index]?.body?.message,
            holdReason: errors?.[index]?.holdReason?.message,
            note: errors?.[index]?.note?.message,
          }}
          register={register}
          onEmailContentChange={(content) => {
            setValue(`actions.${index}.subject`, content.subject, { shouldDirty: true });
            setValue(`actions.${index}.body`, content.body, { shouldDirty: true, shouldValidate: true });
            setValue(`actions.${index}.bodyFormat`, 'html', { shouldDirty: true });
          }}
          onSendersChange={(next) => setValue(`actions.${index}.senders`, next, { shouldDirty: true })}
          onRemove={() => onRemove(index)}
          canRemove={fields.length > 1}
        />
      ))}
      <Button tone="ghost" className="auto-link" disabled={atMax} onClick={addStep}>
        <AutoIcon.Plus size={14} />
        {atMax ? plural(max, copy.maxSteps) : copy.addStep}
      </Button>
      {errors?.root?.message ? (
        <small className="auto-err" role="alert">
          {errors.root.message}
        </small>
      ) : null}
      <small className="auto-fine">{copy.stepsHint}</small>
    </div>
  );
}
