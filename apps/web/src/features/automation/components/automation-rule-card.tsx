/**
 * One rule, as a card (#4399, #4400)
 *
 * Reads as a sentence (When / Only if / Then), shows the step chain, and says
 * exactly which step the rule stops at. Notes only state what the system does:
 * a stop note names the first step that cannot run, an unemitted event says it
 * never happens, and a seeded buyer-email rule points at the page that owns it.
 *
 * @module apps/web/src/features/automation/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Switch } from '@openlinker/ui';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type { AutomationRule, AutomationVocabulary } from '../api/automation.types';
import { describeActionReason, findFirstStoppingStep } from '../lib/action-availability';
import {
  isSeededBuyerEmailRule,
  readRuleConditions,
  readRuleHours,
  readRuleSteps,
} from '../lib/automation-rule-view';
import { isRuleEditable } from '../lib/automation-draft';
import { isTriggerEmitted } from '../lib/automation-trigger-emission';
import { describeTrigger } from '../lib/automation-trigger-labels';
import { useRuleDisplayName } from '../hooks/use-rule-display-name';
import { useConditionText } from '../hooks/use-condition-text';
import { useAutomationRunsQuery } from '../hooks/use-automation-runs-query';
import { AutomationRunList } from './automation-run-list';
import { AutoIcon as AutomationIcon } from './automation-icons';
import { AutomationMoneyWarning } from './automation-money-warning';
import { AutomationNote } from './automation-note';
import { AutomationStepChain } from './automation-step-chain';

/** Triggers on which a label bought by a rule can collide with auto-dispatch. */
const LABEL_CLASH_TRIGGERS: readonly string[] = [
  'order.packed',
  'order.hold.released',
  'order.dispatch_deadline_near',
  'order.paid',
];

export interface AutomationRuleCardProps {
  rule: AutomationRule;
  vocabulary: AutomationVocabulary;
  /** Whether the session may change rules. Operators read only. */
  canWrite: boolean;
  /** Render the switch disabled-with-a-tooltip rather than hidden (demo viewers). */
  readOnlyLocked?: boolean;
  readOnlyMessage?: string;
  /** Show "Gdy <event>" in the sentence; the index does, the trigger page does not. */
  showTrigger?: boolean;
  /** Auto-dispatch is on at the OMS connection, so a label step would buy a second label. */
  autoDispatchOn?: boolean;
  connectionName: (connectionId: string) => string | null;
  pending?: boolean;
  onToggle: (rule: AutomationRule) => void;
  onEdit?: (rule: AutomationRule) => void;
  onDuplicate?: (rule: AutomationRule) => void;
  onDelete?: (rule: AutomationRule) => void;
}

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

