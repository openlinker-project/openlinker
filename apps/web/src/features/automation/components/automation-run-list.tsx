/**
 * The list of automation runs (#4406)
 *
 * One component for the log, the trigger page and a rule's history (compact).
 * Each run says what happened per step in the operator's language, what a
 * blocked run was blocked BY (names frozen when the run was written, so a
 * deleted rule still reads), and what the operator can do.
 *
 * `needsAttention` and `retryable` are the SERVER's answers, rendered. A refused
 * retry is a disabled control with its reason, never an enabled button that
 * answers 400. Retry and dismiss are `automations:write` only.
 *
 * @module apps/web/src/features/automation/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../shared/ui/button';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { AutomationRun, AutomationStepResult } from '../api/automation.types';
import { useAutomationVocabularyQuery } from '../hooks/use-automation-vocabulary-query';
import { useDismissAutomationRunMutation } from '../hooks/use-dismiss-automation-run-mutation';
import { useRetryAutomationRunMutation } from '../hooks/use-retry-automation-run-mutation';
import { retryRefusalCopy } from '../lib/automation-failure';
import { isActionWorking } from '../lib/action-availability';
import { describeStepReason } from '../lib/step-reason';
import { useRuleDisplayName } from '../hooks/use-rule-display-name';
import { AutoIcon } from './automation-icons';
import { AutomationConfirm } from './automation-confirm';
import { AutomationNote } from './automation-note';

export interface AutomationRunListProps {
  runs: readonly AutomationRun[];
  /** Compact: no rule name per row (the list sits inside that rule's card). */
  compact?: boolean;
  canWrite: boolean;
  readOnlyLocked?: boolean;
  readOnlyMessage?: string;
}

function outcomeTone(outcome: string): 'ok' | 'err' | 'warn' | 'off' {
  if (outcome === 'done') return 'ok';
  if (outcome === 'failed') return 'err';
  if (outcome === 'blocked') return 'warn';
  return 'off';
}

function stepTone(status: AutomationStepResult['status']): 'ok' | 'err' | 'off' {
  return status === 'done' ? 'ok' : status === 'failed' ? 'err' : 'off';
}

