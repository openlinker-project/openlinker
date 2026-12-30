/**
 * Category Parameters Step (#410)
 *
 * Step 2 of the create-offer wizard. Renders the marketplace's per-category
 * parameter schema as RHF-bound fields, grouped required-first / optional in
 * a collapsible expander.
 *
 * Field renderer dispatches on `(type, restrictions)`:
 *   - dictionary < 50 entries, single, no customValues → native <Select>
 *   - dictionary ≥ 50 entries OR customValuesEnabled OR multipleChoices → <Combobox>
 *   - valueSearch (list too long to send, #4616)          → <ParameterValueSearchInput>
 *   - string                                              → <Input>
 *   - integer / float, range=false                        → <Input type="number">
 *   - integer / float, range=true                         → from/to inline pair
 *
 * Honors both dependency mechanisms:
 *   - parameter-level visibility — the field is skipped when `dependsOn`
 *     unsatisfied; on transition-to-hidden, the value is cleared via
 *     `form.setValue(p.id, undefined)` (effect on visibility change).
 *   - dictionary-entry filtering — the option list narrows based on the
 *     parent's current value; a small "Filtered by …" hint above the field
 *     surfaces the narrowing so operators don't think the dictionary shrank
 *     mysteriously.
 *
 * Auto-fill prefill (EAN + Stan) is driven from the parent wizard via
 * `form.reset()` when parameters first load — this component just renders.
 *
 * @module apps/web/src/features/listings/components
 */
import { useEffect, useMemo, type ReactElement, type ReactNode } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';

import { Combobox, ErrorIcon, ErrorPopoverTooltip, FormField, PopoverCard } from '@openlinker/ui';
import type { ComboboxOption, ComboboxValue } from '@openlinker/ui';
import {
  interpolate,
  useFormat,
  useMessages,
  usePlural,
  type Messages,
  type ResolvedCopy,
} from '../../../shared/i18n';

import type {
  CategoryParameter,
  CategoryParameterDictionaryEntry,
} from '../api/listings.types';
import type { CategoryParameterFormValues, FormParameterValue } from './category-parameter-form.types';
import {
  findDictionaryEntryForFormValue,
  isParameterVisible,
  visibleDictionaryEntries,
} from './category-parameter-visibility';
import { dictionaryEntryFormValue } from './category-parameters-to-offer-parameters';
import { isEanParameterName } from './auto-prefill-parameters';
import { hasParameterValue } from '../lib/missing-product-parameters';
import { ParameterValueSearchInput } from './parameter-value-search-input';

const NATIVE_SELECT_THRESHOLD = 50;

type StepCopy = ResolvedCopy<Messages['listings']>['categoryParametersStep'];

interface CategoryParametersStepProps {
  parameters: CategoryParameter[];
  /**
   * RHF dot-prefix the renderer prepends to every parameter id. The wizard
   * stores the per-parameter form state under this key, e.g. `'parameters'`
   * → fields become `parameters.{paramId}`.
   */
  formNamespace: string;
  /**
   * Map of parameter id → "auto-filled" hint visibility. A field shows the
   * subtitle until the user dirties it (RHF dirty state). The wizard owns
   * the dirty tracking because RHF's `formState.dirtyFields` is scoped to
   * the form root.
   */
  prefilledIds?: ReadonlySet<string>;
  /**
   * Map of parameter id → soft hint message rendered next to the field.
   * Generic by design — appended to the field's description channel,
   * dirty-stripped per-field with the same lifecycle as `prefilledIds`.
   *
   * Today the sole producer is `collectUnmatchedBrandHints` (#412),
   * surfacing the variant's brand value when no exact dictionary match
   * was found. Extension point for future fill-attempt diagnostics — the
   * intent-agnostic shape lets new hint producers plug in without a
   * prop-rename PR.
   */
  extraHints?: Record<string, string>;
  /**
   * Mark every required parameter that still has no value (#4456): the field
   * turns invalid with the reason on an error tip, and the Required heading
   * counts them. Live - a mark clears as soon as the field gets a value.
   * `exemptIds` are never marked (rule-filled, or written by the adapter); the
   * EAN slot is never marked either, it is filled from the offer's EAN.
   * Absent = no marks.
   */
  markMissing?: { exemptIds: ReadonlySet<string>; reason: string };
  /**
   * Where a `valueSearch` parameter searches its list (#4616). Absent = such a
   * parameter renders as plain text, as before.
   */
  valueSearchScope?: ValueSearchScope;
}

