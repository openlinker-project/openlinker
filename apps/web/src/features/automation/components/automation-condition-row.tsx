/**
 * One condition of the composer (#4402)
 *
 * The field select offers only what the vocabulary says is legal for the
 * trigger; the value control follows the field. The draft keeps every slot, so
 * switching field never loses what was typed (see the schema module).
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import type { UseFormRegister, UseFormSetValue } from 'react-hook-form';
import { Button } from '../../../shared/ui/button';
import { useMessages } from '../../../shared/i18n';
import { SearchableSelect } from '../../../shared/ui/searchable-select';
import type {
  AutomationComposerValues,
  AutomationConditionDraft,
} from '../lib/automation-composer.schema';
import { AUTOMATION_AMOUNT_OP_VALUES } from '../api/automation.types';
import type { Connection } from '../../connections';
import { AutoIcon } from './automation-icons';

interface AutomationConditionRowProps {
  index: number;
  draft: AutomationConditionDraft;
  /** Condition fields legal for the selected trigger, from the API. */
  legalFields: readonly string[];
  /** Hold reasons from the API, never a frontend list. */
  holdReasons: readonly string[];
  connections: readonly Connection[];
  errors: Partial<Record<keyof AutomationConditionDraft, string>>;
  register: UseFormRegister<AutomationComposerValues>;
  setValue: UseFormSetValue<AutomationComposerValues>;
  onRemove: () => void;
}

export function AutomationConditionRow({
  index,
  draft,
  legalFields,
  holdReasons,
  connections,
  errors,
  register,
  setValue,
  onRemove,
}: AutomationConditionRowProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.composer;
  const fieldSelect = register(`conditions.${index}.field`);
  const error = errors.value ?? errors.amount ?? errors.currency ?? errors.field;

  return (
    <div className="auto-cond">
      <select
        className="auto-select"
        aria-label={copy.onlyIfLabel}
        {...fieldSelect}
        onChange={(event) => {
          void fieldSelect.onChange(event);
          // The previous field's value no longer applies; leaving it would
          // submit a stale value under a different comparison.
          setValue(`conditions.${index}.value`, '', { shouldDirty: true });
        }}
      >
        {legalFields.map((field) => (
          <option key={field} value={field}>
            {(messages.conditionFields as Record<string, string>)[field] ?? field}
          </option>
        ))}
      </select>

      {draft.field === 'sourceConnection' ? (
        <SearchableSelect
          className="auto-select"
          aria-label={copy.chooseConnection}
          {...register(`conditions.${index}.value`)}
        >
          <option value="">{copy.chooseConnection}</option>
          {connections.map((connection) => (
            <option key={connection.id} value={connection.id}>
              {connection.name}
            </option>
          ))}
        </SearchableSelect>
      ) : null}

      {draft.field === 'orderCountry' ? (
        <input
          className="auto-in auto-in--s"
          maxLength={2}
          placeholder="PL"
          aria-label={copy.countryAria}
          {...register(`conditions.${index}.value`, {
            setValueAs: (value: string) => value.toUpperCase(),
          })}
        />
      ) : null}

      {draft.field === 'holdReason' ? (
        <select
          className="auto-select"
          aria-label={copy.chooseReason}
          {...register(`conditions.${index}.value`)}
        >
          <option value="">{copy.chooseReason}</option>
          {holdReasons.map((reason) => (
            <option key={reason} value={reason}>
              {(messages.holdReasons as Record<string, string>)[reason] ?? reason}
            </option>
          ))}
        </select>
      ) : null}

      {draft.field === 'orderTotalGross' ? (
        <>
          <select
            className="auto-select"
            aria-label={messages.conditionFields.orderTotalGross}
            {...register(`conditions.${index}.op`)}
          >
            {AUTOMATION_AMOUNT_OP_VALUES.map((op) => (
              <option key={op} value={op}>
                {messages.conditionRow.amountOps[op]}
              </option>
            ))}
          </select>
          <input
            className="auto-in auto-in--m"
            inputMode="decimal"
            placeholder="200.00"
            aria-label={copy.amountAria}
            {...register(`conditions.${index}.amount`, {
              setValueAs: (value: string) => value.replace(',', '.'),
            })}
          />
          <input
            className="auto-in auto-in--s"
            maxLength={3}
            aria-label={copy.currencyAria}
            {...register(`conditions.${index}.currency`, {
              setValueAs: (value: string) => value.toUpperCase(),
            })}
          />
        </>
      ) : null}

      <Button
        tone="ghost"
        className="auto-icon-btn"
        onClick={onRemove}
        aria-label={copy.removeCondition}
      >
        <AutoIcon.X size={15} />
      </Button>
      {error ? (
        <small className="auto-err" role="alert">
          {error}
        </small>
      ) : null}
      {draft.field === 'orderTotalGross' ? (
        <small className="auto-fine auto-cond__hint">{copy.currencyHint}</small>
      ) : null}
    </div>
  );
}
