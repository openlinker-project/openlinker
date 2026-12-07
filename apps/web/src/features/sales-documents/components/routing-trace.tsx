/**
 * RoutingTrace (#4437 S7)
 *
 * Why an order gets the document it gets, verdict first: the document (or "Held"), then the facts
 * it was decided on, then the three steps of the country fallback - the country's rules, its
 * default, the rest of the world - each marked used, skipped or where it stopped. One component for
 * the order check's detail pane and the order page, so both explain a decision the same way.
 *
 * Everything comes from the server's trace; the browser evaluates nothing. Rule wording is read
 * from the rules list, so a rule deleted since still shows its results, named only by field.
 *
 * @module features/sales-documents/components
 */
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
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
import {
  topMissReason,
  traceConditionItems,
  type TraceTextDeps,
} from '../lib/routing-trace-text';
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
    if (mode !== 'batch') return common.whenSentence[mode];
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
  const ruleById = useMemo(() => {
    const map = new Map<string, SalesDocumentRule>();
    for (const r of [...(countryRules.data ?? []), ...(worldRules.data ?? [])]) map.set(r.id, r);
    return map;
  }, [countryRules.data, worldRules.data]);

  const { decision, tier, restOfWorldSkipped } = trace;
  const act = trace.rules.filter((r) => r.scope === 'country');
  const hit = act.filter((r) => r.matched);
  const miss = act.filter((r) => !r.matched);
  // The country has settings of its own unless the rest of the world answered, or nobody did.
  const set = tier !== 'world' && (tier !== 'held-none' || restOfWorldSkipped);
  const held = decision.kind === 'unresolved';
  const same =
    !!issued && !held && issued.kind === decision.documentKind && issued.connectionId === decision.connectionId;
  const top = topMissReason(miss, deps);
  const missedLabel = plural(miss.length, t.missed);
  const decidedId = decision.kind === 'route' ? decision.ruleId : undefined;
  const decided = decidedId ? trace.rules.find((r) => r.ruleId === decidedId) : undefined;

  const ruleHead = (r: SalesDocumentTraceRule): ReactElement | null => {
    const def = ruleById.get(r.ruleId);
    if (!def) return null;
    return (
      <span className="sd-steps2__rule">
        <DocumentKindChip kind={def.documentKind} size="sm" />
        <ConnectionName connection={connections.providerOf(def.connectionId).connection} small />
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
    ? t.step.noRules
    : !act.length
      ? t.step.noActiveRules
      : hit.length === 0
        ? t.step.noneMatch
        : hit.length === 1
          ? t.step.oneMatches
          : interpolate(t.step.manyMatch, { count: hit.length });
  const defaultStepNote =
    tier === 'default'
      ? t.step.defaultUsed
      : tier === 'rule'
        ? t.step.defaultNotCheckedRule
        : tier === 'held-two'
          ? t.step.defaultNotCheckedTwo
          : set
            ? t.step.noDefaultDocument
            : t.step.none;
  const worldStepNote =
    tier === 'world'
      ? interpolate(t.step.worldUsed, { in: ci.in })
      : set
        ? interpolate(t.step.worldSkipped, { country: ci.name, has: ci.has })
        : t.step.noDocument;
  const paymentValue =
    facts.paymentMethod && facts.paymentMethod !== 'unknown'
      ? facts.paymentMethod === 'online'
        ? pc.common.paymentInSentence.online
        : pc.common.payment[facts.paymentMethod]
      : t.value.unknown;
  const yesNo = (v: boolean | undefined, yes: string, no: string): string => (v === undefined ? t.value.unknown : v ? yes : no);

  return (
    <div className="sd-trace2">
      <div className={cx('sd-verdict', !issued && held && 'is-held', !!issued && !same && 'is-differs')}>
        {issued ? (
          <>
            <p className="sd-verdict__big">
              <DocumentKindChip kind={issued.kind} />
              {issued.number && <b className="sd-verdict__no">{issued.number}</b>}
              <ConnectionName connection={connections.providerOf(issued.connectionId).connection} small />
            </p>
            <p>
              {same ? (
                t.issuedSame
              ) : (
                <>
                  {t.issuedDiffers}{' '}
                  <DecisionLine
                    decision={decision}
                    connection={held ? null : connections.providerOf(decision.connectionId).connection}
                  />
                </>
              )}
            </p>
          </>
        ) : held ? (
          <>
            <p className="sd-verdict__big">
              <PauseGlyph size={18} />
              {pc.common.held}
            </p>
            <p>
              {tier === 'held-two'
                ? plural(hit.length, t.heldTwo)
                : set
                  ? interpolate(t.heldNoDefault, { in: ci.in })
                  : cap(interpolate(t.heldNothingSet, { in: ci.in }))}
            </p>
          </>
        ) : (
          <>
            <p className="sd-verdict__big">
              <DocumentKindChip kind={decision.documentKind} />
              <ConnectionName connection={connections.providerOf(decision.connectionId).connection} small />
            </p>
            <p>
              {tier === 'rule' && decided
                ? interpolate(t.ruleMatched, {
                    conditions: traceConditionItems(ruleById.get(decided.ruleId), decided, facts, deps)
                      .map((i) => i.label)
                      .join(', '),
                  })
                : tier === 'default'
                  ? interpolate(t.defaultUsed, { in: ci.in })
                  : cap(interpolate(t.worldUsed, { in: ci.in }))}{' '}
              {whenSentence(decision)}
            </p>
          </>
        )}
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
          <b>{yesNo(facts.buyerHasTaxId, t.value.given, t.value.notGiven)}</b>
        </li>
        <li>
          <span>{t.fact.wantsInvoice}</span>
          <b>{yesNo(facts.buyerWantsInvoice, t.value.yes, t.value.no)}</b>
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
          {miss.length > 0 && (
            <>
              <button
                type="button"
                className="sd-link sd-linkbtn sd-steps2__more"
                aria-expanded={showMiss}
                onClick={() => setShowMiss((v) => !v)}
              >
                <ChevronGlyph size={13} />
                {top
                  ? interpolate(miss.length > 1 ? t.missedMost : t.missedOne, { missed: missedLabel, reason: top })
                  : missedLabel}
              </button>
              <Reveal open={showMiss}>
                <ul className="sd-steps2__miss">
                  {miss.map((r) => (
                    <li key={r.ruleId}>
                      {ruleHead(r)}
                      {condsOf(r)}
                    </li>
                  ))}
                </ul>
              </Reveal>
            </>
          )}
        </li>
        <li
          className={cx(
            tier === 'default' && 'is-used',
            tier === 'held-none' && set && 'is-stop',
            (!set || tier === 'rule' || tier === 'held-two') && 'is-skip'
          )}
        >
          <p className="sd-steps2__t">
            {interpolate(t.step.default, { in: ci.in })}
            <small>{defaultStepNote}</small>
          </p>
        </li>
        <li className={cx(tier === 'world' && 'is-used', !set && tier === 'held-none' && 'is-stop', set && 'is-skip')}>
          <p className="sd-steps2__t">
            {t.step.world}
            <small>{worldStepNote}</small>
          </p>
        </li>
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
              onClick={() => openGuide(SALES_DOCUMENTS_GUIDE_ANCHORS.orderSection)}
            >
              {t.decisionOrder}
            </button>
          )}
        </p>
      )}
    </div>
  );
}