/** The connection and category a value search runs against (#4616). */
export interface ValueSearchScope {
  connectionId: string;
  categoryId: string;
}

export function CategoryParametersStep({
  parameters,
  formNamespace,
  prefilledIds,
  extraHints,
  markMissing,
  valueSearchScope,
}: CategoryParametersStepProps): ReactElement {
  const { control, setValue, getValues, formState } = useFormContext();
  const copy = useMessages('listings').categoryParametersStep;
  const format = useFormat();
  // Watching the entire `parameters` slice keeps visibility / option-narrowing
  // in sync with the form state on every keystroke. Acceptable cost — the
  // wizard form is small and per-render evaluation is O(parameters × constant).
  const formValuesRaw = useWatch({ control, name: formNamespace }) as unknown;
  const formValues: CategoryParameterFormValues = useMemo(
    () => (formValuesRaw && typeof formValuesRaw === 'object' ? (formValuesRaw as CategoryParameterFormValues) : {}),
    [formValuesRaw],
  );

  // Strip the "Auto-filled" hint from any field the operator has already
  // edited. RHF tracks dirty state per-field — auto-prefill writes with
  // `shouldDirty: false`, so a dirty entry here is operator-authored.
  const dirtyParameters =
    (formState.dirtyFields as Record<string, Record<string, unknown> | undefined>)[formNamespace] ?? {};
  const liveprefilledIds = useMemo(() => {
    if (!prefilledIds || prefilledIds.size === 0) return prefilledIds ?? new Set<string>();
    const next = new Set<string>();
    for (const id of prefilledIds) {
      if (!dirtyParameters[id]) next.add(id);
    }
    return next;
  }, [prefilledIds, dirtyParameters]);

  // Mirror the prefilled-id dirty-strip for `extraHints` (#412). Hints
  // disappear the moment the operator edits the field, same lifecycle as
  // the "Auto-filled from variant data" subtitle.
  const liveExtraHints = useMemo(() => {
    if (!extraHints || Object.keys(extraHints).length === 0) return extraHints ?? {};
    const next: Record<string, string> = {};
    for (const [paramId, message] of Object.entries(extraHints)) {
      if (!dirtyParameters[paramId]) next[paramId] = message;
    }
    return next;
  }, [extraHints, dirtyParameters]);

  // Visibility filter: when a parent parameter's value changes such that a
  // dependent parameter becomes hidden, clear the dependent's form value so
  // it doesn't get accidentally submitted.
  useEffect(() => {
    for (const p of parameters) {
      if (!p.dependsOn) continue;
      if (!isParameterVisible(p, formValues, parameters)) {
        const current = getValues(`${formNamespace}.${p.id}`);
        if (current !== undefined && current !== '' && (!Array.isArray(current) || current.length > 0)) {
          setValue(`${formNamespace}.${p.id}`, undefined, { shouldDirty: false });
        }
      }
    }
  }, [parameters, formValues, formNamespace, getValues, setValue]);

  const visibleParameters = useMemo(
    () => parameters.filter((p) => isParameterVisible(p, formValues, parameters)),
    [parameters, formValues],
  );

  const required = visibleParameters.filter((p) => p.required);
  const optional = visibleParameters.filter((p) => !p.required);
  const plural = usePlural();
  // Not memoised: `required` and the caller's `markMissing` are new every
  // render, and the loop is cheap.
  const missingIds = new Set<string>();
  if (markMissing) {
    for (const p of required) {
      if (p.dependsOn || markMissing.exemptIds.has(p.id) || isEanParameterName(p.name)) continue;
      if (!hasParameterValue(formValues[p.id])) missingIds.add(p.id);
    }
  }

  return (
    <div className="category-parameters-step">
      {required.length > 0 && (
        <fieldset className="category-parameters-step__group">
          <legend className="category-parameters-step__group-legend">
            {copy.required}
            <span className="category-parameters-step__missing" aria-live="polite">
              {missingIds.size > 0 && markMissing ? (
                <ErrorPopoverTooltip
                  count={missingIds.size}
                  label={plural(missingIds.size, copy.missingCount)}
                  width={320}
                  align="start"
                >
                  <PopoverCard
                    icon={<ErrorIcon />}
                    tone="error"
                    title={plural(missingIds.size, copy.missingCount)}
                    summary={markMissing.reason}
                    items={required.filter((p) => missingIds.has(p.id)).map((p) => p.name)}
                  />
                </ErrorPopoverTooltip>
              ) : null}
            </span>
          </legend>
          {required.map((param) => (
            <ParameterField
              key={param.id}
              parameter={param}
              formNamespace={formNamespace}
              parentValues={formValues}
              allParameters={parameters}
              prefilled={liveprefilledIds.has(param.id)}
              extraHint={liveExtraHints[param.id]}
              missingReason={missingIds.has(param.id) ? markMissing?.reason : undefined}
              valueSearchScope={valueSearchScope}
            />
          ))}
        </fieldset>
      )}

      {optional.length > 0 && (
        <details className="category-parameters-step__expander">
          <summary className="category-parameters-step__expander-summary">
            {interpolate(copy.showOptional, { count: format.number(optional.length) })}
          </summary>
          <fieldset className="category-parameters-step__group category-parameters-step__group--optional">
            <legend className="sr-only">{copy.optional}</legend>
            {optional.map((param) => (
              <ParameterField
                key={param.id}
                parameter={param}
                formNamespace={formNamespace}
                parentValues={formValues}
                allParameters={parameters}
                prefilled={liveprefilledIds.has(param.id)}
                extraHint={liveExtraHints[param.id]}
                valueSearchScope={valueSearchScope}
              />
            ))}
          </fieldset>
        </details>
      )}
    </div>
  );
}

