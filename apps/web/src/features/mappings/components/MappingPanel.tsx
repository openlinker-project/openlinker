/**
 * MappingPanel
 *
 * Generic panel for displaying and editing a list of source→target mappings.
 * Used for status, carrier, and payment mapping panels on the connection
 * mappings page.
 *
 * @module apps/web/src/features/mappings/components
 */

import { useClientList } from '../../../shared/hooks/use-client-list';
import { ClientListNoMatches, ClientListPager, ClientListSearch } from '../../../shared/ui/client-list-controls';
import { useState, useEffect, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { Button } from '../../../shared/ui/button';
import { Combobox, type ComboboxOption, type ComboboxValue } from '../../../shared/ui/combobox';
import { ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import type { MappingOption } from '../api/mappings.types';
import { captureDemoEvent } from '../../demo';
import { getMessages, interpolate, renderRich, useMessages, usePlural } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';

export interface MappingRow {
  sourceValue: string;
  targetValue: string;
}

interface MappingPanelProps {
  title: string;
  /** Stable machine key for analytics — independent of the display `title` (#1875). */
  mappingKind: string;
  description: string;
  sourceLabel: string;
  targetLabel: string;
  sourceOptions: MappingOption[];
  targetOptions: MappingOption[];
  /** Current saved state from the server. */
  savedRows: MappingRow[];
  /** Called with the full replacement list when the user saves. */
  onSave: (rows: MappingRow[]) => void;
  isSaving: boolean;
  saveError: Error | null;
  optionsLoading: boolean;
  optionsError: Error | null;
  /**
   * Deep-link pre-focus (#1794): a source value to pre-select in the add-row
   * form and scroll/highlight, so an operator arriving from the order-detail
   * "Add mapping" fix-it link lands on the exact unmapped method. Ignored when
   * the value is already mapped or absent from the loaded source options.
   */
  focusSourceValue?: string | null;
  /** Human label for `focusSourceValue`, used in the pre-focus hint copy. */
  focusSourceName?: string | null;
  /**
   * Failure loading this tab's saved-mapping data (#1784 follow-up I2). Rendered
   * as an inline panel error with a retry so one tab's data failure never tears
   * down the pairing strip or the sibling tabs. Distinct from `optionsError`,
   * which is the dropdown-option-list failure.
   */
  dataError?: Error | null;
  /** Retry the saved-mapping data load (paired with `dataError`). */
  onRetryData?: () => void;
  /**
   * Reports the panel's dirty (unsaved-edits) state up so the page can guard a
   * tab switch that would discard staged rows (#1784 follow-up I3).
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Precise per-tab empty-state copy (#1784 follow-up S15). Falls back to a
   * generic message so a caller that omits it still renders sensibly.
   */
  emptyStateMessage?: string;
  /**
   * Suffix appended to `kind === 'dynamic'` options to explain the runtime
   * behaviour (#517). Platform-neutral (#1784): the caller passes the resolved
   * source label, e.g. ` - exact Allegro cost`. Defaults to a generic cue so
   * the dynamic option is still distinguishable if a caller omits it.
   */
  dynamicOptionSuffix?: string;
}

/**
 * Truncates a long stable id (Allegro UUIDs are 36 chars) to 8 + "…" so it
 * fits inline next to the human label without dominating the row. Short
 * values (like PrestaShop carrier ids `5`, `12`) render verbatim — the
 * length guard short-circuits anything ≤ 9 chars (#474).
 */
/**
 * The muted cue for a derived option (#2607). Says what OpenLinker reads the
 * option as, so a state that reads as something unexpected is visible before
 * an order lands in it rather than after.
 */
function derivedCue(derivedValue: string): string {
  return interpolate(getMessages('mappings').mappingPanel.derivedCue, { value: derivedValue });
}

function shortValue(value: string): string {
  return value.length <= 9 ? value : `${value.slice(0, 8)}…`;
}

/**
 * Renders a `MappingOption` with the human label as the primary text and a
 * faded mono id-hint when the value differs from the label (#474). When
 * `value === label` (degraded data - adapter fell back to using the id as
 * the name), render a single label and skip the redundant hint.
 *
 * Dynamic-kind options (#517) carry a muted `suffix` explaining the runtime
 * behaviour. The suffix is resolved by the caller (platform-neutral, #1784)
 * and lives outside the mono id-hint span so it stays in the body sans, not
 * the monospace id treatment.
 */
function renderOptionLabel(option: MappingOption, suffix: string): ReactNode {
  const dynamicSuffix =
    option.kind === 'dynamic' ? (
      <span className="mapping-option__dynamic-suffix">{suffix}</span>
    ) : null;
  const derivedSuffix =
    option.derivedValue === undefined ? null : (
      <span className="mapping-option__derived-suffix">{derivedCue(option.derivedValue)}</span>
    );

  if (option.label === option.value) {
    return (
      <>
        {option.label}
        {dynamicSuffix}
        {derivedSuffix}
      </>
    );
  }
  return (
    <>
      {option.label}{' '}
      <span className="mapping-id-hint mono-text">{shortValue(option.value)}</span>
      {dynamicSuffix}
      {derivedSuffix}
    </>
  );
}

/**
 * Maps a `MappingOption[]` into the searchable-combobox option shape (#1784
 * follow-up I8). The raw id is kept OUT of the visible label — it lives in the
 * combobox `hint` (rendered mono-muted) so 50+ Allegro delivery methods stay
 * scannable by name. Sorted by label for the same reason. The dynamic-kind
 * runtime cue is appended to the label so it survives free-text search.
 */
function toComboOptions(options: MappingOption[], suffix: string): ComboboxOption[] {
  return options
    .map((o) => ({
      id: o.value,
      label:
        (o.kind === 'dynamic' ? `${o.label}${suffix}` : o.label) +
        (o.derivedValue === undefined ? '' : derivedCue(o.derivedValue)),
      hint: o.value === o.label ? undefined : shortValue(o.value),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Single-select combobox value → the underlying option id (or ''). */
function comboSelectedId(value: ComboboxValue | null): string {
  return value?.kind === 'dictionary' ? (value.ids[0] ?? '') : '';
}

export function MappingPanel({
  title,
  mappingKind,
  description,
  sourceLabel,
  targetLabel,
  sourceOptions,
  targetOptions,
  savedRows,
  onSave,
  isSaving,
  saveError,
  optionsLoading,
  optionsError,
  focusSourceValue,
  focusSourceName,
  dataError = null,
  onRetryData,
  onDirtyChange,
  emptyStateMessage,
  dynamicOptionSuffix: dynamicOptionSuffixProp,
}: MappingPanelProps): ReactElement {
  const copy = useMessages('mappings').mappingPanel;
  const plural = usePlural();
  const dynamicOptionSuffix = dynamicOptionSuffixProp ?? copy.defaultDynamicSuffix;
  const [localRows, setLocalRows] = useState<MappingRow[]>(savedRows);
  const [pendingSource, setPendingSource] = useState('');
  const [pendingTarget, setPendingTarget] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [focusApplied, setFocusApplied] = useState(false);
  const sourceSelectRef = useRef<HTMLButtonElement>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const wasSaving = useRef(false);
  const sentCount = useRef(0);

  // Track dirty state by comparing local rows to saved rows
  const isDirty =
    localRows.length !== savedRows.length ||
    localRows.some(
      (row, i) =>
        row.sourceValue !== savedRows[i]?.sourceValue ||
        row.targetValue !== savedRows[i]?.targetValue,
    );

  // Sync local rows when the SAVED CONTENT changes (after a successful save /
  // refetch) - keyed on a content signature, not the array identity. The page
  // rebuilds `savedRows` via `.map()` on every render, so keying on identity
  // would wipe staged edits on any unrelated parent re-render - e.g. the
  // page-level dirty-guard state update this panel itself triggers via
  // `onDirtyChange` (#1784 follow-up I3).
  const savedSignature = savedRows
    .map((r) => `${r.sourceValue}\u0000${r.targetValue}`)
    .join('\u0001');
  // Resync only when the saved CONTENT changes; `savedRows` identity is
  // intentionally unstable per parent render, so it is not a dependency here.
  useEffect(() => {
    setLocalRows(savedRows);
  }, [savedSignature]);

  // Clear confirmation after a successful save: the panel was saving, the save
  // did not fail, so what is on screen now is what the server holds.
  useEffect(() => {
    if (isSaving) {
      wasSaving.current = true;
      setSavedCount(null);
      return;
    }
    if (wasSaving.current) {
      wasSaving.current = false;
      if (!saveError) setSavedCount(sentCount.current);
    }
  }, [isSaving, saveError]);

  // Surface the dirty signal up for the page-level discard guard (#1784 I3).
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  // On unmount (e.g. tab switch), clear this tab's dirty flag.
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Deep-link pre-focus (#1794): once options have loaded, pre-select the
  // requested source value in the add-row form and scroll/focus it. Runs at
  // most once, and no-ops when the method is already mapped or unknown.
  useEffect(() => {
    if (focusApplied || !focusSourceValue || optionsLoading || optionsError) return;
    setFocusApplied(true);
    const inSource = sourceOptions.some((o) => o.value === focusSourceValue);
    const alreadyMapped = savedRows.some((r) => r.sourceValue === focusSourceValue);
    if (!inSource || alreadyMapped) return;
    setPendingSource(focusSourceValue);
    const el = sourceSelectRef.current;
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.focus();
    }
  }, [focusApplied, focusSourceValue, optionsLoading, optionsError, sourceOptions, savedRows]);

  function handleAddRow(): void {
    if (!pendingSource || !pendingTarget) return;
    if (localRows.some((r) => r.sourceValue === pendingSource)) {
      setAddError(copy.duplicateSource);
      return;
    }
    setAddError(null);
    setSavedCount(null);
    setLocalRows((prev) => [...prev, { sourceValue: pendingSource, targetValue: pendingTarget }]);
    setPendingSource('');
    setPendingTarget('');
  }

  function handleDiscard(): void {
    setLocalRows(savedRows);
    setAddError(null);
  }

  function handleDeleteRow(sourceValue: string): void {
    setSavedCount(null);
    setLocalRows((prev) => prev.filter((r) => r.sourceValue !== sourceValue));
  }

  function handleSave(): void {
    captureDemoEvent('demo_mapping_save_attempted', { mappingKind });
    sentCount.current = localRows.length;
    onSave(localRows);
  }

  // O(1) row → option lookups instead of a linear `.find` per cell per render
  // (#1784 follow-up S16).
  const sourceOptionByValue = useMemo(() => {
    const map = new Map<string, MappingOption>();
    for (const o of sourceOptions) map.set(o.value, o);
    return map;
  }, [sourceOptions]);
  const targetOptionByValue = useMemo(() => {
    const map = new Map<string, MappingOption>();
    for (const o of targetOptions) map.set(o.value, o);
    return map;
  }, [targetOptions]);

  // Source options not already mapped. Memoized so the O(rows x options)
  // filter doesn't re-run on unrelated re-renders (#1784 follow-up). Declared
  // before the early returns so the hook order stays stable across renders.
  const mappedSourceValues = useMemo(
    () => new Set(localRows.map((r) => r.sourceValue)),
    [localRows],
  );
  const availableSourceOptions = useMemo(
    () => sourceOptions.filter((o) => !mappedSourceValues.has(o.value)),
    [sourceOptions, mappedSourceValues],
  );
  const sourceComboOptions = useMemo(
    () => toComboOptions(availableSourceOptions, dynamicOptionSuffix),
    [availableSourceOptions, dynamicOptionSuffix],
  );
  const targetComboOptions = useMemo(
    () => toComboOptions(targetOptions, dynamicOptionSuffix),
    [targetOptions, dynamicOptionSuffix],
  );

  // Declared before the early returns so the hook order stays stable.
  const rowList = useClientList(localRows, (r) => {
    const o = sourceOptionByValue.get(r.sourceValue);
    const t = targetOptionByValue.get(r.targetValue);
    return `${o?.label ?? ''} ${r.sourceValue} ${t?.label ?? ''} ${r.targetValue}`;
  }, 50);

  if (dataError) {
    return (
      <ErrorState
        title={copy.dataErrorTitle}
        message={describeApiError(dataError, 'mappings')}
        action={
          onRetryData ? (
            <Button tone="secondary" onClick={onRetryData}>
              {copy.retry}
            </Button>
          ) : undefined
        }
      />
    );
  }

  if (optionsLoading) {
    return (
      <LoadingState
        liveRegion="off"
        title={interpolate(copy.loading.title, { title: title.toLowerCase() })}
        message={copy.loading.message}
      />
    );
  }

  if (optionsError) {
    return <ErrorState title={copy.optionsErrorTitle} message={describeApiError(optionsError, 'mappings')} />;
  }

  const noSourcesLeft = availableSourceOptions.length === 0;

  // Deep-link pre-focus target (#1794) is "actionable" only while it remains an
  // unmapped, known source value — drives the hint copy + select highlight.
  const focusActionable = Boolean(
    focusSourceValue &&
      sourceOptions.some((o) => o.value === focusSourceValue) &&
      !localRows.some((r) => r.sourceValue === focusSourceValue),
  );
  const focusLabel = focusSourceName ?? focusSourceValue ?? '';

  // Rows that exist only on screen (added or retargeted, not yet saved) and
  // saved rows the operator removed: together the pending change count.
  const savedKeys = new Set(savedRows.map((r) => `${r.sourceValue}\u0000${r.targetValue}`));
  const stagedSources = new Set(
    localRows
      .filter((r) => !savedKeys.has(`${r.sourceValue}\u0000${r.targetValue}`))
      .map((r) => r.sourceValue),
  );
  const localSources = new Set(localRows.map((r) => r.sourceValue));
  const removedCount = savedRows.filter((r) => !localSources.has(r.sourceValue)).length;
  const changeCount = stagedSources.size + removedCount;
  const canAdd = Boolean(pendingSource && pendingTarget);

  return (
    <div className="panel panel--dense">
      <div className="panel__header">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h3 className="section-title">{title}</h3>
        </div>
        {isDirty && (
          <span className="status-badge status-badge--warning" aria-live="polite">
            {copy.unsaved}
          </span>
        )}
      </div>

      <p className="muted-text" style={{ marginBottom: '1rem' }}>{description}</p>

      {/* Suppressed while the deep-link focus hint (#1794) is showing below —
          otherwise two role="status" live regions would announce together
          for a connection with zero carrier mappings and an unmapped method. */}
      {localRows.length === 0 && !focusActionable ? (
        <p className="muted-text" role="status" aria-live="polite">
          {emptyStateMessage ?? copy.defaultEmpty}
        </p>
      ) : localRows.length === 0 ? null : (
        <>
        <ClientListSearch list={rowList} total={localRows.length} />
        <ClientListNoMatches list={rowList} />
        <table className="data-table data-table--stackable" aria-label={interpolate(copy.tableLabel, { title })}>
          <thead>
            <tr>
              <th>{sourceLabel}</th>
              <th>{targetLabel}</th>
              <th aria-label={copy.actions} />
            </tr>
          </thead>
          <tbody>
            {rowList.pageItems.map((row) => {
              const sourceOption = sourceOptionByValue.get(row.sourceValue) ?? null;
              const targetOption = targetOptionByValue.get(row.targetValue) ?? null;
              return (
                <tr
                  key={row.sourceValue}
                  className={stagedSources.has(row.sourceValue) ? 'mapping-row--staged' : undefined}
                >
                  <td data-label={sourceLabel}>
                    {sourceOption ? (
                      renderOptionLabel(sourceOption, dynamicOptionSuffix)
                    ) : (
                      <span className="mono-text">{row.sourceValue}</span>
                    )}
                    {stagedSources.has(row.sourceValue) && (
                      <span className="mapping-row__chip">{copy.notSavedChip}</span>
                    )}
                  </td>
                  <td data-label={targetLabel}>
                    {targetOption ? (
                      renderOptionLabel(targetOption, dynamicOptionSuffix)
                    ) : (
                      <span className="mono-text">{row.targetValue}</span>
                    )}
                  </td>
                  <td className="data-table__cell--actions">
                    <Button
                      tone="ghost"
                      aria-label={interpolate(copy.removeLabel, { source: sourceOption?.label ?? copy.orphanedSource })}
                      onClick={() => { handleDeleteRow(row.sourceValue); }}
                    >
                      {copy.remove}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <ClientListPager list={rowList} />
        </>
      )}

      {/* Deep-link pre-focus hint (#1794) */}
      {focusActionable && (
        <p className="mapping-panel__focus-hint" role="status" aria-live="polite">
          {renderRich(
            copy.focusHint,
            { strong: (chunk) => <strong>{chunk}</strong> },
            { source: focusLabel, target: targetLabel.toLowerCase() },
          )}
        </p>
      )}

      {/* Add row form — searchable comboboxes (#1784 I8) so 50+ options stay
          scannable by label; the raw id lives in the option hint, not the text. */}
      <div className="toolbar" style={{ marginTop: '1rem', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div className="mapping-panel__add-field">
          <Combobox
            ref={sourceSelectRef}
            ariaLabel={interpolate(copy.select, { label: sourceLabel })}
            className={focusActionable ? 'mapping-panel__source-select--focus' : undefined}
            options={sourceComboOptions}
            value={pendingSource ? { kind: 'dictionary', ids: [pendingSource] } : null}
            onChange={(next) => { setPendingSource(comboSelectedId(next)); }}
            placeholder={interpolate(copy.select, { label: sourceLabel })}
            disabled={noSourcesLeft}
          />
          {noSourcesLeft && (
            <p className="muted-text mapping-panel__add-hint" role="status">
              {copy.allMapped}
            </p>
          )}
        </div>

        <Combobox
          ariaLabel={interpolate(copy.select, { label: targetLabel })}
          options={targetComboOptions}
          value={pendingTarget ? { kind: 'dictionary', ids: [pendingTarget] } : null}
          onChange={(next) => { setPendingTarget(comboSelectedId(next)); }}
          placeholder={interpolate(copy.select, { label: targetLabel })}
        />

        <Button
          tone="secondary"
          disabled={!canAdd}
          aria-describedby={canAdd || noSourcesLeft ? undefined : 'mapping-panel-add-hint'}
          onClick={handleAddRow}
        >
          {copy.add}
        </Button>
      </div>

      {!canAdd && !noSourcesLeft && (
        <p id="mapping-panel-add-hint" className="muted-text mapping-panel__add-hint">
          {interpolate(copy.addDisabledHint, {
            source: sourceLabel,
            target: targetLabel,
          })}
        </p>
      )}

      {addError && (
        <p className="error-message" role="alert" style={{ marginTop: '0.25rem' }}>
          {addError}
        </p>
      )}

      {saveError && (
        <p className="error-message" role="alert" style={{ marginTop: '0.5rem' }}>
          {describeApiError(saveError, 'mappings')}
        </p>
      )}

      {savedCount !== null && !isDirty && !saveError && (
        <p className="mapping-panel__saved" role="status" aria-live="polite">
          {savedCount === 0 ? copy.savedNone : plural(savedCount, copy.savedCount)}
        </p>
      )}

      <div
        className={`mapping-panel__bar${isDirty ? ' mapping-panel__bar--dirty' : ''}`}
        data-testid="mapping-unsaved-bar"
      >
        {isDirty && (
          <div className="mapping-panel__bar-text">
            <strong>{plural(changeCount, copy.unsavedCount)}</strong>
            <span className="muted-text">{copy.unsavedBarHint}</span>
          </div>
        )}
        <div className="mapping-panel__bar-actions">
          {isDirty && (
            <Button tone="secondary" disabled={isSaving} onClick={handleDiscard}>
              {copy.discard}
            </Button>
          )}
          {saveError && (
            <Button tone="secondary" disabled={isSaving} onClick={handleSave}>
              {copy.tryAgain}
            </Button>
          )}
          <Button
            tone={isDirty ? 'primary' : 'secondary'}
            disabled={!isDirty || isSaving}
            onClick={handleSave}
          >
            {isSaving ? copy.saving : copy.save}
          </Button>
        </div>
      </div>
    </div>
  );
}
