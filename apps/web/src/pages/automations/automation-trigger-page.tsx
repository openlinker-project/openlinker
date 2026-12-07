/**
 * One event: what it does, its rules, its recent runs (#4401)
 *
 * The route param IS the query, so an unrecognised value is caught here and
 * answered with a page rather than a failed fetch. `?compose=suggested|new`
 * still opens the composer.
 *
 * @module apps/web/src/pages/automations
 */
import { useState, type ReactElement } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AccessGate } from '../../shared/ui/access-gate';
import { Button } from '../../shared/ui/button';
import { ReadOnlyLock } from '../../shared/ui/read-only-lock';
import { useDemoMode } from '../../features/system/hooks/use-demo-mode';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { navDemoRestrictedMessage } from '../../shared/config/demo-mode';
import { useMessages, usePlural } from '../../shared/i18n';
import {
  AutoIcon,
  AutomationRunList,
  AutomationComposerDialog,
  AutomationNote,
  AutomationPageHead,
  AutomationRuleCard,
  describeTrigger,
  describeActionReason,
  isActionWorking,
  isAutomationTrigger,
  isClockTrigger,
  isTriggerEmitted,
  useAutomationConnectionLookup,
  useAutomationRuleActions,
  useAutomationRulesQuery,
  useAutomationRunFeedQuery,
  useAutomationVocabularyQuery,
  type AutomationRule,
  type AutomationTrigger,
} from '../../features/automation';

export function AutomationTriggerPage(): ReactElement {
  const copy = useMessages('automation').access;
  return (
    <AccessGate
      require="automations:read"
      fallback={
        <section className="page-section page-layout">
          <div className="auto-deny">
            <AutoIcon.Lock size={20} />
            <h1>{copy.deniedTitle}</h1>
            <p>{copy.deniedBody}</p>
          </div>
        </section>
      }
    >
      <AutomationTriggerBody />
    </AccessGate>
  );
}

