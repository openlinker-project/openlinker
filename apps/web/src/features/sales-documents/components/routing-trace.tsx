/**
 * RoutingTrace (#4437 S7)
 *
 * Why an order gets the document it gets, verdict first: the document (or one of the two held
 * states), then the facts it was decided on, then the steps of the country fallback - the
 * country's rules, its last row ("the rest of the orders"), the rest of the world - each marked
 * used, skipped or where it stopped. Only the rules that can reach the order's channel are listed;
 * the others collapse into one line, and the rest-of-the-world step is shown only when the country
 * hands over to it. One component for the order check's detail pane and the order page, so both
 * explain a decision the same way.
 *
 * Everything comes from the server's trace; the browser evaluates nothing. Rule wording is read
 * from the rules list, so a rule deleted since still shows its results, named only by field.
 *
 * @module features/sales-documents/components
 */
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '@openlinker/ui';
import { HelpHint } from '../../../shared/ui/help-hint';
import { useGuide } from '../../../shared/ui/guide-drawer';
import type {
  SalesDocumentIssuedRef,
  SalesDocumentOrderFacts,
  SalesDocumentRoutingTrace,
  SalesDocumentTraceRule,
  SalesDocumentTraceTri,
} from '../api/sales-document-channel.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY, type SalesDocumentRule } from '../api/sales-document-rules.types';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { useSalesDocumentCountryDefaultsQuery } from '../hooks/use-sales-document-country-defaults-query';
import { lastRowOf, type SalesDocumentLastRowValue } from '../lib/last-row';
import {
  heldStateOf,
  missReason,
  ruleTouchesChannel,
  topMissReason,
  traceConditionItems,
  type TraceTextDeps,
} from '../lib/routing-trace-text';
import { SALES_DOCUMENT_UNRESOLVED_REASON_COPY } from '../lib/sales-document-reasons';
import { useCountryPhrase } from '../lib/use-country-phrase';
import { useRuleCopy } from '../lib/use-rule-copy';
import { useSalesDocumentConnections, type SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { SALES_DOCUMENTS_GUIDE_ANCHORS } from '../lib/use-sales-documents-guide';
import { ConnectionName } from './connection-name';
import { DecisionLine } from './decision-line';
import { DocumentKindChip } from './document-kind-chip';
import { Reveal } from './reveal';
import { CheckGlyph, ChevronGlyph, CloseGlyph, PauseGlyph } from './sales-document-glyphs';

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The pieces the trace text functions need, bound to the active language and connections. */
export function useTraceTextDeps(connections: SalesDocumentConnections): TraceTextDeps {
  const pc = useMessages('sales-documents').perChannel;
  const channelName = useCallback((id: string) => connections.channelOf(id).connection.name, [connections]);
  const providerName = useCallback((id: string) => connections.providerOf(id).connection.name, [connections]);
  const rule = useRuleCopy(channelName, providerName);
  return useMemo(() => ({ copy: pc, rule, connectionName: channelName }), [pc, rule, channelName]);
}

/** The sentence a verdict ends with: when the document will exist. */
export function useWhenSentence(
  connections: SalesDocumentConnections
): (decision: SalesDocumentRoutingTrace['decision']) => string {
  const common = useMessages('sales-documents').perChannel.common;
  return (decision) => {
    if (decision.kind === 'unresolved') return '';
    const provider = connections.providerOf(decision.connectionId);
    const mode = provider.modeFor(decision.documentKind);
    // Faktura is feminine and paragon masculine, so the sentence follows the document.
    const kind = decision.documentKind === 'invoice' ? 'invoice' : 'receipt';
    if (mode !== 'batch') return common.whenSentence[mode][kind];
    const time = provider.batchTimeFor(decision.documentKind);
    return time
      ? interpolate(common.whenSentence.batch, { when: interpolate(common.batchAt, { time }) })
      : common.whenSentence.batchNoTime;
  };
}

function TriMark({ t }: { t: SalesDocumentTraceTri }): ReactElement {
  const tri = useMessages('sales-documents').perChannel.common.tri;
  return (
    <span className={`sd-tri sd-tri--${t}`} role="img" aria-label={tri[t]}>
      {t === 'yes' ? <CheckGlyph size={12} /> : t === 'no' ? <CloseGlyph size={12} /> : '?'}
    </span>
  );
}

export interface RoutingTraceProps {
  facts: SalesDocumentOrderFacts;
  trace: SalesDocumentRoutingTrace;
  /** The document the order already has; the verdict then compares it with today's rules. */
  issued?: SalesDocumentIssuedRef | null;
  /** Shows "Open order" under the trace. */
  onOpen?: () => void;
  /** Shows the "Order of decisions" guide link; off where the page has its own help. */
  showDecisionOrder?: boolean;
}

export function RoutingTrace({ facts, trace, issued, onOpen, showDecisionOrder = true }: RoutingTraceProps): ReactElement {
  const pc = useMessages('sales-documents').perChannel;
  const t = pc.trace;
  const plural = usePlural();
  const openGuide = useGuide();
  const connections = useSalesDocumentConnections();
  const deps = useTraceTextDeps(connections);
  const whenSentence = useWhenSentence(connections);
  const country = facts.country ?? '';
  const ci = useCountryPhrase(country);
  const [showMiss, setShowMiss] = useState(false);

  const countryRules = useSalesDocumentRulesQuery(country);
  const worldRules = useSalesDocumentRulesQuery(SALES_DOCUMENT_REST_OF_WORLD_COUNTRY);
  const countryDefaults = useSalesDocumentCountryDefaultsQuery(country);
  const ruleById = useMemo(() => {
    const map = new Map<string, SalesDocumentRule>();
    for (const r of [...(countryRules.data ?? []), ...(worldRules.data ?? [])]) map.set(r.id, r);
    return map;
  }, [countryRules.data, worldRules.data]);

  const { decision, tier, restOfWorldSkipped } = trace;
  const act = trace.rules.filter((r) => r.scope === 'country');
  const hit = act.filter((r) => r.matched);
  // Only the rules that could ever reach this order's channel are worth reading; the rest are one line.
  const near = act.filter((r) => {
    const def = ruleById.get(r.ruleId);
    return !r.matched && (!def || ruleTouchesChannel(def, facts.sourceConnectionId));
  });
  const far = act.length - hit.length - near.length;
  // The last row as the trace proves it, else as stored: falling through to the rest of the world
  // means "jak pozostałe kraje", and the default tier means a document.
  const lastRow: SalesDocumentLastRowValue['mode'] = !restOfWorldSkipped
    ? 'inherit'
    : tier === 'default'
      ? 'document'
      : decision.kind === 'unresolved' && decision.reason === 'country-set-to-hold'
        ? 'hold'
        : lastRowOf(countryDefaults.data ?? []).mode;
  // The country has settings of its own: a rule (any state) or a last row other than "inherit".
  const set = restOfWorldSkipped || act.length > 0 || (countryRules.data?.length ?? 0) > 0 || lastRow !== 'inherit';
  const usesWorld = tier !== 'account' && (!set || lastRow === 'inherit');
  const heldState = issued ? null : heldStateOf(decision);
  const held = decision.kind === 'unresolved';
  const same =
    !!issued && !held && issued.kind === decision.documentKind && issued.connectionId === decision.connectionId;
  const top = topMissReason(near, deps);
  const reasons = new Set(near.map((r) => missReason(r, deps))).size;
  const missedLabel = plural(near.length, t.missed);
  const decidedId = decision.kind === 'route' ? decision.ruleId : undefined;
  const decided = decidedId ? trace.rules.find((r) => r.ruleId === decidedId) : undefined;
  const provider = (id: string): ReactElement => (
    <ConnectionName connection={connections.providerOf(id).connection} small prov />
  );

  const ruleHead = (r: SalesDocumentTraceRule): ReactElement | null => {
    const def = ruleById.get(r.ruleId);
    if (!def) return null;
    return (
      <span className="sd-steps2__rule">
        <DocumentKindChip kind={def.documentKind} size="sm" />
        {provider(def.connectionId)}
      </span>
    );
  };
  const condsOf = (r: SalesDocumentTraceRule): ReactElement => (
    <span className="sd-trace__conds">
      {traceConditionItems(ruleById.get(r.ruleId), r, facts, deps).map((item) => (
        <span key={item.key} className={`sd-cond sd-cond--${item.result}`}>
          <TriMark t={item.result} />
          {item.label}
        </span>
      ))}
    </span>
  );

  const ruleStepNote = !set
    ? t.step.skippedNothingSet
    : !act.length
      ? t.step.noActiveRules
      : hit.length === 0
        ? t.step.noneMatch
        : hit.length === 1
          ? t.step.oneMatches
          : interpolate(t.step.manyMatch, { count: hit.length });
  const defaultStepNote = !set
    ? t.step.skippedNothingSet
    : tier === 'rule'
      ? t.step.defaultSkippedRule
      : tier === 'account'
        ? t.step.defaultSkippedAccount
      : tier === 'held-two'
        ? t.step.defaultSkippedTwo
        : lastRow === 'document'
          ? t.step.defaultUsed
          : lastRow === 'hold'
            ? t.step.defaultHold
            : t.step.defaultInherit;
  const worldStepNote =
    tier === 'world'
      ? set
        ? t.step.worldUsedRow
        : interpolate(t.step.worldUsed, { in: ci.in })
      : tier === 'held-none'
        ? t.step.worldHeld
        : interpolate(t.step.worldSkipped, { country: ci.name, has: ci.has });
  const paymentValue =
    facts.paymentMethod && facts.paymentMethod !== 'unknown'
      ? facts.paymentMethod === 'online'
        ? pc.common.paymentInSentence.online
        : pc.common.payment[facts.paymentMethod]
      : t.value.unknownFeminine;
  const yesNo = (v: boolean | undefined, yes: string, no: string, unknown: string): string =>
    v === undefined ? unknown : v ? yes : no;
  const heldSentence =
    heldState === 'two-rules'
      ? plural(hit.length, t.heldTwo)
      : tier === 'account'
        ? SALES_DOCUMENT_UNRESOLVED_REASON_COPY['account-without-documents'].detail
      : lastRow === 'hold'
        ? interpolate(t.heldCountryHold, { from: ci.from })
        : set
          ? t.heldWorldHold
          : cap(interpolate(t.heldNothingSet, { in: ci.in }));

  return (
    <div className="sd-trace2">
      <div className={cx('sd-verdict', !issued && held && 'is-held', !!issued && !same && 'is-differs')}>
        {issued ? (
          <>
            <p className="sd-verdict__big">
              <DocumentKindChip kind={issued.kind} />
              {issued.number && <b className="sd-verdict__no">{issued.number}</b>}
              {provider(issued.connectionId)}
            </p>
            <p>
              {same ? (
                t.issuedSame
              ) : (
                <>
                  {t.issuedDiffers[issued.kind === 'invoice' ? 'invoice' : 'receipt']}{' '}
                  <DecisionLine
                    decision={decision}
                    connection={held ? null : connections.providerOf(decision.connectionId).connection}
                  />
                </>
              )}
            </p>
          </>
        ) : heldState ? (
          <>
            <p className="sd-verdict__big">
              <PauseGlyph size={18} />
              {interpolate(t.heldTitle, {
                state: (heldState === 'two-rules' ? pc.common.heldTwoRules : pc.common.heldNoSetting).toLowerCase(),
              })}
            </p>
            <p>{heldSentence}</p>
          </>
        ) : decision.kind !== 'unresolved' ? (
          <>
            <p className="sd-verdict__big">
              <DocumentKindChip kind={decision.documentKind} />
              {provider(decision.connectionId)}
            </p>
            <p>
              {tier === 'rule' && decided
                ? interpolate(t.ruleMatched, {
                    conditions: traceConditionItems(ruleById.get(decided.ruleId), decided, facts, deps)
                      .map((i) => i.label)
                      .join(', '),
                  })
                : tier === 'default'
                  ? interpolate(t.defaultUsed, { from: ci.from })
                  : set
                    ? t.worldInherit
                    : cap(interpolate(t.worldUsed, { in: ci.in }))}{' '}
              {whenSentence(decision)}
            </p>
          </>
        ) : null}
      </div>

      <ul className="sd-facts" aria-label={t.factsAria}>
        <li>
          <span>{t.fact.country}</span>
          <b>{country ? ci.name : t.value.unknown}</b>
        </li>
        <li>
          <span>{t.fact.channel}</span>
          <b>{facts.sourceConnectionId ? deps.connectionName(facts.sourceConnectionId) : pc.common.unknownSourceLower}</b>
        </li>
        <li>
          <span>{t.fact.taxId}</span>
          <b>
            {yesNo(facts.buyerHasTaxId, t.value.given, t.value.notGiven, t.value.unknown)}
            {facts.buyerHasTaxId === undefined && (
              <HelpHint guide={SALES_DOCUMENTS_GUIDE_ANCHORS.unknown} label={t.unknownTaxHelp} />
            )}
          </b>
        </li>
        <li>
          <span>{t.fact.wantsInvoice}</span>
          <b>{yesNo(facts.buyerWantsInvoice, t.value.yes, t.value.no, t.value.unknownNeuter)}</b>
        </li>
        <li>
          <span>{t.fact.amount}</span>
          <b>{deps.rule.money(facts.totalGross, facts.currency)}</b>
        </li>
        <li>
          <span>{t.fact.payment}</span>
          <b>{paymentValue}</b>
        </li>
      </ul>

      <ol className="sd-steps2">
        <li className={cx(tier === 'rule' && 'is-used', tier === 'held-two' && 'is-stop', !set && 'is-skip')}>
          <p className="sd-steps2__t">
            {interpolate(t.step.rules, { in: ci.in })}
            <small>{ruleStepNote}</small>
          </p>
          {hit.map((r) => (
            <div key={r.ruleId} className="sd-steps2__hit">
              {ruleHead(r)}
              {condsOf(r)}
            </div>
          ))}
          {near.length > 0 && (
            <>
              <button
                type="button"
                className="sd-link sd-linkbtn sd-steps2__more"
                aria-expanded={showMiss}
                onClick={() => setShowMiss((v) => !v)}
              >
                <ChevronGlyph size={13} />
                {top
                  ? interpolate(near.length > 1 && reasons > 1 ? t.missedMost : t.missedOne, {
                      missed: missedLabel,
                      reason: top,
                    })
                  : missedLabel}
              </button>
              <Reveal open={showMiss}>
                <ul className="sd-steps2__miss">
                  {near.map((r) => (
                    <li key={r.ruleId}>
                      {ruleHead(r)}
                      {condsOf(r)}
                    </li>
                  ))}
                </ul>
              </Reveal>
            </>
          )}
          {far > 0 && <p className="sd-steps2__far">{plural(far, t.otherChannels)}</p>}
        </li>
        {tier === 'account' && (
          <li className="is-used">
            <p className="sd-steps2__t">
              {t.step.account}
              <small>{t.step.accountUsed}</small>
            </p>
          </li>
        )}
        <li
          className={cx(
            tier === 'default' && 'is-used',
            tier === 'held-none' && set && lastRow === 'hold' && 'is-stop',
            (!set || tier === 'rule' || tier === 'account' || tier === 'held-two') && 'is-skip'
          )}
        >
          <p className="sd-steps2__t">
            {interpolate(t.step.default, { from: ci.from })}
            <small>{defaultStepNote}</small>
          </p>
        </li>
        {usesWorld && (
          <li className={cx(tier === 'world' && 'is-used', tier === 'held-none' && 'is-stop')}>
            <p className="sd-steps2__t">
              {t.step.world}
              <small>{worldStepNote}</small>
            </p>
          </li>
        )}
      </ol>
      {(onOpen || (showDecisionOrder && openGuide)) && (
        <p className="sd-trace2__foot">
          {onOpen && (
            <Button tone="secondary" className="sd-btn-sm" onClick={onOpen}>
              {pc.common.openOrder}
            </Button>
          )}
          {showDecisionOrder && openGuide && (
            <button
              type="button"
              className="sd-link sd-linkbtn"
              onClick={() => openGuide(SALES_DOCUMENTS_GUIDE_ANCHORS.order)}
            >
              {t.decisionOrder}
            </button>
          )}
        </p>
      )}
    </div>
  );
}
