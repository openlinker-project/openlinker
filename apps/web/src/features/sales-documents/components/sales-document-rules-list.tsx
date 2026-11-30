/**
 * Sales-Document Rules List (#2170, mockup tab 02 "Rules for {country}")
 *
 * Read top-to-bottom as independent conditions — order carries no meaning
 * (there is no `priority` field, deliberately: see `SalesDocumentRuleConflictException`).
 * Each rule renders its own provenance tag when adopted from a starter
 * template, and its own effective-date range.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useClientList } from '../../../shared/hooks/use-client-list';
import { ClientListNoMatches, ClientListPager, ClientListSearch } from '../../../shared/ui/client-list-controls';
import { OverflowChips } from '../../../shared/ui/overflow-list';
import { useEffect, useState, type ReactElement } from 'react';
import { useConnectionsQuery } from '../../connections';
import { Alert } from '../../../shared/ui/alert';
import { Button } from '../../../shared/ui/button';
import { LoadingState, ErrorState } from '../../../shared/ui/feedback-state';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { useDeleteSalesDocumentRuleMutation } from '../hooks/use-delete-sales-document-rule-mutation';
import { SalesDocumentRuleComposerDialog } from './sales-document-rule-composer-dialog';
import { describeSalesDocumentCondition } from '../lib/describe-sales-document-condition';
import {
  countRulesUsingBuyerTaxId,
  describeBuyerTaxIdRuleCount,
  usesBuyerTaxIdCondition,
} from '../lib/describe-sales-document-tax-id-coverage';
import {
  describeSalesDocumentDestinationWarning,
  describeSalesDocumentDestinationWarningTitle,
  findSalesDocumentDestinationWarnings,
} from '../lib/find-sales-document-destination-warnings';
import type { SalesDocumentRule } from '../api/sales-document-rules.types';
import { interpolate, useMessages } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';

interface SalesDocumentRulesListProps {
  country: string;
}

function ruleResultLabel(rule: SalesDocumentRule, kind: { invoice: string; receipt: string }): string {
  return rule.documentKind === 'invoice' ? kind.invoice : kind.receipt;
}

/** One place minting the row's DOM id, so the anchor and the lookup cannot drift. */
function ruleCardDomId(ruleId: string): string {
  return `rule-card-${ruleId}`;
}

