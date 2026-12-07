/**
 * Automations index (#4397, #4398)
 *
 * Every rule on one page, under the event that starts it, read from ONE rules
 * request. Events with no rule follow as a list, and an aside states what each
 * step can do today.
 *
 * ## States, and why each says only what is known
 *
 * A failed vocabulary or rules read is the page's error note, never an empty
 * index: an empty index would claim the operator's automations vanished. An
 * unreadable envelope likewise (zero rules AND zero drops reads as "none").
 * Rows the server sent that this build could not read are counted and warned
 * about, since they keep running. The first-visit card appears only once the
 * read has settled and found no rule at all. A failed attention-count read
 * hides the banner and nothing else.
 *
 * Packer and viewer never reach the queries: the gate sits above them.
 *
 * @module apps/web/src/pages/automations
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { AccessGate } from '../../shared/ui/access-gate';
import { useMessages, usePlural } from '../../shared/i18n';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { Button } from '../../shared/ui/button';
import { ReadOnlyLock } from '../../shared/ui/read-only-lock';
import { useDemoMode } from '../../features/system/hooks/use-demo-mode';
import { navDemoRestrictedMessage } from '../../shared/config/demo-mode';
import {
  AutoIcon,
  AutomationActionAvailabilityPanel,
  AutomationComposerDialog,
  AutomationEventGroup,
  AutomationNote,
  AutomationPageHead,
  AutomationOtherEvents,
  AutomationRuleCard,
  AutomationSuggestionCard,
  groupRulesByTrigger,
  useAllAutomationRulesQuery,
  useAutomationAttentionCountQuery,
  useAutomationConnectionLookup,
  useAutomationRuleActions,
  useAutomationVocabularyQuery,
  type AutomationRule,
  type AutomationTrigger,
} from '../../features/automation';

/** The trigger "New automation" and the first-visit suggestion start on. */
const DEFAULT_TRIGGER: AutomationTrigger = 'order.packed';

export function AutomationsPage(): ReactElement {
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
      <AutomationsIndex />
    </AccessGate>
  );
}

