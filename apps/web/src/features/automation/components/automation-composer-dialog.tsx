/**
 * The automation composer (#2365, redesigned in #4402-#4405)
 *
 * One sentence read top to bottom - When / Only if / Then / From - for create,
 * edit and duplicate. Form state is React Hook Form + Zod.
 *
 * Properties that are load-bearing:
 *
 * **The frontend holds no legality matrix.** Actions and condition fields come
 * from `vocabulary.triggers[]` for the selected trigger. The cap on steps is the
 * vocabulary's `stepBounds.max`, never a literal.
 *
 * **The trigger of a saved rule never changes.** The select is locked on edit;
 * the way to another event is a duplicate. Changing the trigger of a NEW rule
 * drops the steps and conditions the new event does not allow, and says how
 * many it dropped.
 *
 * **An edit sends the whole definition** (`PUT`), and every save that switches
 * on a rule with a money step carries the acknowledgement, an unchanged
 * re-save included, because the backend refuses an arming save without it.
 *
 * **The duplicate check is advisory.** The server's 409 stays the authority; the
 * check only names the rule earlier. A refusal still lands on the row that
 * caused it.
 *
 * **Errors appear only after the first save attempt**, and the save button is
 * `aria-disabled` rather than `disabled` so that attempt can happen.
 *
 * @module apps/web/src/features/automation/components
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, SidePanel } from '@openlinker/ui';
import { useConnectionsQuery, type Connection } from '../../connections';
import { takesOrders } from '../../mailboxes';
import { interpolate, usePlural, useMessages } from '../../../shared/i18n';
import { describeAutomationWriteError } from '../lib/automation-write-error';
import {
  createAutomationComposerSchema,
  newActionDraft,
  toActionInput,
  toConditionsInput,
  type AutomationActionDraft,
  type AutomationComposerValues,
} from '../lib/automation-composer.schema';
import { ruleToValues } from '../lib/automation-draft';
import { findDuplicateRule } from '../lib/automation-duplicate';
import { draftNeedsDryRun, fingerprintDraft, resolveDryRunGate } from '../lib/dry-run-verdict';
import { useAllAutomationRulesQuery } from '../hooks/use-all-automation-rules-query';
import { useAutomationConnectionLookup } from '../hooks/use-automation-connection-lookup';
import { useCreateAutomationMutation } from '../hooks/use-create-automation-mutation';
import { useEvaluateAutomationMutation } from '../hooks/use-evaluate-automation-mutation';
import { useReplaceAutomationMutation } from '../hooks/use-replace-automation-mutation';
import { useRuleDisplayName } from '../hooks/use-rule-display-name';
import {
  AUTOMATION_CARRIER_CAPABILITY,
  type AutomationRule,
  type AutomationTrigger,
  type AutomationVocabulary,
} from '../api/automation.types';
import { AutomationDryRunPanel } from './automation-dry-run-panel';
import { AutomationChannelScope } from './automation-channel-scope';
import { AutomationComposerConditions } from './automation-composer-conditions';
import { AutomationComposerFrom } from './automation-composer-from';
import { AutomationComposerSteps } from './automation-composer-steps';
import { AutomationComposerWhen } from './automation-composer-when';
import { AutoIcon } from './automation-icons';
import { AutomationNote } from './automation-note';

export interface AutomationComposerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: AutomationTrigger;
  vocabulary: AutomationVocabulary;
  /** Pre-fill the suggested rule (packed -> tell the marketplace), inactive. */
  prefillSuggested?: boolean;
  /** Edit this saved rule in place. */
  rule?: AutomationRule;
  /** Start a new, switched-off rule from this one. */
  duplicateOf?: AutomationRule;
}

/**
 * Carrier accounts for the label step.
 *
 * `ShippingProviderManager` is a MANIFEST capability, not a `CoreCapabilityValues`
 * member - capability is open at the registry boundary (#576). Active only,
 * stable order.
 */
export function selectCarrierConnections(connections: readonly Connection[]): Connection[] {
  return connections
    .filter(
      (connection) =>
        connection.status === 'active' &&
        connection.enabledCapabilities.includes(AUTOMATION_CARRIER_CAPABILITY),
    )
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id));
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * The steps a fresh composer opens with.
 *
 * A new rule starts on "send an email" where the event allows it (the design's
 * default), else on the event's first legal action. The suggestion is the one
 * step "tell the marketplace", filtered by the matrix: a suggestion that
 * submits an illegal pair is worse than no suggestion. A rule with zero steps is
 * refused server-side, so the result is never empty.
 */