interface ParameterFieldProps {
  parameter: CategoryParameter;
  formNamespace: string;
  parentValues: CategoryParameterFormValues;
  /** The category's full parameter list, to look a dependent's parent up in. */
  allParameters: readonly CategoryParameter[];
  prefilled: boolean;
  /** Soft hint message appended to the field description (#412). */
  extraHint?: string;
  /** Set when this required field is still empty: why it stops the offer (#4456). */
  missingReason?: string;
  valueSearchScope?: ValueSearchScope;
}

function ParameterField({
  parameter,
  formNamespace,
  parentValues,
  allParameters,
  prefilled,
  extraHint,
  missingReason,
  valueSearchScope,
}: ParameterFieldProps): ReactElement {
  const { control, formState } = useFormContext();
  const copy = useMessages('listings').categoryParametersStep;
  const format = useFormat();
  const fieldName = `${formNamespace}.${parameter.id}`;
  // RHF stores errors set via dotted paths (`form.setError('parameters.p_x',
  // …)`) at `formState.errors.parameters.p_x`, not as a flat key. Walk the
  // nested object — the field name's parts are statically known.
  const namespaceErrors = (formState.errors as Record<string, unknown>)[formNamespace];
  const fieldError =
    namespaceErrors && typeof namespaceErrors === 'object'
      ? (namespaceErrors as Record<string, { message?: string } | undefined>)[parameter.id]
      : undefined;
  // A server/validation error wins; otherwise an empty required field reads
  // "required" so it is marked invalid where it sits, not only on Review.
  const error = fieldError?.message ?? (missingReason ? copy.missingRequired : undefined);

  const description = describeFilter(parameter, parentValues, allParameters, copy, format.number);
  const autoFillHint = prefilled ? copy.autoFilled : undefined;

  const label = (
    <span>
      {parameter.name}
      {parameter.unit ? <span className="category-parameters-step__unit"> ({parameter.unit})</span> : null}
    </span>
  );

  return (
    <FormField
      label={label}
      name={fieldName}
      description={[description, autoFillHint, extraHint].filter(Boolean).join(' · ') || undefined}
      error={error}
    >
      <Controller
        control={control}
        name={fieldName}
        render={({ field }): ReactElement =>
          parameter.valueSearch && valueSearchScope ? (
            <ParameterValueSearchInput
              connectionId={valueSearchScope.connectionId}
              categoryId={valueSearchScope.categoryId}
              parameter={parameter}
              value={typeof field.value === 'string' ? field.value : ''}
              onChange={field.onChange}
              onBlur={field.onBlur}
              invalid={Boolean(error)}
            />
          ) : (
            renderControl(parameter, parentValues, allParameters, field, copy, Boolean(error))
          )
        }
      />
    </FormField>
  );
}

