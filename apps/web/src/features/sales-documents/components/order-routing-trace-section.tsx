/**
 * OrderRoutingTraceSection (#4437 S7)
 *
 * The order page's part of the routing story, under its sales-document card: who will issue the
 * document and when (by hand, in the next batch, or on its own once paid) while none exists yet,
 * and a "Why this document" disclosure holding the same routing trace the order check shows. The
 * card above keeps its own Issue button; this section only explains.
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { usePermission } from '../../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../../shared/i18n';
import type {
  SalesDocumentIssuedRef,
  SalesDocumentOrderFacts,
  SalesDocumentRoutingTrace,
} from '../api/sales-document-channel.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { useRuleCopy } from '../lib/use-rule-copy';
import { useSalesDocumentConnections } from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { Reveal } from './reveal';
import { RoutingTrace, useWhenSentence } from './routing-trace';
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
  const canIssue = usePermission('invoices:write');
  const connections = useSalesDocumentConnections();
  const whenSentence = useWhenSentence(connections);
  const [why, setWhy] = useState(false);
  const d = trace.decision;
  const pending = !issued && d.kind !== 'unresolved' ? d : null;
  const provider = pending ? connections.providerOf(pending.connectionId) : null;
  // No line until the issue mode is known: a guessed "manual" would tell the wrong person to act.
  const mode =
    pending && provider && connections.query.isSuccess ? provider.modeFor(pending.documentKind) : null;
  const batchTime = pending && provider && mode === 'batch' ? provider.batchTimeFor(pending.documentKind) : '';
  const held = d.kind === 'unresolved' && !issued;
  const rule = useRuleCopy(
    (id) => connections.channelOf(id).connection.name,
    (id) => connections.providerOf(id).connection.name
  );
  const country = facts.country ?? '';
  const countryRules = useSalesDocumentRulesQuery(country);
  const worldRules = useSalesDocumentRulesQuery(SALES_DOCUMENT_REST_OF_WORLD_COUNTRY);
  // The rules that collided; a rule deleted since the trace has no wording and is left out.
  const ruleById = new Map([...(countryRules.data ?? []), ...(worldRules.data ?? [])].map((x) => [x.id, x]));
  const clash = held
    ? trace.rules.filter((r) => r.matched).flatMap((r) => ruleById.get(r.ruleId) ?? [])
    : [];

  return (
    <div className="sd-root sd-order-trace" data-testid="sales-document-routing-trace">
      {pending && mode && (
        <>
          <p className="sd-doccard__who">
            <span>{o.willIssue}</span>
            <ConnectionName connection={connections.providerOf(pending.connectionId).connection} small />
            <SalesDocumentTag tone={mode === 'manual' ? 'manual' : 'quiet'}>
              {mode === 'manual'
                ? o.tagToIssue
                : mode === 'batch'
                  ? batchTime
                    ? interpolate(o.tagInBatch, { time: batchTime })
                    : o.tagBatch
                  : o.tagAuto}
            </SalesDocumentTag>
          </p>
          {mode === 'manual' && !canIssue ? (
            <p className="sd-locked">
              <LockGlyph size={14} />
              {o.issueLocked}
            </p>
          ) : (
            <p className="sd-quiet">{whenSentence(pending)}</p>
          )}
        </>
      )}
      {held && (
        <>
          <p className="sd-doccard__who">
            <b>{o.documentHeld}</b>
          </p>
          {clash.length > 0 && (
            <ul className="sd-clash">
              {clash.map((x) => (
                <li key={x.id}>{rule.ruleText(x)}</li>
              ))}
            </ul>
          )}
          <p>
            <Link className="button button--secondary" to={salesDocumentsPaths.market(country || undefined)}>
              {o.fixRules}
            </Link>
          </p>
        </>
      )}
      <button type="button" className="sd-disclose" aria-expanded={why} onClick={() => setWhy((v) => !v)}>
        <ChevronGlyph size={14} />
        {held ? o.whyHeld : o.whyDocument}
      </button>
      <Reveal open={why}>
        <div className="sd-why">
          <RoutingTrace facts={facts} trace={trace} issued={issued} showDecisionOrder={false} />
        </div>
      </Reveal>
    </div>
  );
}