export function seedActions(
  legalActions: readonly string[],
  prefillSuggested: boolean,
): AutomationActionDraft[] {
  if (prefillSuggested && legalActions.includes('relay-status-to-source')) {
    return [{ ...newActionDraft(), action: 'relay-status-to-source' }];
  }
  const first = legalActions.includes('send-email') ? 'send-email' : legalActions[0];
  const draft = newActionDraft();
  return [
    first === undefined
      ? draft
      : ({ ...draft, action: first } as AutomationActionDraft),
  ];
}

function blankValues(
  trigger: AutomationTrigger,
  legalActions: readonly string[],
  prefillSuggested: boolean,
  suggestedName: string,
): AutomationComposerValues {
  return {
    name: prefillSuggested ? suggestedName : '',
    trigger,
    triggerConfigValue: '24',
    channelScope: 'all',
    channelIds: [],
    conditions: [],
    actions: seedActions(legalActions, prefillSuggested),
    isActive: false,
    moneyAcknowledged: false,
    effectiveFrom: today(),
    effectiveTo: '',
  };
}

const FORM_ID = 'automation-composer-form';

export function AutomationComposerDialog({
  open,
  onOpenChange,
  trigger: initialTrigger,
  vocabulary,
  prefillSuggested = false,
  rule,
  duplicateOf,
}: AutomationComposerDialogProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.composer;
  const plural = usePlural();
  const connectionsQuery = useConnectionsQuery();
  const rulesQuery = useAllAutomationRulesQuery();
  const lookup = useAutomationConnectionLookup();
  const createRule = useCreateAutomationMutation();
  const replaceRule = useReplaceAutomationMutation();
  const evaluate = useEvaluateAutomationMutation();

  const editing = rule !== undefined;
  // A seeded rule's stored name is English; the field shows it in the operator's
  // language, and an untouched field saves the stored name back so it stays seeded.
  const displayName = useRuleDisplayName();
  const [droppedNote, setDroppedNote] = useState<string | null>(null);
  // The draft the dry run was evidence FOR. Cleared with the form: evidence
  // about a discarded draft is evidence about nothing.
  const [testedFingerprint, setTestedFingerprint] = useState<string | null>(null);

  const [activeTrigger, setActiveTrigger] = useState<AutomationTrigger>(initialTrigger);
  const triggerVocab = vocabulary.triggers.find((entry) => entry.value === activeTrigger);
  const legalActions = useMemo(() => triggerVocab?.legalActions ?? [], [triggerVocab]);
  const legalFields = triggerVocab?.legalConditionFields ?? [];
  // #4472: the channels are the rule's own section, never an "only if" row.
  const conditionFields = legalFields.filter((field) => field !== 'sourceConnection');
  const configKey = triggerVocab?.configKey ?? null;

  const schema = useMemo(
    () => createAutomationComposerSchema(messages.composerSchema, { requiresHours: configKey !== null }),
    [messages.composerSchema, configKey],
  );

  const form = useForm<AutomationComposerValues>({
    resolver: zodResolver(schema),
    defaultValues: blankValues(initialTrigger, legalActions, prefillSuggested, copy.createTitle),
  });
  const { control, formState, handleSubmit, register, reset, setError, setValue, watch } = form;
  const conditionArray = useFieldArray({ control, name: 'conditions' });
  const actionArray = useFieldArray({ control, name: 'actions' });

  const conditions = watch('conditions');
  const channelScope = watch('channelScope');
  const channelIds = watch('channelIds');
  const actions = watch('actions');
  const isActive = watch('isActive');
  const moneyAcknowledged = watch('moneyAcknowledged');
  const triggerConfigValue = watch('triggerConfigValue');
  const effectiveTo = watch('effectiveTo');
  const trigger = watch('trigger') as AutomationTrigger;
  // The button reads as unavailable while the form is invalid, but stays
  // clickable so the first attempt can reveal what is wrong.
  const valid = schema.safeParse(watch()).success;

  const resetCreate = createRule.reset;
  const resetReplace = replaceRule.reset;
  const resetEvaluate = evaluate.reset;

  // Re-seed each time the dialog opens. The draft is deliberately short-lived.
  useEffect(() => {
    if (!open) return;
    const source = rule ?? duplicateOf;
    const sourceVocab = vocabulary.triggers.find((entry) => entry.value === (source?.trigger ?? initialTrigger));
    const fromRule = source ? ruleToValues(source, sourceVocab?.configKey ?? null) : null;
    const values =
      fromRule !== null && source
        ? duplicateOf && !rule
          ? {
              ...fromRule,
              name: interpolate(copy.copySuffix, { name: displayName(source.name) }),
              // A copy is not the seeded rule: only one rule may carry a template's wording.
              actions: fromRule.actions.map((action) => ({ ...action, buyerEmailTemplate: '' })),
              isActive: false,
              moneyAcknowledged: false,
              effectiveFrom: today(),
              effectiveTo: '',
            }
          : { ...fromRule, name: displayName(fromRule.name) }
        : blankValues(initialTrigger, sourceVocab?.legalActions ?? legalActions, prefillSuggested, messages.suggestions.ruleName);
    reset(values);
    setActiveTrigger(values.trigger as AutomationTrigger);
    setDroppedNote(null);
    resetCreate();
    resetReplace();
    resetEvaluate();
    setTestedFingerprint(null);
    // `legalActions` / `copy` are derived from the very inputs listed.
  }, [open, rule?.id, duplicateOf?.id, initialTrigger, prefillSuggested]);

  const currentFingerprint = fingerprintDraft({ trigger, triggerConfigValue, conditions, actions, channelScope, channelIds });
  // Keyed on `irreversible` ALONE - never `isActive && irreversible`. See
  // `draftNeedsDryRun` for why gating on arming is bypassable in two clicks.
  const needsDryRun = draftNeedsDryRun(actions, vocabulary.actions);
  const gate = resolveDryRunGate({ needsDryRun, testedFingerprint, currentFingerprint });

  const carriers = selectCarrierConnections(connectionsQuery.data ?? []);
  const allConnections = connectionsQuery.data ?? [];
  const orderSources = allConnections.filter(takesOrders);
  const allRules = rulesQuery.data?.items ?? [];

  // An action this build cannot classify is NOT treated as irreversible:
  // demanding consent for a step neither side can name would be hollow. The
  // backend applies its own gate regardless.
  const hasIrreversibleAction = actions.some(
    (draft) => vocabulary.actions.find((entry) => entry.action === draft.action)?.irreversible === true,
  );
  const needsMoneyAck = isActive && hasIrreversibleAction;

  const duplicate = useMemo(
    () =>
      findDuplicateRule({
        values: {
          name: '',
          trigger,
          triggerConfigValue,
          channelScope,
          channelIds,
          conditions,
          actions,
          isActive,
          moneyAcknowledged,
          effectiveFrom: watch('effectiveFrom'),
          effectiveTo,
        },
        configKey,
        editingId: rule?.id,
        rules: allRules,
      }),
    // `watch` returns the live value; the listed fields are what the check reads.
    [trigger, triggerConfigValue, channelScope, channelIds, conditions, actions, effectiveTo, watch('effectiveFrom'), configKey, rule?.id, allRules],
  );

  const mutationError = createRule.error ?? replaceRule.error;
  const refusal = mutationError ? describeAutomationWriteError(mutationError) : null;
  const conflicting =
    refusal?.conflictingRuleId !== undefined
      ? allRules.find((candidate) => candidate.id === refusal.conflictingRuleId)
      : undefined;
  const duplicateName = duplicate?.name ?? conflicting?.name;
  const duplicateMessage =
    duplicate !== null || refusal?.isDuplicate
      ? duplicateName
        ? interpolate(copy.duplicate, { name: duplicateName })
        : copy.duplicateUnnamed
      : null;
  const attempted = formState.submitCount > 0;
  const blocked =
    !valid ||
    duplicate !== null ||
    gate === 'required' ||
    gate === 'stale' ||
    (needsMoneyAck && !moneyAcknowledged);

  function changeTrigger(next: AutomationTrigger): void {
    const entry = vocabulary.triggers.find((candidate) => candidate.value === next);
    const nextActions = entry?.legalActions ?? [];
    const nextFields = entry?.legalConditionFields ?? [];
    const keptActions = actions.filter((draft) => nextActions.includes(draft.action));
    const keptConditions = conditions.filter((draft) => nextFields.includes(draft.field));
    const lost = actions.length - keptActions.length + conditions.length - keptConditions.length;
    setActiveTrigger(next);
    setValue('trigger', next, { shouldDirty: true });
    actionArray.replace(keptActions.length > 0 ? keptActions : seedActions(nextActions, false));
    conditionArray.replace(keptConditions);
    setDroppedNote(lost > 0 ? plural(lost, copy.dropped) : null);
  }

  function onSubmit(values: AutomationComposerValues): void {
    if (blocked) return;
    const input = {
      name:
        rule !== undefined && values.name.trim() === displayName(rule.name) ? rule.name : values.name.trim(),
      trigger: values.trigger as AutomationTrigger,
      triggerConfig: configKey === null ? {} : { [configKey]: Number(values.triggerConfigValue) || 0 },
      conditions: toConditionsInput(values),
      actions: values.actions.map(toActionInput),
      isActive: values.isActive,
      effectiveFrom: values.effectiveFrom,
      effectiveTo: values.effectiveTo.trim().length > 0 ? values.effectiveTo : null,
      // Sent whenever the save switches on a rule with a money step, an
      // unchanged re-save included: the backend refuses an arming save without it.
      ...(needsMoneyAck ? { moneyAcknowledged: true } : {}),
    };
    const save = rule
      ? replaceRule.mutateAsync({ ruleId: rule.id, input })
      : createRule.mutateAsync(input);
    void save.then(() => onOpenChange(false)).catch((error: unknown) => {
      // Mark the row the server named; the banner renders the sentence once.
      const parsed = describeAutomationWriteError(error);
      if (parsed.target === null || parsed.index === null) return;
      const path =
        parsed.target === 'conditions'
          ? (`conditions.${parsed.index}.field` as const)
          : (`actions.${parsed.index}.action` as const);
      setError(path, { type: 'server', message: parsed.message });
    });
  }

  const pending = createRule.isPending || replaceRule.isPending;

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? copy.editTitle : copy.createTitle}
      description={editing ? copy.editTitle : copy.createTitle}
      width={760}
      closeIcon
      closeLabel={copy.close}
      className="auto-composer"
      footer={
        <div className="auto-composer__foot">
          <label className="auto-chk">
            <input type="checkbox" {...register('isActive')} />
            {copy.switchOn}
          </label>
          {needsMoneyAck ? (
            <label className="auto-chk auto-chk--money">
              <input type="checkbox" {...register('moneyAcknowledged')} />
              {copy.moneyTick}
            </label>
          ) : null}
          <span className="auto-sp" />
          {gate === 'required' ? <small className="auto-gate">{copy.gateRequired}</small> : null}
          {gate === 'stale' ? <small className="auto-gate">{copy.gateStale}</small> : null}
          <Button tone="ghost" className="auto-btn auto-btn--ghost" onClick={() => onOpenChange(false)}>
            {copy.cancel}
          </Button>
          <Button
            type="submit"
            // The footer sits outside the form (SidePanel pins it), so the button names its form.
            form={FORM_ID}
            className="auto-btn auto-btn--primary"
            aria-disabled={blocked || pending}
            disabled={pending}
          >
            {pending ? copy.saving : copy.save}
          </Button>
        </div>
      }
    >
        <form
          id={FORM_ID}
          className="auto-composer__form"
          noValidate
          onSubmit={(event) => {
            void handleSubmit(onSubmit)(event);
          }}
        >
          <div className="auto-composer__body">
            {refusal !== null && !refusal.isDuplicate ? (
              <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
                {refusal.message}
              </AutomationNote>
            ) : null}
            <label className="auto-f">
              <span>{copy.nameLabel}</span>
              <input
                placeholder={copy.namePlaceholder}
                aria-invalid={formState.errors.name ? true : undefined}
                {...register('name')}
              />
              {formState.errors.name ? (
                <small className="auto-err" role="alert">
                  {formState.errors.name.message}
                </small>
              ) : null}
            </label>
            <ol className="auto-sent">
              <li className="auto-sent__part">
                <span className="auto-sent__k">{copy.whenLabel}</span>
                <AutomationComposerWhen
                  trigger={trigger}
                  vocabulary={vocabulary}
                  register={register}
                  locked={editing}
                  hasHours={configKey !== null}
                  hoursError={formState.errors.triggerConfigValue?.message}
                  droppedNote={droppedNote}
                  onTriggerChange={changeTrigger}
                />
              </li>
              <li className="auto-sent__part">
                <span className="auto-sent__k">{copy.channels.label}</span>
                <AutomationChannelScope
                  channels={orderSources}
                  scope={channelScope}
                  channelIds={channelIds}
                  error={formState.errors.channelIds?.message}
                  onScopeChange={(next) => setValue('channelScope', next, { shouldDirty: true })}
                  onChannelIdsChange={(next) =>
                    setValue('channelIds', next, { shouldDirty: true, shouldValidate: formState.isSubmitted })
                  }
                />
              </li>
              <li className="auto-sent__part">
                <span className="auto-sent__k">{copy.onlyIfLabel}</span>
                <AutomationComposerConditions
                  fields={conditionArray.fields}
                  values={conditions}
                  legalFields={conditionFields}
                  holdReasons={vocabulary.holdReasons}
                  connections={allConnections}
                  isReturnTrigger={trigger.startsWith('return.')}
                  errors={formState.errors.conditions}
                  register={register}
                  setValue={setValue}
                  onAppend={conditionArray.append}
                  onRemove={conditionArray.remove}
                />
              </li>
              <li className="auto-sent__part">
                <span className="auto-sent__k">{copy.thenLabel}</span>
                <AutomationComposerSteps
                  trigger={trigger}
                  fields={actionArray.fields}
                  values={actions}
                  legalActions={legalActions}
                  vocabulary={vocabulary}
                  carriers={carriers}
                  orderSources={
                    channelScope === 'all' ? orderSources : orderSources.filter((c) => channelIds.includes(c.id))
                  }
                  channelsScoped={channelScope === 'some'}
                  autoDispatchOn={lookup.autoDispatchOn}
                  errors={formState.errors.actions}
                  register={register}
                  setValue={setValue}
                  onAppend={actionArray.append}
                  onRemove={actionArray.remove}
                />
              </li>
              <li className="auto-sent__part">
                <span className="auto-sent__k">{copy.fromLabel}</span>
                <AutomationComposerFrom
                  register={register}
                  effectiveTo={effectiveTo}
                  createdAt={rule?.createdAt}
                  fromError={formState.errors.effectiveFrom?.message}
                />
              </li>
            </ol>

            {needsDryRun || conditions.length > 0 ? (
              <AutomationDryRunPanel
                isRunning={evaluate.isPending}
                result={evaluate.data ?? null}
                error={evaluate.error}
                isStale={gate === 'stale'}
                needsTest={needsDryRun}
                editing={editing}
                gate={gate}
                onRun={(orderId) => {
                  const values = form.getValues();
                  const fingerprint = fingerprintDraft({
                    trigger: values.trigger,
                    triggerConfigValue: values.triggerConfigValue,
                    conditions: values.conditions,
                    actions: values.actions,
                    channelScope: values.channelScope,
                    channelIds: values.channelIds,
                  });
                  void evaluate
                    .mutateAsync({
                      orderId,
                      // An edit sends the saved id as well, so the verdict uses
                      // the rule's real creation date and leaves its saved copy
                      // out of the siblings; a new draft has no id.
                      ...(rule ? { ruleId: rule.id } : {}),
                      rule: {
                        name: values.name.trim().length > 0 ? values.name.trim() : copy.createTitle,
                        trigger: values.trigger as AutomationTrigger,
                        triggerConfig:
                          configKey === null
                            ? {}
                            : { [configKey]: Number(values.triggerConfigValue) || 0 },
                        conditions: toConditionsInput(values),
                        actions: values.actions.map(toActionInput),
                        isActive: values.isActive,
                        effectiveFrom: values.effectiveFrom,
                        effectiveTo: values.effectiveTo.trim().length > 0 ? values.effectiveTo : null,
                      },
                    })
                    // Stamped only on a SUCCESSFUL run: a refused evaluation is
                    // not evidence of anything.
                    .then(() => setTestedFingerprint(fingerprint))
                    .catch(() => setTestedFingerprint(null));
                }}
              />
            ) : null}
            {attempted && duplicateMessage ? (
              <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
                {duplicateMessage}
              </AutomationNote>
            ) : null}
          </div>
        </form>
    </SidePanel>
  );
}