function AutomationTriggerBody(): ReactElement {
  const messages = useMessages('automation');
  const copy = messages.triggerPage;
  const plural = usePlural();
  const { trigger } = useParams<{ trigger: string }>();
  const demoMode = useDemoMode();
  const write = useWriteAccess('automations:write', demoMode);
  const known = isAutomationTrigger(trigger);
  const vocabularyQuery = useAutomationVocabularyQuery();
  // The placeholder only satisfies the union so the hook can run; `enabled`
  // stops it being fetched for a trigger the operator never asked for.
  const rulesQuery = useAutomationRulesQuery(known ? trigger : 'order.packed', known);
  const runsQuery = useAutomationRunFeedQuery(known ? { trigger } : {}, { limit: 20 }, { enabled: known });
  const lookup = useAutomationConnectionLookup();
  const actions = useAutomationRuleActions();
  const [searchParams, setSearchParams] = useSearchParams();
  const composeParam = searchParams.get('compose');
  const [composerOpen, setComposerOpen] = useState(composeParam !== null);
  const [composerSource, setComposerSource] = useState<{
    rule?: AutomationRule;
    duplicateOf?: AutomationRule;
  }>({});

  const back = (
    <Link className="auto-back" to="/automations">
      <AutoIcon.Back size={14} />
      {copy.back}
    </Link>
  );

  if (!known) {
    return (
      <section className="page-section page-layout auto-page">
        {back}
        <AutomationNote tone="err" icon={<AutoIcon.Alert size={14} />}>
          {copy.unknown}
        </AutomationNote>
      </section>
    );
  }

  const vocabulary = vocabularyQuery.data;
  const described = describeTrigger(trigger);
  const entry = vocabulary?.triggers.find((candidate) => candidate.value === trigger);
  const clock = isClockTrigger(vocabulary, trigger);
  const ModeIcon = clock ? AutoIcon.Clock : AutoIcon.Bolt;
  const rules = rulesQuery.data?.items ?? [];
  const lock = { readOnlyLocked: write.demoReadOnly, readOnlyMessage: navDemoRestrictedMessage() };

  function closeComposer(): void {
    setComposerOpen(false);
    setComposerSource({});
    if (composeParam === null) return;
    const next = new URLSearchParams(searchParams);
    next.delete('compose');
    setSearchParams(next, { replace: true });
  }

  // The empty state offers the same action as a quiet button, as in the design.
  const newRuleButton = (quiet: boolean): ReactElement | null =>
    write.canWrite || write.demoReadOnly ? (
      <ReadOnlyLock active={write.demoReadOnly} message={navDemoRestrictedMessage()}>
        <Button
          className={quiet ? 'auto-btn auto-btn--quiet' : 'auto-btn auto-btn--primary'}
          tone={quiet ? 'secondary' : 'primary'}
          disabled={write.demoReadOnly}
          onClick={() => {
            setComposerSource({});
            setComposerOpen(true);
          }}
        >
          <AutoIcon.Plus size={quiet ? 14 : 16} />
          {copy.newRule}
        </Button>
      </ReadOnlyLock>
    ) : null;
  const newRule = newRuleButton(false);

  return (
    <section className="page-section page-layout">
      <div className="auto-page">
        {back}
        <AutomationPageHead
          title={described.label}
          description={described.description ?? undefined}
          eyebrow={
            <p className="auto-mode">
              <ModeIcon size={13} />
              {clock ? messages.firingModes['deadline-sweep'] : messages.firingModes.edge}
            </p>
          }
          actions={newRule}
        >
          {vocabulary && !isTriggerEmitted(vocabulary, trigger) ? (
            <AutomationNote tone="warn" icon={<AutoIcon.Info size={14} />}>
              {messages.index.soonNote}
            </AutomationNote>
          ) : null}
        </AutomationPageHead>
        {vocabulary && entry ? (
          <p className="auto-can">
            {copy.canDo}
            {entry.legalActions.map((action) => (
              <span
                key={action}
                className={['auto-can__a', isActionWorking(vocabulary, action) ? '' : 'is-off']
                  .filter(Boolean)
                  .join(' ')}
                title={describeActionReason(vocabulary, action) ?? undefined}
              >
                {(messages.actions as Record<string, string>)[action] ?? action}
              </span>
            ))}
          </p>
        ) : null}
        {write.canWrite || write.demoReadOnly ? null : (
          <p className="auto-order-note">
            <AutoIcon.Lock size={15} />
            {messages.access.readOnly}
          </p>
        )}
        {actions.dialogs}
        {(rulesQuery.data?.droppedCount ?? 0) > 0 ? (
          <AutomationNote tone="warn" icon={<AutoIcon.Alert size={14} />}>
            {plural(rulesQuery.data?.droppedCount ?? 0, messages.index.partialRules)}
          </AutomationNote>
        ) : null}
        {rulesQuery.isLoading || vocabularyQuery.isLoading ? (
          <div className="auto-skel" aria-busy="true">
            {[0, 1].map((index) => (
              <span key={index} className="auto-sk" style={{ height: 96 }} />
            ))}
          </div>
        ) : rulesQuery.error || vocabularyQuery.error || vocabulary === undefined ? (
          <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
            {messages.index.loadError}
          </AutomationNote>
        ) : (
          <div className="auto-list">
            {rules.length ? (
              rules.map((rule) => (
                <AutomationRuleCard
                  key={rule.id}
                  rule={rule}
                  vocabulary={vocabulary}
                  canWrite={write.canWrite}
                  {...lock}
                  connectionName={lookup.connectionName}
                  autoDispatchOn={lookup.autoDispatchOn}
                  pending={actions.pendingRuleId === rule.id}
                  onToggle={actions.toggle}
                  onEdit={(target) => {
                    setComposerSource({ rule: target });
                    setComposerOpen(true);
                  }}
                  onDuplicate={(target) => {
                    setComposerSource({ duplicateOf: target });
                    setComposerOpen(true);
                  }}
                  onDelete={actions.requestDelete}
                />
              ))
            ) : (
              <div className="auto-empty">
                <AutoIcon.Bolt size={20} />
                <b>{copy.emptyTitle}</b>
                <p>{copy.emptyBody}</p>
                {newRuleButton(true)}
              </div>
            )}
          </div>
        )}
        <h2 className="auto-h2">{copy.recentRuns}</h2>
        {runsQuery.isLoading ? (
          <div className="auto-skel" aria-busy="true">
            <span className="auto-sk" style={{ height: 64 }} />
          </div>
        ) : runsQuery.error ? (
          <p className="auto-fine">{copy.runsFailed}</p>
        ) : (runsQuery.data?.runs.length ?? 0) > 0 ? (
          <AutomationRunList
            runs={runsQuery.data?.runs ?? []}
            canWrite={write.canWrite}
            readOnlyLocked={write.demoReadOnly}
            readOnlyMessage={navDemoRestrictedMessage()}
          />
        ) : (
          <p className="auto-fine">{copy.noRuns}</p>
        )}
      </div>

      {vocabulary ? (
        <AutomationComposerDialog
          open={composerOpen}
          onOpenChange={(next) => (next ? setComposerOpen(true) : closeComposer())}
          trigger={trigger as AutomationTrigger}
          vocabulary={vocabulary}
          prefillSuggested={composeParam === 'suggested'}
          rule={composerSource.rule}
          duplicateOf={composerSource.duplicateOf}
        />
      ) : null}
    </section>
  );
}