export function AutomationRuleCard({
  rule,
  vocabulary,
  canWrite,
  readOnlyLocked = false,
  readOnlyMessage = '',
  showTrigger = false,
  autoDispatchOn = false,
  connectionName,
  pending = false,
  onToggle,
  onEdit,
  onDuplicate,
  onDelete,
}: AutomationRuleCardProps): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.ruleCard;
  const actionCopy = messages.ruleActions;
  const fmt = useFormat();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const steps = readRuleSteps(rule.actions);
  const { conditions } = readRuleConditions(rule.conditions);
  const hours = readRuleHours(rule);
  const seeded = isSeededBuyerEmailRule(rule);
  const emailTemplate = rule.actions
    .map((action) => (typeof action === 'object' && action !== null ? (action as Record<string, unknown>) : {}))
    .find((action) => typeof action.buyerEmailTemplate === 'string')?.buyerEmailTemplate as string | undefined;
  // #4472: a buyer email's content and channels live on its own editor page.
  const emailHref = `/automations/emails/${encodeURIComponent(emailTemplate ?? '')}`;
  const moneyAction = rule.hasIrreversibleAction
    ? (steps.find((step) => vocabulary.actions.find((entry) => entry.action === step.action)?.irreversible)
        ?.action ?? 'other')
    : null;
  const displayName = useRuleDisplayName()(rule.name);
  const stop = findFirstStoppingStep(steps, vocabulary);
  const emitted = isTriggerEmitted(vocabulary, rule.trigger);
  const trigger = describeTrigger(rule.trigger);
  const clash =
    autoDispatchOn &&
    LABEL_CLASH_TRIGGERS.includes(rule.trigger) &&
    steps.some((step) => step.action === 'dispatch-shipment');

  const conditionText = useConditionText(connectionName);

  // #4472: the channels are the rule's own scope, shown apart from its "only if" conditions.
  const channelView = conditions.find((c) => c.field === 'sourceConnection');
  const channelNames =
    channelView?.field === 'sourceConnection'
      ? channelView.connectionIds.map((id) => connectionName(id) ?? copy.cond.unknownConnection).join(', ')
      : null;
  const onlyIf = conditions.filter((c) => c.field !== 'sourceConnection');
  const sentence = onlyIf.map(conditionText).join(copy.joinAnd);

  const last = rule.lastRun;
  const lastLabel = last
    ? interpolate(copy.lastRun, {
        outcome: (messages.runOutcomes as Record<string, string>)[last.outcome] ?? last.outcome,
        time: fmt.relativeTime(last.firedAt),
      })
    : null;
  const lastTone = last
    ? last.outcome === 'done'
      ? 'ok'
      : last.outcome === 'failed'
        ? 'err'
        : last.outcome === 'blocked'
          ? 'warn'
          : 'off'
    : null;

  const canEditHere = canWrite && isRuleEditable(rule);
  const switchLabel = interpolate(rule.isActive ? actionCopy.switchOff : actionCopy.switchOn, {
    name: displayName,
  });

  const menuItems: { key: string; label: string; run: () => void }[] = [];
  if (canEditHere && onEdit) menuItems.push({ key: 'edit', label: actionCopy.edit, run: () => onEdit(rule) });
  if (canEditHere && onDuplicate)
    menuItems.push({ key: 'dup', label: actionCopy.duplicate, run: () => onDuplicate(rule) });
  menuItems.push({
    key: 'history',
    label: historyOpen ? actionCopy.hideHistory : actionCopy.showHistory,
    run: () => setHistoryOpen((open) => !open),
  });
  if (canWrite && seeded) menuItems.splice(0, 0, { key: 'buyer', label: actionCopy.editInBuyerEmails, run: () => undefined });
  if (canEditHere && onDelete) menuItems.push({ key: 'del', label: actionCopy.delete, run: () => onDelete(rule) });

  return (
    <article className={['auto-rule', rule.isActive ? '' : 'is-off'].filter(Boolean).join(' ')}>
      <div className="auto-rule__top">
        <ReadOnlyLock active={readOnlyLocked} message={readOnlyMessage}>
          <Switch
            className="auto-switch"
            checked={rule.isActive}
            onCheckedChange={() => onToggle(rule)}
            disabled={!canWrite || readOnlyLocked || pending}
            aria-label={switchLabel}
          />
        </ReadOnlyLock>
        <div className="auto-rule__main">
          <h3>
            {canEditHere && onEdit ? (
              <button type="button" className="auto-rule__name" onClick={() => onEdit(rule)}>
                {displayName}
              </button>
            ) : (
              <span>{displayName}</span>
            )}
            {seeded ? <span className="auto-seed">{copy.seeded}</span> : null}
            {moneyAction !== null ? <AutomationMoneyWarning action={moneyAction} /> : null}
          </h3>
          <p className="auto-rule__when">
            {showTrigger ? (
              <>
                <span className="auto-rule__k">{copy.when}</span> {lowerFirst(trigger.label)}
                {hours !== null ? ` (${hours} h)` : ''}{' '}
              </>
            ) : null}
            {!showTrigger && hours !== null ? interpolate(copy.afterHours, { n: hours }) : null}
            {channelNames !== null ? (
              <>
                <span className="auto-rule__k">{copy.channels}</span> {channelNames}{' '}
              </>
            ) : null}
            {onlyIf.length > 0 ? (
              <>
                <span className="auto-rule__k">
                  {hours !== null && !showTrigger ? copy.onlyIfAfter : copy.onlyIf}
                </span>{' '}
                {sentence}
              </>
            ) : channelNames === null ? (
              copy.everyOrderLine
            ) : null}
          </p>
          <AutomationStepChain steps={steps} vocabulary={vocabulary} connectionName={connectionName} />
          {rule.isActive ? <small className="auto-rule__hint">{copy.hint}</small> : null}
        </div>
        <div className="auto-rule__side">
          {lastLabel !== null ? (
            <span className="auto-last">
              <i className={`auto-dot auto-dot--${lastTone}`} aria-hidden="true" />
              {lastLabel}
            </span>
          ) : (
            <span className="auto-last is-muted">{copy.neverRan}</span>
          )}
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="auto-more" aria-label={actionCopy.more}>
                <AutomationIcon.More size={16} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="auto-menu" align="end">
              {menuItems.map((item) =>
                item.key === 'buyer' ? (
                  <DropdownMenuItem key={item.key} asChild>
                    <Link to={emailHref}>{item.label}</Link>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem key={item.key} onSelect={item.run}>
                    {item.label}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {emitted ? null : (
        <AutomationNote tone="warn" icon={<AutomationIcon.Info size={14} />}>
          {messages.index.soonNote}
        </AutomationNote>
      )}
      {stop >= 0 ? (
        <AutomationNote tone={stop === 0 ? 'err' : 'warn'} icon={<AutomationIcon.Info size={14} />}>
          {stop === 0
            ? copy.stopFirst
            : interpolate(stop === 1 ? copy.stopOne : copy.stopMany, {
                done: stop,
                next: stop + 1,
              })}
          {describeActionReason(vocabulary, steps[stop].action)}
        </AutomationNote>
      ) : null}
      {seeded ? (
        <div className="auto-rule__email-note">
          <AutomationIcon.Mail size={14} />
          <span>{copy.seededNote}</span>
          <Link className="button button--secondary button--sm" to={emailHref} data-testid="automation-rule-edit-email">
            {copy.seededLink}
          </Link>
        </div>
      ) : null}
      {clash ? (
        <AutomationNote tone="warn" icon={<AutomationIcon.Alert size={14} />}>
          {copy.labelClash}{' '}
          <Link className="auto-inline-link" to="/settings/packing">
            {copy.labelClashLink}
          </Link>
        </AutomationNote>
      ) : null}

      {historyOpen ? <AutomationRuleHistory
          ruleId={rule.id}
          canWrite={canWrite}
          readOnlyLocked={readOnlyLocked}
          readOnlyMessage={readOnlyMessage}
        /> : null}
    </article>
  );
}

function AutomationRuleHistory({
  ruleId,
  canWrite,
  readOnlyLocked,
  readOnlyMessage,
}: {
  ruleId: string;
  canWrite: boolean;
  readOnlyLocked: boolean;
  readOnlyMessage: string;
}): ReactElement {
  const copy = useMessages('automation').ruleCard;
  const runsQuery = useAutomationRunsQuery(ruleId);
  const runs = runsQuery.data?.runs ?? [];
  return (
    <div className="auto-hist">
      {runs.length > 0 ? (
        <AutomationRunList
          runs={runs}
          compact
          canWrite={canWrite}
          readOnlyLocked={readOnlyLocked}
          readOnlyMessage={readOnlyMessage}
        />
      ) : runsQuery.isLoading ? null : (
        <p className="auto-fine">{copy.historyEmpty}</p>
      )}
      <Link className="auto-inline-link" to={`/automations/activity?ruleId=${encodeURIComponent(ruleId)}`}>
        {copy.historyAll}
      </Link>
    </div>
  );
}
