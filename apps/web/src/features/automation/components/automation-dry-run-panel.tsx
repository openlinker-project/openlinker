/**
 * "Check on a real order" (#2366, redesigned in #4405)
 *
 * The arming gate: a rule with a paid step is saved only after a test. The test
 * REPORTS and never mutates (`POST /automations/evaluate` commits nothing).
 *
 * Three things it must not get wrong:
 *
 * **`wouldFire`, never `matches`.** They differ exactly when the at-most-one gate
 * refused a rule that did match. The headline reads through `describeVerdict`.
 *
 * **A refusal is not an empty result.** An incomplete draft answers with the
 * save's own 400s; an empty verdict list would claim the rule matches nothing.
 *
 * **Only ACTIVE siblings are listed**, and an edited rule never appears as its
 * own sibling (the API excludes the saved copy when `ruleId` is sent).
 *
 * @module apps/web/src/features/automation/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Button } from '../../../shared/ui/button';
import { shortenId } from '../../../shared/ui/entity-label';
import { getBcp47Locale, interpolate, useActiveLocale, useFormat, useMessages } from '../../../shared/i18n';
import { useConnectionsQuery } from '../../connections';
import { useOrdersQuery, type OrderRecord } from '../../orders';
import type { AutomationDryRunResult, AutomationVerdict } from '../api/automation.types';
import { useConditionText } from '../hooks/use-condition-text';
import { describeNonFiringReason, describeVerdict, siblingVerdicts, subjectVerdict } from '../lib/dry-run-verdict';
import { readRuleConditions } from '../lib/automation-rule-view';
import { describeAutomationWriteError } from '../lib/automation-write-error';
import { useRuleDisplayName } from '../hooks/use-rule-display-name';
import { AutoIcon } from './automation-icons';
import { AutomationNote } from './automation-note';

/** Spec §5.6: "pick any order from the last 30 days". */
const DRY_RUN_WINDOW_DAYS = 30;

export interface AutomationDryRunPanelProps {
  onRun: (orderId: string) => void;
  isRunning: boolean;
  result: AutomationDryRunResult | null;
  error: unknown;
  /** The draft changed after this result, so it describes the previous version. */
  isStale?: boolean;
  /** The draft has a paid step: the test is required, not just available. */
  needsTest: boolean;
  /** The draft is the saved rule being edited (its real creation date applies). */
  editing: boolean;
  /** The test is evidence for the current draft. */
  gate: 'not-required' | 'required' | 'stale' | 'satisfied';
}

function windowStart(): string {
  const from = new Date();
  from.setDate(from.getDate() - DRY_RUN_WINDOW_DAYS);
  return from.toISOString();
}

/** The order number is not PII; anything else in the snapshot may be, so it is not read. */
function orderNumber(order: OrderRecord): string {
  const value = order.orderSnapshot.orderNumber;
  return typeof value === 'string' && value.length > 0 ? value : shortenId(order.internalOrderId);
}