export function SalesDocumentRulesList({ country }: SalesDocumentRulesListProps): ReactElement {
  const messages = useMessages('sales-documents');
  const copy = messages.salesDocumentRulesList;
  const rulesQuery = useSalesDocumentRulesQuery(country);
  const connectionsQuery = useConnectionsQuery();
  const deleteRule = useDeleteSalesDocumentRuleMutation();
  const [composerOpen, setComposerOpen] = useState(false);
  const [highlightedRuleId, setHighlightedRuleId] = useState<string | null>(null);

  // Scroll only once the composer has closed AND the browser has painted that
  // close. Radix locks the body with `react-remove-scroll`, which restores the
  // scroll position when the lock releases, so a scroll issued inside the click
  // handler - or even in the effect that follows it - can be undone. One frame
  // later the dialog is gone and the lock with it.
  //
  // Focus MOVES to the row, in the same frame (#3190 review). Scroll plus an
  // outline is a sighted-only, colour-only affordance: Radix returns focus to
  // the `+ Add rule` trigger on close, so a keyboard or screen-reader user
  // ended up exactly where they started with nothing to say anything had
  // happened. `preventScroll` because `scrollIntoView` above has already
  // chosen the position - letting focus scroll again would fight it. The
  // `connection-mappings-page.tsx` reveal is the in-repo precedent for the
  // pair.
  useEffect(() => {
    if (composerOpen || highlightedRuleId === null) return undefined;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById(ruleCardDomId(highlightedRuleId));
      row?.scrollIntoView({ block: 'center' });
      row?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [composerOpen, highlightedRuleId]);

  // The accent is an attention cue for one arrival, not a persistent mark on
  // the row: a highlight that never clears reads as a property of the rule.
  // Cleared when the composer opens again, so the next rival starts from a
  // list with nothing already accented.
  useEffect(() => {
    if (composerOpen) setHighlightedRuleId(null);
  }, [composerOpen]);
  const allRules = rulesQuery.data ?? [];
  const ruleList = useClientList(allRules, (r) => `${r.documentKind} ${r.connectionId} ${r.conditions.map((c) => describeSalesDocumentCondition(c)).join(' ')}`, 50);
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);

  if (rulesQuery.isLoading || connectionsQuery.isLoading) {
    return <LoadingState title={copy.loading.title} message={copy.loading.message} />;
  }
  if (rulesQuery.error || connectionsQuery.error) {
    return (
      <ErrorState
        title={copy.loadError}
        message={describeApiError(rulesQuery.error ?? connectionsQuery.error, 'sales-documents')}
      />
    );
  }

  const rules = rulesQuery.data ?? [];
  const connections = connectionsQuery.data ?? [];
  const taxIdRuleCount = countRulesUsingBuyerTaxId(rules);
  const destinationWarnings = findSalesDocumentDestinationWarnings(rules, connections);

  return (
    <div className="page-section">
      <div className="detail-section__title-row">
        <p className="eyebrow" style={{ marginBottom: 2 }}>
          {interpolate(copy.heading, { country: country === '*' ? copy.restOfWorld : country })}
        </p>
        <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
          <Button
            className="button--sm"
            data-testid="rules-add"
            disabled={!write.canWrite}
            onClick={() => setComposerOpen(true)}
          >
            {copy.addRule}
          </Button>
        </ReadOnlyLock>
      </div>
      <p className="muted-text">
        {copy.intro}
      </p>

      {taxIdRuleCount > 0 ? (
        <Alert tone="warning" title={describeBuyerTaxIdRuleCount(taxIdRuleCount)}>
          {copy.taxIdWarning}
        </Alert>
      ) : null}

      <ClientListSearch list={ruleList} total={rules.length} />
      <ClientListNoMatches list={ruleList} />
      {ruleList.pageItems.map((rule) => {
        const ruleIndex = rules.indexOf(rule);
        const connectionName =
          connections.find((c) => c.id === rule.connectionId)?.name ?? rule.connectionId;
        const isDeletingThisRule = deleteRule.isPending && deleteRule.variables === rule.id;
        const deleteFailedForThisRule =
          deleteRule.isError && deleteRule.variables === rule.id ? deleteRule.error : null;
        return (
          <div
            key={rule.id}
            id={ruleCardDomId(rule.id)}
            // `rule-row-{n}` is the literal hook
            // `docs/plans/mockups/sales-document-rule-composer.html` declares
            // for a rule row (#3196). The id-keyed `rule-card-{ruleId}` it
            // replaces survives as this element's `id` — which is what the
            // reveal effect above and this component's unit spec already use —
            // so nothing lost an addressing route, and an element can carry
            // only one `data-testid`.
            data-testid={`rule-row-${ruleIndex}`}
            // Programmatically focusable, never in the tab order (#3190
            // review): the reveal effect above moves focus here so the row is
            // announced, and a row is not a control an operator should have to
            // tab through on the way to the next one.
            tabIndex={-1}
            className={
              highlightedRuleId === rule.id ? 'rule-card rule-card--highlighted' : 'rule-card'
            }
          >
            <div className="rule-card__flow">
              <OverflowChips
                limit={4}
                items={rule.conditions.map((condition, index) => ({
                  key: String(index),
                  searchText: describeSalesDocumentCondition(condition),
                  node: <span className="condition-chip">{describeSalesDocumentCondition(condition)}</span>,
                }))}
              />
              <span className="rule-card__arrow" aria-hidden="true">
                →
              </span>
              <span className="rule-card__result">
                {interpolate(copy.result, {
                  kind: ruleResultLabel(rule, messages.documentKind),
                  connection: connectionName,
                })}
              </span>
            </div>
            <div className="rule-card__meta">
              {rule.provenance ? (
                <span className="provenance-tag">
                  {interpolate(copy.provenance, { provenance: rule.provenance })}
                </span>
              ) : null}
              {usesBuyerTaxIdCondition(rule) ? (
                <span
                  className="provenance-tag"
                  title={copy.taxIdTag.title}
                >
                  {copy.taxIdTag.label}
                </span>
              ) : null}
              <span className="rule-card__dates">
                {rule.effectiveTo
                  ? interpolate(copy.endsOn, { date: rule.effectiveTo })
                  : copy.noEndDate}
              </span>
              <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
                <Button
                  tone="secondary"
                  className="button--sm"
                  disabled={!write.canWrite || isDeletingThisRule}
                  onClick={() => deleteRule.mutate(rule.id)}
                >
                  {isDeletingThisRule ? copy.deleting : copy.delete}
                </Button>
              </ReadOnlyLock>
            </div>
            {deleteFailedForThisRule ? (
              <Alert tone="error">{deleteFailedForThisRule.message}</Alert>
            ) : null}
          </div>
        );
      })}

      <ClientListPager list={ruleList} />

      {destinationWarnings.length > 0 ? (
        <div data-testid="rules-destination-warning">
          <Alert
            tone="warning"
            title={describeSalesDocumentDestinationWarningTitle(destinationWarnings.length)}
          >
            {destinationWarnings.map((warning) => (
              <p key={warning.connectionId}>{describeSalesDocumentDestinationWarning(warning)}</p>
            ))}
          </Alert>
        </div>
      ) : null}

      {rules.length === 0 ? <p className="muted-text">{copy.empty}</p> : null}

      <SalesDocumentRuleComposerDialog
        country={country}
        open={composerOpen}
        onOpenChange={setComposerOpen}
        onOpenRule={(ruleId) => {
          // Reveal the rival the composer just named (#3190). Highlight, scroll
          // AND focus: on a long list the row is usually off-screen, and a
          // highlight nobody can see is the same as no affordance at all.
          //
          // Scrolling here would be wasted. The dialog is still mounted, and
          // Radix locks the body with `react-remove-scroll`, which restores the
          // scroll position when the lock releases - so a scroll issued now is
          // either a no-op or undone a frame later. Record the intent; the
          // effect below scrolls once the dialog has actually closed.
          setHighlightedRuleId(ruleId);
        }}
      />
    </div>
  );
}