interface ControllerField {
  name: string;
  value: unknown;
  onChange: (value: unknown) => void;
  onBlur: () => void;
  ref: (instance: unknown) => void;
}

function renderControl(
  parameter: CategoryParameter,
  parentValues: CategoryParameterFormValues,
  allParameters: readonly CategoryParameter[],
  field: ControllerField,
  copy: StepCopy,
  // The control sits inside a `Controller`, which `FormField` cannot clone its
  // `aria-invalid` onto - so the invalid state is passed down explicitly.
  invalid = false,
): ReactElement {
  if (parameter.type === 'dictionary') {
    return renderDictionary(parameter, parentValues, allParameters, field, copy, invalid);
  }
  if (parameter.restrictions.range) {
    return renderRange(parameter, field, copy, invalid);
  }
  return renderScalar(parameter, field, invalid);
}

function renderDictionary(
  parameter: CategoryParameter,
  parentValues: CategoryParameterFormValues,
  allParameters: readonly CategoryParameter[],
  field: ControllerField,
  copy: StepCopy,
  invalid: boolean,
): ReactElement {
  const entries = visibleDictionaryEntries(parameter, parentValues, allParameters);
  const useCombobox =
    parameter.restrictions.multipleChoices ||
    parameter.restrictions.customValuesEnabled ||
    entries.length >= NATIVE_SELECT_THRESHOLD;

  if (useCombobox) {
    return (
      <Combobox
        ariaLabel={parameter.name}
        options={entries.map((e) => toComboboxOption(e))}
        mode={parameter.restrictions.multipleChoices ? 'multi' : 'single'}
        allowCustomValues={parameter.restrictions.customValuesEnabled}
        value={toComboboxValue(parameter, field.value as FormParameterValue)}
        onChange={(next): void => field.onChange(fromComboboxValue(parameter, next))}
        placeholder={interpolate(copy.pickPlaceholder, { name: parameter.name.toLowerCase() })}
        invalid={invalid}
      />
    );
  }

  // Native select — small dictionaries, single-select, no custom values
  const selected = typeof field.value === 'string' ? field.value : '';
  return (
    <select
      className="control"
      value={selected}
      onChange={(e): void => field.onChange(e.target.value === '' ? undefined : e.target.value)}
      onBlur={field.onBlur}
      aria-label={parameter.name}
      aria-invalid={invalid || undefined}
    >
      <option value="">{copy.selectPlaceholder}</option>
      {entries.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.value}
        </option>
      ))}
    </select>
  );
}

function renderScalar(
  parameter: CategoryParameter,
  field: ControllerField,
  invalid: boolean,
): ReactElement {
  const isNumeric = parameter.type === 'integer' || parameter.type === 'float';
  return (
    <input
      type={isNumeric ? 'number' : 'text'}
      className="control"
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={(e): void => field.onChange(e.target.value)}
      onBlur={field.onBlur}
      aria-label={parameter.name}
      aria-invalid={invalid || undefined}
      step={parameter.type === 'float' ? scaleStep(parameter.restrictions.precision) : undefined}
      min={parameter.restrictions.min}
      max={parameter.restrictions.max}
      minLength={parameter.restrictions.minLength}
      maxLength={parameter.restrictions.maxLength}
    />
  );
}