export function AutomationDryRunPanel({
  onRun,
  isRunning,
  result,
  error,
  isStale = false,
  needsTest,
  editing,
  gate,
}: AutomationDryRunPanelProps): ReactElement {
  const messages = useMessages('automation');
  const displayName = useRuleDisplayName();
  const copy = messages.dryRun;
  const fmt = useFormat();
  const locale = useActiveLocale();
  // Orders in the picker are recent, so the year adds noise: "27 lis, 13:32".
  const shortWhen = (iso: string): string =>
    new Intl.DateTimeFormat(getBcp47Locale(locale), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const conditionText = useConditionText();
  const [orderId, setOrderId] = useState('');
  const connectionsQuery = useConnectionsQuery();
  const sourceName = (id: string | null): string | null =>
    id === null ? null : (connectionsQuery.data?.find((c) => c.id === id)?.name ?? id);
  const filters = useMemo(() => ({ createdFrom: windowStart() }), []);
  const ordersQuery = useOrdersQuery(filters, { limit: 50, offset: 0 });
  const orders = ordersQuery.data?.items ?? [];
  const selected = orderId || orders[0]?.internalOrderId || '';

  const subject = result === null ? null : subjectVerdict(result.verdicts);
  const siblings: AutomationVerdict[] =
    result === null ? [] : siblingVerdicts(result.verdicts).filter((verdict) => verdict.isActive);
  const refusal = error ? describeAutomationWriteError(error) : null;
  const described = subject === null ? null : describeVerdict(subject, editing);
  const showResult = result !== null && refusal === null && subject !== null && described !== null;

  const reasonText = (): string | null => {
    const reason = described?.reason;
    if (reason === null || reason === undefined) return null;
    if (reason === 'conditions') return copy.reasonConditions;
    if (reason === 'inactive') return copy.reasonInactive;
    if (reason === 'new-rule') return copy.reasonNewRule;
    if (reason === 'older') return copy.reasonOlder;
    if (reason === 'blocked') return copy.reasonBlocked;
    return describeNonFiringReason(reason.code);
  };

  const stepStop = subject?.stepAvailability.findIndex((s) => s.availability === 'unavailable') ?? -1;
  const dotTone = described?.headline === 'fire' ? 'ok' : described?.headline === 'match-no-fire' ? 'warn' : 'off';
  const headline =
    described?.headline === 'fire'
      ? copy.wouldFire
      : described?.headline === 'match-no-fire'
        ? copy.wouldMatchNotFire
        : copy.wouldNotFire;
  const holdUnknown = subject?.conditionTraces.some(
    (t) => t.field === 'holdReason' && t.outcome === 'unknown',
  );

  return (
    <section className="auto-dry" aria-labelledby="automation-dry-title">
      <header>
        <h3 id="automation-dry-title">{copy.title}</h3>
        {gate === 'satisfied' ? (
          <span className="auto-badge auto-badge--ok">
            <i aria-hidden="true" />
            {copy.badgeTested}
          </span>
        ) : null}
        {gate === 'stale' ? (
          <span className="auto-badge auto-badge--warn">
            <i aria-hidden="true" />
            {copy.badgeStale}
          </span>
        ) : null}
      </header>
      <p className="auto-fine">{needsTest ? copy.introMoney : copy.intro}</p>
      <div className="auto-step__row">
        <select
          className="auto-select auto-wide"
          aria-label={copy.orderLabel}
          value={selected}
          onChange={(event) => setOrderId(event.target.value)}
        >
          {orders.map((order) => (
            <option key={order.internalOrderId} value={order.internalOrderId}>
              {interpolate(copy.orderOption, {
                number: orderNumber(order),
                when: shortWhen(order.createdAt),
                source: sourceName(order.sourceConnectionId) ?? '',
              })}
            </option>
          ))}
        </select>
        <Button
          tone="secondary"
          className="auto-btn auto-btn--quiet"
          disabled={isRunning || selected === ''}
          onClick={() => onRun(selected)}
        >
          <AutoIcon.Play size={14} />
          {isRunning ? copy.running : copy.run}
        </Button>
      </div>
      {ordersQuery.error ? (
        <AutomationNote tone="err" icon={<AutoIcon.Alert size={14} />}>
          {copy.ordersFailed}
        </AutomationNote>
      ) : null}
      {!ordersQuery.isLoading && !ordersQuery.error && orders.length === 0 ? (
        <p className="auto-fine">{copy.noOrders}</p>
      ) : null}
      {refusal === null ? null : (
        <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
          {copy.failedTitle}. {refusal.message} {copy.failedHint}
        </AutomationNote>
      )}

      {showResult && subject !== null ? (
        <div className={['auto-dry__res', isStale ? 'is-stale' : ''].filter(Boolean).join(' ')}>
          <p className="auto-dry__head">
            <i className={`auto-dot auto-dot--${dotTone}`} aria-hidden="true" />
            {headline}
          </p>
          {reasonText() ? <p className="auto-fine">{reasonText()}</p> : null}
          {subject.conditionTraces.length > 0 ? (
            <ul className="auto-dry__conds">
              {subject.conditionTraces.map((trace, index) => {
                const read = readRuleConditions([trace.condition]).conditions[0];
                const tone =
                  trace.outcome === 'true' ? 'ok' : trace.outcome === 'false' ? 'off' : 'warn';
                return (
                  <li key={`${trace.field}-${index}`}>
                    <span>{read ? conditionText(read) : trace.field}</span>
                    <span className={`auto-badge auto-badge--${tone}`}>
                      <i aria-hidden="true" />
                      {(messages.conditionOutcomes as Record<string, string>)[trace.outcome] ?? trace.outcome}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {holdUnknown ? <p className="auto-fine">{copy.holdNote}</p> : null}
          <p className="auto-dry__sub">{copy.stepsTitle}</p>
          <ul className="auto-dry__conds">
            {subject.stepAvailability.map((step, index) => {
              const never = stepStop >= 0 && index > stepStop;
              const ok = step.availability !== 'unavailable' && !never;
              return (
                <li key={`${step.action}-${index}`}>
                  <span>
                    {index + 1}. {(messages.actions as Record<string, string>)[step.action] ?? step.action}
                  </span>
                  <span className={`auto-badge auto-badge--${ok ? 'ok' : 'off'}`}>
                    <i aria-hidden="true" />
                    {step.availability === 'unavailable'
                      ? copy.stepNotWorking
                      : never
                        ? copy.stepNever
                        : copy.stepReady}
                  </span>
                </li>
              );
            })}
          </ul>
          {siblings.length > 0 ? (
            <>
              <p className="auto-dry__sub">{copy.othersTitle}</p>
              <ul className="auto-dry__conds">
                {siblings.map((verdict) => {
                  const blocked = verdict.blockedBy !== null;
                  const tone = blocked ? 'warn' : verdict.wouldFire ? 'ok' : 'off';
                  return (
                    <li key={verdict.ruleId}>
                      <span>{displayName(verdict.ruleName)}</span>
                      <span className={`auto-badge auto-badge--${tone}`}>
                        <i aria-hidden="true" />
                        {blocked ? copy.otherBlock : verdict.wouldFire ? copy.otherRuns : copy.otherNo}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          <dl className="auto-dry__facts">
            <div>
              <dt>{copy.factSourceLabel}</dt>
              <dd>{sourceName(result?.facts.sourceConnectionId ?? null) ?? copy.factUnknown}</dd>
            </div>
            <div>
              <dt>{copy.factCountryLabel}</dt>
              <dd>{result?.facts.country ?? copy.factUnknown}</dd>
            </div>
            <div>
              <dt>{copy.factTotalLabel}</dt>
              <dd>
                {result?.facts.totalGross == null
                  ? copy.factUnknown
                  : `${fmt.number(result.facts.totalGross, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${result.facts.currency ?? ''}`.trim()}
              </dd>
            </div>
            <div>
              <dt>{copy.factWhenLabel}</dt>
              <dd>{result?.facts.occurredAt == null ? copy.factUnknown : shortWhen(result.facts.occurredAt)}</dd>
            </div>
          </dl>
        </div>
      ) : null}
    </section>
  );
}
