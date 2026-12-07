/**
 * SalesDocumentsConnectionsScreen (#4437)
 *
 * The "Połączenia" place of "Dokumenty sprzedaży": one row per connection that issues documents -
 * what it issues, where the rules and defaults use it, and when it issues (after payment, by the
 * Issue button, or in batches). When it issues is a property of the CONNECTION, so it is set here
 * and never on a rule. A connection that needs reconnecting issues nothing, and says so instead.
 *
 * The issue mode writes the existing per-kind trigger model (`salesDocument.triggerModels[kind]`),
 * every kind the connection issues at once: these screens show one mode per connection.
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useApiClient } from '../../../app/api/api-client-provider';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, renderRich, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { EmptyState, ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import { useDemoMode } from '../../system';
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useSalesDocumentBatchOverviewQuery } from '../hooks/use-sales-document-batch-overview-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useUpdateSalesDocumentMutation } from '../hooks/use-update-sales-document-mutation';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import {
  useSalesDocumentConnections,
  type SalesDocumentProvider,
} from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { LockGlyph } from './sales-document-glyphs';
import { SalesDocumentTag } from './sales-document-tag';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';
import { Seg } from './seg';

const MODES: readonly SalesDocumentIssueMode[] = ['auto', 'manual', 'batch'];

/** The trigger model a mode writes; an automatic connection already on "shipped" keeps it. */
export const TRIGGER_MODEL_FOR_MODE: Record<SalesDocumentIssueMode, string> = {
  auto: 'auto-on-paid',
  manual: 'manual',
  batch: 'batched',
};

function BatchHint({ connectionId }: { connectionId: string }): ReactElement {
  const copy = useMessages('sales-documents').perChannel.connections;
  const format = useFormat();
  const overview = useSalesDocumentBatchOverviewQuery(connectionId);
  const next = (overview.data?.schedules ?? [])
    .filter((s) => s.batched)
    .flatMap((s) => s.nextSlots)
    .map((s) => s.slotAt)
    .sort()[0];
  return (
    <>
      {next
        ? interpolate(copy.hint.batch, { when: format.dateTime(next) })
        : copy.hint.batchUnscheduled}{' '}
      <Link className="sd-namebtn" to={salesDocumentsPaths.connectionBatches(connectionId)}>
        {copy.scheduleLink}
      </Link>
    </>
  );
}

