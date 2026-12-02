/**
 * Carrier label rule (#4387, 4.2)
 *
 * "Carrier label" is the holder connection's existing `autoDispatch` (#3340):
 * `office` is `enabled: false`, `accept` is `enabled: true` with the size,
 * weight and box. The write goes through the wizard's own mutation, which
 * sends only `autoDispatch` as a server-merged `configPatch`, so no other
 * config key can change and a pack-policy save at the same moment survives.
 *
 * Saving "accept" needs a fallback weight, as the wizard does (epic decision):
 * choosing it with no saved weight opens the fields and waits, writing nothing
 * until the weight is valid. Switching to `office` keeps the size, weight and
 * box. The group is disabled while a write is pending so two of its own
 * writes to `autoDispatch` never race each other.
 *
 * @module features/packing-rules/components
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';

import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import {
  readAutoDispatch,
  useSetAutoDispatchMutation,
  type AutoDispatchSettings,
} from '../../oms-onboarding';
import {
  LockerSizeValues,
  labelDraftFrom,
  labelSettingsFromDraft,
  type LabelDraft,
  type LabelDraftProblem,
  type LabelWhen,
  type LockerSize,
  type SizeChoice,
} from '../lib/label-rule';
import { PackingGlyph } from './packing-rules-icons';
import { PackingRuleGroup } from './packing-rule-group';
import type { PackingRulesContext } from './packing-rules';

export function LabelRule({ context }: { context: PackingRulesContext }): ReactElement {
  const copy = useMessages('packing-rules').labelWhen;
  const { connection } = context;
  const saved = useMemo(() => readAutoDispatch(connection.config), [connection.config]);
  const mutation = useSetAutoDispatchMutation();

  const [draft, setDraft] = useState<LabelDraft>(() => labelDraftFrom(saved));
  // "accept" chosen but not saved yet, because the weight is still missing.
  const [pendingAccept, setPendingAccept] = useState(false);
  const [problem, setProblem] = useState<LabelDraftProblem | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);

  // A switched connection or a value saved elsewhere (the wizard) re-seeds the form.
  useEffect(() => {
    setDraft(labelDraftFrom(saved));
    setPendingAccept(false);
    setProblem(null);
  }, [connection.id, saved]);

  const value: LabelWhen = saved?.enabled === true || pendingAccept ? 'accept' : 'office';
  const busy = mutation.isPending;

  const save = (settings: AutoDispatchSettings): void => {
    setFailure(null);
    mutation.mutate(
      { kind: 'save', packingConnectionId: connection.id, settings },
      {
        onSuccess: () => {
          setPendingAccept(false);
          context.onSaved();
        },
        onError: (error) => setFailure(error),
      }
    );
  };

  const saveFromDraft = (next: LabelDraft): void => {
    const result = labelSettingsFromDraft(next);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setProblem(null);
    // Nothing changed since the last save (a blur without an edit): no write, no "Saved".
    const current = labelDraftFrom(saved);
    const unchanged =
      saved?.enabled === true &&
      current.size === next.size &&
      current.weight === next.weight &&
      labelDraftFrom({ enabled: true, ...result.settings }).box === current.box;
    if (unchanged) return;
    save({ enabled: true, ...result.settings });
  };

  const choose = (next: LabelWhen): void => {
    if (next === value) return;
    setFailure(null);
    if (next === 'office') {
      setPendingAccept(false);
      setProblem(null);
      // Off keeps the size, weight and box: the choice is to stop buying, not to forget how.
      mutation.mutate(
        { kind: 'setEnabled', packingConnectionId: connection.id, enabled: false },
        { onSuccess: () => context.onSaved(), onError: (error) => setFailure(error) }
      );
      return;
    }
    const result = labelSettingsFromDraft(draft);
    if (result.ok) {
      saveFromDraft(draft);
    } else {
      // Show the fields and say what is missing; nothing is written yet.
      setPendingAccept(true);
      setProblem(result.problem);
    }
  };

  const update = (patch: Partial<LabelDraft>, saveNow: boolean): void => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (saveNow && value === 'accept') saveFromDraft(next);
  };

  const sizeOptions: readonly LockerSize[] = LockerSizeValues;
  const customCode = draft.customTemplate;

  return (
    <PackingRuleGroup<LabelWhen>
      name="rule-labelWhen"
      title={copy.title}
      description={copy.description}
      options={[
        { value: 'office', title: copy.office.title, hint: copy.office.hint, tag: copy.office.tag },
        { value: 'accept', title: copy.accept.title, hint: copy.accept.hint },
      ]}
      value={value}
      onChange={choose}
      disabled={context.disabled || busy}
      disabledTitle={context.disabledTitle}
    >
      {value === 'accept' ? (
        <div className="packing-rule__more">
          <p className="packing-rule__fine">{copy.more.note}</p>
          <div className="packing-rule__row">
            <label className="packing-rule__field">
              <span>{copy.more.size}</span>
              <select
                value={draft.size}
                disabled={context.disabled || busy}
                onChange={(event) => update({ size: event.target.value as SizeChoice }, true)}
              >
                {draft.size === '' ? <option value="">{copy.more.sizeNone}</option> : null}
                {sizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
                {draft.size === 'custom' ? (
                  <option value="custom">{interpolate(copy.more.sizeOther, { code: customCode })}</option>
                ) : null}
              </select>
            </label>
            <label className="packing-rule__field">
              <span>{copy.more.weight}</span>
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={draft.weight}
                aria-invalid={problem === 'weight-required' || problem === 'weight-invalid'}
                disabled={context.disabled || busy}
                onChange={(event) => update({ weight: event.target.value }, false)}
                onBlur={() => saveFromDraft(draft)}
              />
            </label>
          </div>
          <div className="packing-rule__row">
            <label className="packing-rule__field">
              <span>{copy.more.box}</span>
              <input
                value={draft.box}
                placeholder={copy.more.boxPlaceholder}
                aria-invalid={problem === 'box-invalid' || problem === 'box-range'}
                disabled={context.disabled || busy}
                onChange={(event) => update({ box: event.target.value }, false)}
                onBlur={() => saveFromDraft(draft)}
              />
            </label>
          </div>
          {problem !== null ? (
            <p className="packing-rule__note packing-rule__note--warn" role="alert">
              <PackingGlyph name="alert" />
              <span>{copy.problems[problem]}</span>
            </p>
          ) : null}
        </div>
      ) : null}
      {failure !== null ? (
        <p className="packing-rule__note packing-rule__note--err" role="alert">
          <PackingGlyph name="alert" />
          <span>
            {copy.saveFailed} {describeApiError(failure)}
          </span>
        </p>
      ) : null}
    </PackingRuleGroup>
  );
}