function AutomationsIndex(): ReactElement {
  const messages = useMessages('automation');
  const pageCopy = messages.page;
  const plural = usePlural();
  const demoMode = useDemoMode();
  const write = useWriteAccess('automations:write', demoMode);
  const vocabularyQuery = useAutomationVocabularyQuery();
  const rulesQuery = useAllAutomationRulesQuery();
  const attentionQuery = useAutomationAttentionCountQuery();
  const lookup = useAutomationConnectionLookup();
  const actions = useAutomationRuleActions();
  const [composer, setComposer] = useState<{
    trigger: AutomationTrigger;
    suggested: boolean;
    rule?: AutomationRule;
    duplicateOf?: AutomationRule;
  } | null>(null);

  const attention = attentionQuery.data ?? 0;
  const vocabulary = vocabularyQuery.data;
  const lockProps = {
    readOnlyLocked: write.demoReadOnly,
    readOnlyMessage: navDemoRestrictedMessage(),
  };

  const header = (
    <span className="auto-page__acts">
      <Link className="button auto-btn auto-btn--quiet" to="/automations/activity">
        <AutoIcon.Clock size={15} />
        {pageCopy.runLogAction}
        {attention > 0 ? <span className="auto-count">{attention}</span> : null}
      </Link>
      {write.canWrite || write.demoReadOnly ? (
        <ReadOnlyLock active={write.demoReadOnly} message={navDemoRestrictedMessage()}>
          <Button
            className="auto-btn auto-btn--primary"
            data-tour="automations-new"
            disabled={write.demoReadOnly}
            onClick={() => setComposer({ trigger: DEFAULT_TRIGGER, suggested: false })}
          >
            <AutoIcon.Plus size={16} />
            {pageCopy.newAutomation}
          </Button>
        </ReadOnlyLock>
      ) : null}
    </span>
  );

  // `bare` is the loading and error head: title only, since neither the
  // description's page nor its actions can be vouched for yet.
  const frame = (body: ReactElement, bare = false): ReactElement => (
    <section className="page-section page-layout">
      <div className="auto-page">
        <AutomationPageHead
          title={pageCopy.title}
          description={bare ? undefined : pageCopy.description}
          actions={bare ? undefined : header}
        />
        {body}
      </div>
    </section>
  );

  if (vocabularyQuery.isLoading || rulesQuery.isLoading) {
    return frame(
      <div className="auto-skel" aria-busy="true">
        {[0, 1, 2].map((index) => (
          <span key={index} className="auto-sk" style={{ height: 96 }} />
        ))}
      </div>,
      true,
    );
  }

  if (vocabularyQuery.error || rulesQuery.error || vocabulary === undefined) {
    return frame(
      <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
        {messages.index.loadError}
      </AutomationNote>,
      true,
    );
  }

  if (rulesQuery.data?.envelopeUnreadable === true) {
    return frame(
      <AutomationNote tone="err" role="alert" icon={<AutoIcon.Alert size={14} />}>
        {messages.errors.unreadableEnvelopeMessage}
      </AutomationNote>,
    );
  }

  const rules = rulesQuery.data?.items ?? [];
  const droppedCount = rulesQuery.data?.droppedCount ?? 0;
  const { groups, unused } = groupRulesByTrigger(rules);
  const noRules = rules.length === 0 && droppedCount === 0;

  return frame(
    <>
      {write.canWrite || write.demoReadOnly ? null : (
        <p className="auto-order-note">
          <AutoIcon.Lock size={15} />
          {messages.access.readOnly}
        </p>
      )}
      {droppedCount > 0 ? (
        <AutomationNote tone="warn" icon={<AutoIcon.Alert size={14} />}>
          {plural(droppedCount, messages.index.partialRules)}
        </AutomationNote>
      ) : null}
      {attention > 0 ? (
        <Link className="auto-attn" to="/automations/activity?attentionOnly=true">
          <AutoIcon.Alert size={16} />
          <span>
            <b>{plural(attention, messages.attention.title)}</b>
            <small>{messages.attention.hint}</small>
          </span>
          <AutoIcon.Chevron size={16} />
        </Link>
      ) : null}
      {actions.dialogs}
      <div className="auto-page__grid">
        <div className="auto-page__main">
          {noRules ? (
            <AutomationSuggestionCard
              {...(write.canWrite
                ? {
                    onSetUp: () => setComposer({ trigger: DEFAULT_TRIGGER, suggested: true }),
                    onStartFromScratch: () =>
                      setComposer({ trigger: DEFAULT_TRIGGER, suggested: false }),
                  }
                : {})}
            />
          ) : null}
          {groups.map((group) => (
            <AutomationEventGroup
              key={group.trigger}
              trigger={group.trigger}
              vocabulary={vocabulary}
              canWrite={write.canWrite}
              {...lockProps}
              onAdd={(trigger) => setComposer({ trigger, suggested: false })}
            >
              {group.rules.map((rule) => (
                <AutomationRuleCard
                  key={rule.id}
                  rule={rule}
                  vocabulary={vocabulary}
                  canWrite={write.canWrite}
                  {...lockProps}
                  connectionName={lookup.connectionName}
                  autoDispatchOn={lookup.autoDispatchOn}
                  pending={actions.pendingRuleId === rule.id}
                  onToggle={actions.toggle}
                  onEdit={(target) => setComposer({ trigger: target.trigger, suggested: false, rule: target })}
                  onDuplicate={(target) =>
                    setComposer({ trigger: target.trigger, suggested: false, duplicateOf: target })
                  }
                  onDelete={actions.requestDelete}
                />
              ))}
            </AutomationEventGroup>
          ))}
          <AutomationOtherEvents
            triggers={unused}
            vocabulary={vocabulary}
            noRulesAtAll={groups.length === 0}
            canWrite={write.canWrite}
            {...lockProps}
            onAdd={(trigger) => setComposer({ trigger, suggested: false })}
          />
        </div>
        <AutomationActionAvailabilityPanel actions={vocabulary.actions} />
      </div>
      {composer ? (
        <AutomationComposerDialog
          open
          onOpenChange={(open) => {
            if (!open) setComposer(null);
          }}
          trigger={composer.trigger}
          vocabulary={vocabulary}
          prefillSuggested={composer.suggested}
          rule={composer.rule}
          duplicateOf={composer.duplicateOf}
        />
      ) : null}
    </>,
  );
}