export function SalesDocumentsConnectionsScreen(): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const cc = copy.connections;
  const empty = useMessages('sales-documents').salesDocumentsPanel.empty;
  const plural = usePlural();
  const apiClient = useApiClient();
  const canWrite = useWriteAccess('connections:write', useDemoMode()).canWrite;
  const { toast, say } = useSalesDocumentsToast();
  const connections = useSalesDocumentConnections();
  const marketsQ = useSalesDocumentMarketsQuery();
  const { updateField } = useUpdateSalesDocumentMutation();
  const [pending, setPending] = useState<string | null>(null);
  // Optimistic mode while the write is in flight, so the control does not snap back.
  const [optimistic, setOptimistic] = useState<Record<string, SalesDocumentIssueMode>>({});

  const markets = marketsQ.data?.markets ?? [];
  const ruleCountries = markets.filter((m) => m.ruleCount > 0).map((m) => m.country);
  const rulesQs = useQueries({
    queries: ruleCountries.map((country) => ({
      queryKey: salesDocumentRulesQueryKeys.rules(country),
      queryFn: () => apiClient.salesDocumentRules.listRules(country),
    })),
  });
  const rules = rulesQs.flatMap((q) => q.data ?? []);

  const usage = (id: string): string[] => {
    const out: string[] = [];
    const n = rules.filter((r) => r.connectionId === id && r.status === 'active').length;
    if (n) out.push(plural(n, copy.common.rules));
    const defs = markets
      .filter(
        (m) =>
          m.country !== SALES_DOCUMENT_REST_OF_WORLD_COUNTRY &&
          (m.invoiceDefaultConnectionId === id || m.receiptDefaultConnectionId === id)
      )
      .map((m) => m.country);
    if (defs.length) out.push(interpolate(cc.usageDefault, { countries: defs.join(', ') }));
    const world = markets.find((m) => m.country === SALES_DOCUMENT_REST_OF_WORLD_COUNTRY);
    if (
      world &&
      (world.invoiceDefaultConnectionId === id || world.receiptDefaultConnectionId === id)
    )
      out.push(cc.usageRest);
    return out;
  };

  const setMode = async (p: SalesDocumentProvider, mode: SalesDocumentIssueMode): Promise<void> => {
    setPending(p.id);
    setOptimistic((o) => ({ ...o, [p.id]: mode }));
    try {
      // Sequential: each write merges into a freshly read config.
      for (const kind of p.kinds) {
        if (p.modeFor(kind) === mode) continue;
        await updateField({
          connectionId: p.id,
          patch: { triggerModel: { kind, value: TRIGGER_MODEL_FOR_MODE[mode] } },
        });
      }
      say(
        interpolate(cc.howSaved, {
          name: p.connection.name,
          how: copy.common.issueModeShort[mode].toLowerCase(),
        })
      );
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    } finally {
      setOptimistic(({ [p.id]: _drop, ...rest }) => rest);
      setPending(null);
    }
  };

  const raw = new Map((connections.query.data ?? []).map((c) => [c.id, c]));
  const loading = connections.query.isLoading || marketsQ.isLoading;
  const failed = connections.query.isError || marketsQ.isError;
  return (
    <SalesDocumentsFrame
      title={copy.common.pageTitle}
      lead={cc.lead}
      subNav="connections"
      toast={toast}
    >
      {loading ? (
        <LoadingState
          title={copy.market.state.loadingTitle}
          message={copy.market.state.loadingBody}
        />
      ) : failed ? (
        <ErrorState title={copy.market.state.errorTitle} message={copy.market.state.errorBody} />
      ) : connections.providers.length === 0 ? (
        <EmptyState title={empty.title} message={empty.message} />
      ) : (
        <>
          <section className="sd-card sd-card--flush">
            <ul className="sd-pconns" aria-label={cc.listAria}>
              {connections.providers.map((p) => {
                const used = usage(p.id);
                const how = optimistic[p.id] ?? (p.kinds.length ? p.modeFor(p.kinds[0]) : 'manual');
                const reauth = raw.get(p.id)?.status === 'needs_reauth';
                return (
                  <li
                    key={p.id}
                    className={['sd-pconn', reauth ? 'is-reauth' : ''].filter(Boolean).join(' ')}
                  >
                    <div className="sd-pconn__who">
                      <ConnectionName connection={p.connection} />
                    </div>
                    <div className="sd-pconn__docs">
                      {p.kinds.map((k) => (
                        <DocumentKindChip key={k} kind={k} size="sm" />
                      ))}
                    </div>
                    <div className="sd-pconn__used">
                      {used.length ? (
                        <span>{used.join(', ')}</span>
                      ) : (
                        <span className="sd-quiet">{cc.unused}</span>
                      )}
                    </div>
                    <div className="sd-pconn__how">
                      {reauth ? (
                        <p className="sd-pconn__stop">
                          <SalesDocumentTag tone="err">
                            {copy.common.connectionState.needsReauth}
                          </SalesDocumentTag>
                          <span>{cc.reauthText}</span>
                          <Link
                            className="button button--secondary sd-btn-sm"
                            to={`/connections/${encodeURIComponent(p.id)}`}
                          >
                            {cc.renew}
                          </Link>
                        </p>
                      ) : canWrite ? (
                        <Seg
                          label={interpolate(cc.howLabel, { name: p.connection.name })}
                          value={how}
                          onChange={(v) => {
                            if (pending !== p.id && v !== how) void setMode(p, v);
                          }}
                          options={MODES.map((m) => [m, copy.common.issueModeShort[m]] as const)}
                        />
                      ) : (
                        <span className="sd-pconn__ro">
                          <LockGlyph size={13} />
                          {copy.common.issueModeShort[how]}
                        </span>
                      )}
                      {!reauth ? (
                        <small className="sd-pconn__hint">
                          {how === 'batch' ? <BatchHint connectionId={p.id} /> : cc.hint[how]}
                        </small>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <p className="sd-foot-note">
            {renderRich(cc.footNote, {
              link: (text) => (
                <Link className="sd-link" to="/connections">
                  {text}
                </Link>
              ),
            })}
          </p>
        </>
      )}
    </SalesDocumentsFrame>
  );
}
