/**
 * OrderRoutingTraceSection (#4437 S7)
 *
 * The order page's part of the routing story, under its sales-document card: who will issue the
 * document and when (by hand, in the next batch, or on its own once paid) while none exists yet,
 * and a "Why this document" disclosure holding the same routing trace the order check shows. The
 * card above keeps its own Issue button; this section only explains.
 *
 * A held order says which of the two held states it is in, each with its own fix: "Rules overlap"
 * opens the composer on one of the rules with the other highlighted (`rule=&hl=`), "Nothing set"
 * opens the country's last row (`lastRow=1`). Held, the section IS the order's document card (one
 * red card with the state, its sentence, the fix and "why held"), and the panel shows nothing else.
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { usePermission } from '../../../shared/auth/use-permission';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import type {
  SalesDocumentIssuedRef,
  SalesDocumentOrderFacts,
  SalesDocumentRoutingTrace,
} from '../api/sales-document-channel.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { heldStateOf } from '../lib/routing-trace-text';
import { SALES_DOCUMENT_UNRESOLVED_REASON_COPY } from '../lib/sales-document-reasons';
import { useCountryPhrase } from '../lib/use-country-phrase';
import { useRuleCopy } from '../lib/use-rule-copy';
import { useSalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { Reveal } from './reveal';
import { RoutingTrace } from './routing-trace';
import { ChevronGlyph, LockGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';

export interface OrderRoutingTraceSectionProps {
  facts: SalesDocumentOrderFacts;
  trace: SalesDocumentRoutingTrace;
  /** The order's issued document; `null` while it has none. */
  issued: SalesDocumentIssuedRef | null;
}

export function OrderRoutingTraceSection({ facts, trace, issued }: OrderRoutingTraceSectionProps): ReactElement {
  const pc = useMessages('sales-documents').perChannel;
  const o = pc.order;
  const plural = usePlural();
  const canIssue = usePermission('invoices:write');
  const canFix = usePermission('connections:write');
  const connections = useSalesDocumentConnections();
  const [why, setWhy] = useState(false);
  const d = trace.decision;
  const pending = !issued && d.kind !== 'unresolved' ? d : null;
  const provider = pending ? connections.providerOf(pending.connectionId) : null;
  // No line until the issue mode is known: a guessed "manual" would tell the wrong person to act.
  const mode =
    pending && provider && connections.query.isSuccess ? provider.modeFor(pending.documentKind) : null;
  const batchTime = pending && provider && mode === 'batch' ? provider.batchTimeFor(pending.documentKind) : '';
  const kind = pending?.documentKind === 'invoice' ? 'invoice' : 'receipt';
  const heldState = issued ? null : heldStateOf(d);
  const rule = useRuleCopy(
    (id) => connections.channelOf(id).connection.name,
    (id) => connections.providerOf(id).connection.name
  );
  const country = facts.country ?? '';
  const ci = useCountryPhrase(country);
  const countryRules = useSalesDocumentRulesQuery(country);
  const worldRules = useSalesDocumentRulesQuery(SALES_DOCUMENT_REST_OF_WORLD_COUNTRY);
  // The rules that collided; a rule deleted since the trace has no wording and is left out.
  const ruleById = new Map([...(countryRules.data ?? []), ...(worldRules.data ?? [])].map((x) => [x.id, x]));
  const matched = trace.rules.filter((r) => r.matched);
  const clash = heldState === 'two-rules' ? matched.flatMap((r) => ruleById.get(r.ruleId) ?? []) : [];
  // The country's own last row holds; otherwise the rest of the world does (or nothing is set).
  const countryHolds = d.kind === 'unresolved' && d.reason === 'country-set-to-hold' && trace.restOfWorldSkipped;
  // Chosen for the account, on the connections page (#4674): no country setting to fix.
  const accountIssuesNone =
    d.kind === 'unresolved' && d.reason === 'account-without-documents'
      ? SALES_DOCUMENT_UNRESOLVED_REASON_COPY[d.reason]
      : null;
  const fixLink = (params: Record<string, string>): string =>
    `${salesDocumentsPaths.market(country || undefined)}${country ? '&' : '?'}${new URLSearchParams(params).toString()}`;

  return (
    <div
      className={['sd-root sd-order-trace', heldState ? 'sd-card sd-doccard sd-doccard--held' : '']
        .filter(Boolean)
        .join(' ')}
      data-testid="sales-document-routing-trace"
    >
      {pending && mode && (
        <>
          <p className="sd-doccard__who">
            <span>{o.willIssue}</span>
            <ConnectionName connection={connections.providerOf(pending.connectionId).connection} small prov />
            <SalesDocumentTag tone={mode === 'manual' ? 'manual' : 'quiet'}>
              {mode === 'manual'
                ? o.tagToIssue
                : mode === 'batch'
                  ? batchTime
                    ? interpolate(o.tagInBatch, { time: batchTime })
                    : o.tagBatch
                  : o.tagAuto[kind]}
            </SalesDocumentTag>
          </p>
          {mode === 'manual' ? (
            canIssue ? (
              <p className="sd-quiet">{o.waitsManual[kind]}</p>
            ) : (
              <p className="sd-locked">
                <LockGlyph size={14} />
                {o.issueLocked}
              </p>
            )
          ) : null}
        </>
      )}
      {heldState && (
        <>
          <header className="sd-card__head">
            <h2>{o.heldTitle}</h2>
            <SalesDocumentTag tone="err">
              {heldState === 'two-rules'
                ? pc.common.heldTwoRules
                : (accountIssuesNone?.short ?? pc.common.heldNoSetting)}
            </SalesDocumentTag>
          </header>
          {heldState === 'two-rules' ? (
            <>
              <p className="sd-doccard__lead">{plural(matched.length, o.heldTwo)}</p>
              {clash.length > 0 && (
                <ul className="sd-clash sd-clash--plain">
                  {clash.map((x) => (
                    <li key={x.id}>{rule.ruleText(x)}</li>
                  ))}
                </ul>
              )}
              {canFix && clash[0] ? (
                <Link
                  className="button button--primary"
                  to={fixLink(clash[1] ? { rule: clash[0].id, hl: clash[1].id } : { rule: clash[0].id })}
                >
                  {o.fixRule}
                </Link>
              ) : null}
            </>
          ) : accountIssuesNone ? (
            <p className="sd-doccard__lead">{accountIssuesNone.detail}</p>
          ) : (
            <>
              <p className="sd-doccard__lead">
                {countryHolds ? interpolate(o.heldCountryHold, { from: ci.from }) : o.heldWorldHold}
              </p>
              {canFix ? (
                <Link className="button button--primary" to={fixLink({ lastRow: '1' })}>
                  {countryHolds ? interpolate(o.fixLastRow, { from: ci.from }) : o.fixWorld}
                </Link>
              ) : null}
            </>
          )}
        </>
      )}
      <button type="button" className="sd-disclose" aria-expanded={why} onClick={() => setWhy((v) => !v)}>
        <ChevronGlyph size={14} />
        {heldState ? o.whyHeld : o.whyDocument}
      </button>
      <Reveal open={why}>
        <div className="sd-why">
          <RoutingTrace facts={facts} trace={trace} issued={issued} showDecisionOrder={false} />
        </div>
      </Reveal>
    </div>
  );
}