export function AutomationRunList({
  runs,
  compact = false,
  canWrite,
  readOnlyLocked = false,
  readOnlyMessage = '',
}: AutomationRunListProps): ReactElement {
  const messages = useMessages('automation');
  const displayName = useRuleDisplayName();
  const copy = messages.runList;
  const fmt = useFormat();
  const vocabulary = useAutomationVocabularyQuery().data;
  const retry = useRetryAutomationRunMutation();
  const dismiss = useDismissAutomationRunMutation();
  const [dismissing, setDismissing] = useState<AutomationRun | null>(null);

  return (
    <>
      <ul className={['auto-runs', compact ? 'auto-runs--compact' : ''].filter(Boolean).join(' ')}>
        {runs.map((run) => {
          const stuck = run.needsAttention;
          const subjectLabel = run.subjectKind === 'return' ? copy.return : copy.order;
          const subjectPath =
            run.subjectKind === 'return'
              ? `/returns/${encodeURIComponent(run.subjectId)}`
              : `/orders/${encodeURIComponent(run.subjectId)}`;
          const failedStep = run.steps.find((step) => step.status === 'failed');
          const refusal = retryRefusalCopy(run.retryRefusalReason);
          // A rule's compact history is a record, not a worklist: the retry and "handled" controls live on the log and the trigger page.
          const showActions = !compact && stuck && (canWrite || readOnlyLocked);
          const blockedNames = (run.blockedBy ?? []).map(
            (entry) => displayName(entry.ruleName) ?? copy.deletedRule,
          );
          return (
            <li key={run.id} className={['auto-run', stuck ? 'is-stuck' : ''].filter(Boolean).join(' ')}>
              <span className={`auto-badge auto-badge--${outcomeTone(run.outcome)}`}>
                <i aria-hidden="true" />
                {(messages.runOutcomes as Record<string, string>)[run.outcome] ?? run.outcome}
              </span>
              <div className="auto-run__main">
                <p className="auto-run__head">
                  {compact ? null : (
                    <>
                      <Link
                        className="auto-run__rule"
                        to={`/automations/${encodeURIComponent(run.trigger)}`}
                      >
                        {displayName(run.ruleName)}
                      </Link>
                      <span className="auto-run__sep" aria-hidden="true">
                        ·
                      </span>
                    </>
                  )}
                  <Link className="auto-run__subj" to={subjectPath}>
                    {interpolate(subjectLabel, { ref: run.subjectReference ?? run.subjectId })}
                  </Link>
                  <time dateTime={run.firedAt} title={fmt.dateTime(run.firedAt)}>
                    {fmt.relativeTime(run.firedAt)}
                  </time>
                </p>
                {run.steps.length > 0 || run.outcome === 'blocked' ? (
                  // A blocked run has no steps; the empty list keeps the design's spacing above its note.
                  <ul className="auto-run__steps" aria-hidden={run.steps.length === 0 ? true : undefined}>
                    {run.steps.map((step) => {
                      const reason = describeStepReason(step);
                      return (
                        <li key={step.stepIndex}>
                          <i className={`auto-dot auto-dot--${stepTone(step.status)}`} aria-hidden="true" />
                          <b>{(messages.actions as Record<string, string>)[step.action] ?? step.action}</b>
                          <span>{messages.stepStatuses[step.status]}</span>
                          {reason ? <small>{reason}</small> : null}
                          {step.syncJobId === null ? null : (
                            <Link className="auto-inline-link" to={`/jobs-logs/${step.syncJobId}`}>
                              {copy.jobLink}
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {run.unreadableStepCount > 0 ? (
                  <small className="auto-fine">{copy.unreadableSteps}</small>
                ) : null}
                {run.outcome === 'blocked' && blockedNames.length > 0 ? (
                  <AutomationNote tone="warn" icon={<AutoIcon.Alert size={14} />}>
                    {interpolate(copy.blocked, {
                      names: blockedNames
                        .map((name) => interpolate(copy.blockedName, { name }))
                        .join(copy.blockedJoin),
                    })}
                  </AutomationNote>
                ) : null}
                {run.retryOfRunId !== null ? (
                  <p className="auto-run__mark">
                    <AutoIcon.Undo size={13} />
                    {copy.retryMark}
                  </p>
                ) : null}
                {run.dismissedAt !== null ? (
                  <p className="auto-run__mark">
                    <AutoIcon.Check size={13} />
                    {copy.handledMark}
                  </p>
                ) : null}
                {run.supersededByRetry ? (
                  <p className="auto-run__mark">
                    <AutoIcon.Undo size={13} />
                    {copy.retriedMark}
                  </p>
                ) : null}
                {showActions ? (
                  <span className="auto-run__acts">
                    <ReadOnlyLock active={readOnlyLocked} message={readOnlyMessage}>
                      <Button
                        tone="secondary"
                        className="auto-btn auto-btn--quiet"
                        disabled={readOnlyLocked || !run.retryable || retry.isPending}
                        title={run.retryable ? undefined : (refusal ?? undefined)}
                        onClick={() => retry.mutate(run.id)}
                      >
                        <AutoIcon.Undo size={14} />
                        {retry.isPending && retry.variables === run.id ? copy.retrying : copy.retry}
                      </Button>
                    </ReadOnlyLock>
                    <ReadOnlyLock active={readOnlyLocked} message={readOnlyMessage}>
                      <Button
                        tone="ghost"
                        className="auto-btn auto-btn--ghost"
                        disabled={readOnlyLocked || dismiss.isPending}
                        onClick={() => setDismissing(run)}
                      >
                        <AutoIcon.Check size={14} />
                        {copy.dismiss}
                      </Button>
                    </ReadOnlyLock>
                    {run.retryable ? null : <small className="auto-run__why">{refusal}</small>}
                    {run.retryable &&
                    failedStep !== undefined &&
                    vocabulary !== undefined &&
                    !isActionWorking(vocabulary, failedStep.action) ? (
                      <small className="auto-run__why">{copy.retryWontWork}</small>
                    ) : null}
                    {retry.isError ? <small className="auto-run__why">{copy.retryFailed}</small> : null}
                    {dismiss.isError ? <small className="auto-run__why">{copy.dismissFailed}</small> : null}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <AutomationConfirm
        open={dismissing !== null}
        onOpenChange={(open) => {
          if (!open) setDismissing(null);
        }}
        title={copy.dismissTitle}
        description={displayName(dismissing?.ruleName) ?? ''}
        points={[copy.dismissPoint1, copy.dismissPoint2, copy.dismissPoint3]}
        confirmLabel={copy.dismissConfirm}
        cancelLabel={copy.cancel}
        onConfirm={() => {
          const run = dismissing;
          setDismissing(null);
          if (run !== null) dismiss.mutate(run.id);
        }}
      />
    </>
  );
}