function renderRange(
  parameter: CategoryParameter,
  field: ControllerField,
  copy: StepCopy,
  invalid: boolean,
): ReactElement {
  const v = (field.value && typeof field.value === 'object' && !Array.isArray(field.value)
    ? field.value
    : { from: '', to: '' }) as { from?: string; to?: string };

  const update = (next: { from?: string; to?: string }): void => {
    field.onChange({ from: next.from ?? '', to: next.to ?? '' });
  };

  const step = parameter.type === 'float' ? scaleStep(parameter.restrictions.precision) : undefined;

  return (
    <span className="category-parameters-step__range">
      <input
        type="number"
        className="control"
        value={v.from ?? ''}
        onChange={(e): void => update({ ...v, from: e.target.value })}
        onBlur={field.onBlur}
        aria-label={interpolate(copy.rangeFrom, { name: parameter.name })}
        aria-invalid={invalid || undefined}
        step={step}
        min={parameter.restrictions.min}
        max={parameter.restrictions.max}
      />
      <span className="category-parameters-step__range-sep" aria-hidden>
        –
      </span>
      <input
        type="number"
        className="control"
        value={v.to ?? ''}
        onChange={(e): void => update({ ...v, to: e.target.value })}
        onBlur={field.onBlur}
        aria-label={interpolate(copy.rangeTo, { name: parameter.name })}
        aria-invalid={invalid || undefined}
        step={step}
        min={parameter.restrictions.min}
        max={parameter.restrictions.max}
      />
      {parameter.unit ? (
        <span className="category-parameters-step__range-unit">{parameter.unit}</span>
      ) : null}
    </span>
  );
}

export function toComboboxOption(entry: CategoryParameterDictionaryEntry): ComboboxOption {
  return { id: entry.id, label: entry.value, hint: entry.id };
}

export function toComboboxValue(
  parameter: CategoryParameter,
  raw: FormParameterValue,
): ComboboxValue | null {
  if (parameter.restrictions.multipleChoices) {
    if (Array.isArray(raw)) return raw.length === 0 ? null : { kind: 'dictionary', ids: raw };
    return null;
  }
  if (typeof raw !== 'string' || raw === '') return null;

  if (parameter.restrictions.customValuesEnabled) {
    // Text first, then an entry id (an older writer, or two entries sharing a
    // label) - the same lookup submit uses, so both name the same entry.
    const matched = findDictionaryEntryForFormValue(parameter, raw);
    return matched ? { kind: 'dictionary', ids: [matched.id] } : { kind: 'custom', text: raw };
  }
  // Plain dict single — RHF stores the entry id
  return { kind: 'dictionary', ids: [raw] };
}

export function fromComboboxValue(
  parameter: CategoryParameter,
  value: ComboboxValue | null,
): FormParameterValue {
  if (value === null) {
    return parameter.restrictions.multipleChoices ? [] : undefined;
  }
  if (value.kind === 'dictionary') {
    if (parameter.restrictions.multipleChoices) return value.ids;
    // A custom-values field stores TEXT (submit resolves it back to an entry
    // by its spelling); storing the picked id there sent the id as free text,
    // which the marketplace reads as the parameter being missing (#4038).
    const entry = parameter.dictionary?.find((e) => e.id === value.ids[0]);
    return entry ? dictionaryEntryFormValue(parameter, entry) : value.ids[0];
  }
  // custom-text — only meaningful when customValuesEnabled
  return value.text;
}

function describeFilter(
  parameter: CategoryParameter,
  parentValues: CategoryParameterFormValues,
  allParameters: readonly CategoryParameter[],
  copy: StepCopy,
  formatNumber: (value: number) => string,
): ReactNode {
  if (!parameter.dependsOn || parameter.type !== 'dictionary' || !parameter.dictionary) {
    return null;
  }
  const visible = visibleDictionaryEntries(parameter, parentValues, allParameters);
  if (visible.length === parameter.dictionary.length) return null;
  return interpolate(copy.filteredByParent, {
    visible: formatNumber(visible.length),
    total: formatNumber(parameter.dictionary.length),
  });
}

function scaleStep(precision: number | undefined): string | undefined {
  if (precision === undefined || precision <= 0) return undefined;
  return `0.${'0'.repeat(precision - 1)}1`;
}
