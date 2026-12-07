/**
 * SalesDocumentsConnectionsScreen (#4437)
 *
 * The "Połączenia" place of "Dokumenty sprzedaży": one row per connection that issues documents -
 * what it issues, where the rules and defaults use it, and when it issues (after payment, by the
 * Issue button, or in batches). When it issues is a property of the CONNECTION, so it is set here
 * and never on a rule. A connection that needs reconnecting issues nothing, and says so instead.
 *
 * The issue mode writes the existing per-kind trigger model (`salesDocument.triggerModels[kind]`),
 * every kind the connection issues at once, after a dialog that says what the change does to the
 * waiting orders. Batches are for invoices only: an issuer that also issues receipts (made at the
 * sale) cannot be put on batches, and the option says why - the server refuses a batched receipt. When the kinds were set apart elsewhere the control
 * checks nothing and says what each kind does, so a click never rewrites a mode it did not show.
 *
 * What a connection issues (`salesDocument.documentKind`) is ticked here too: routing decides per
 * rule, but a batch run issues only the kinds a connection declares, so a batched connection that
 * declares none would never issue anything.
 *
 * @module features/sales-documents/components
 */
import { useState, type ReactElement } from 'react';
import { formatCountryName } from '../../../shared/format/format-country';
import { Link } from 'react-router-dom';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, renderRich, useActiveLocale, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { EmptyState, LoadingState } from '../../../shared/ui/feedback-state';
import { useDemoMode } from '../../system';
import type { SalesDocumentIssueMode } from '../api/sales-document-channel.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import type { ConcreteDocumentKind, SalesDocumentKind } from '../api/sales-documents.types';
import { useSalesDocumentBatchOverviewQuery } from '../hooks/use-sales-document-batch-overview-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentRulesForCountriesQuery } from '../hooks/use-sales-document-rules-for-countries-query';
import { useUpdateSalesDocumentMutation } from '../hooks/use-update-sales-document-mutation';
import { lastRowOfMarket } from '../lib/last-row';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import {
  useSalesDocumentConnections,
  type SalesDocumentProvider,
} from '../lib/use-sales-document-connections';
import { ConnectionName } from './connection-name';
import { DocumentKindChip } from './document-kind-chip';
import { SalesDocumentModeDialog } from './sales-document-mode-dialog';
import { SalesDocumentTag } from './sales-document-tag';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';
import { Seg } from './seg';
import { SalesDocumentsLoadError } from './sales-documents-load-error';

const MODES: readonly SalesDocumentIssueMode[] = ['auto', 'manual', 'batch'];

/** Batches are for invoices only: a receipt is made at the sale, and the server refuses a batched one. */
export function batchable(p: Pick<SalesDocumentProvider, 'kinds'>): boolean {
  return !p.kinds.includes('fiscal-receipt');
}

function documentKindOf(kinds: readonly ConcreteDocumentKind[]): SalesDocumentKind | '' {
  if (kinds.length === 2) return 'both';
  return kinds[0] ?? '';
}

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
  const locale = useActiveLocale();
  const canWrite = useWriteAccess('connections:write', useDemoMode()).canWrite;
  const { toast, say } = useSalesDocumentsToast();
  const connections = useSalesDocumentConnections();
  const marketsQ = useSalesDocumentMarketsQuery();
  const { updateField } = useUpdateSalesDocumentMutation();
  const [pending, setPending] = useState<string | null>(null);
  // Optimistic mode while the write is in flight, so the control does not snap back.
  const [optimistic, setOptimistic] = useState<Record<string, SalesDocumentIssueMode>>({});
  const [ask, setAsk] = useState<{ provider: SalesDocumentProvider; to: SalesDocumentIssueMode } | null>(null);

  const markets = marketsQ.data?.markets ?? [];
  const ruleCountries = markets.filter((m) => m.ruleCount > 0).map((m) => m.country);
  const rules = [...useSalesDocumentRulesForCountriesQuery(ruleCountries).values()].flat();

  const usage = (id: string): string[] => {
    const out: string[] = [];
    const n = rules.filter((r) => r.connectionId === id && r.status === 'active').length;
    if (n) out.push(plural(n, cc.usageRules));
    const rows = markets
      .filter((m) => {
        const row = lastRowOfMarket(m);
        return row.mode === 'document' && row.connectionId === id;
      })
      .map((m) =>
        m.country === SALES_DOCUMENT_REST_OF_WORLD_COUNTRY ? cc.usageRest : formatCountryName(m.country, locale)
      );
    if (rows.length) out.push(interpolate(cc.usageLastRows, { countries: rows.join(', ') }));
    return out;
  };

  const setMode = async (p: SalesDocumentProvider, mode: SalesDocumentIssueMode): Promise<void> => {
    setPending(p.id);
    setOptimistic((o) => ({ ...o, [p.id]: mode }));
    try {
      // Sequential: each write merges into a freshly read config. A receipt is never batched.
      for (const kind of p.kinds) {
        if (mode === 'batch' && kind === 'fiscal-receipt') continue;
        if (p.modeFor(kind) === mode) continue;
        await updateField({
          connectionId: p.id,
          patch: { triggerModel: { kind, value: TRIGGER_MODEL_FOR_MODE[mode] } },
        });
      }
      say(
        interpolate(cc.howSaved, {
          name: p.connection.name,
          what: p.kinds.includes('fiscal-receipt') ? cc.whatDocuments : cc.whatInvoices,
          how: copy.common.issueModeShort[mode].toLowerCase(),
        })
      );
      setAsk(null);
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    } finally {
      setOptimistic(({ [p.id]: _drop, ...rest }) => rest);
      setPending(null);
    }
  };

  const setKinds = async (
    p: SalesDocumentProvider,
    kinds: readonly ConcreteDocumentKind[]
  ): Promise<void> => {
    setPending(p.id);
    try {
      await updateField({ connectionId: p.id, patch: { documentKind: documentKindOf(kinds) } });
      say(
        interpolate(cc.kindsSaved, {
          name: p.connection.name,
          kinds: kinds.map((k) => kindName(k).toLowerCase()).join(', '),
        })
      );
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    } finally {
      setPending(null);
    }
  };
  const kindName = (k: ConcreteDocumentKind): string =>
    k === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt;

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
        <SalesDocumentsLoadError />
      ) : connections.providers.length === 0 ? (
        <EmptyState title={empty.title} message={empty.message} />
      ) : (
        <>
          <section className="sd-card sd-card--flush">
            <ul className="sd-pconns" aria-label={cc.listAria}>
              {connections.providers.map((p) => {
                const used = usage(p.id);
                const declared = p.declaredKinds;
                const modeKinds = declared.length ? declared : p.kinds;
                const modes = [...new Set(modeKinds.map((k) => p.modeFor(k)))];
                const how: SalesDocumentIssueMode | null =
                  optimistic[p.id] ?? (modes.length === 1 ? modes[0] : modes.length ? null : 'manual');
                const mixedHint =
                  how === null
                    ? interpolate(cc.hint.mixed, {
                        invoice: copy.common.issueModeShort[p.modeFor('invoice')].toLowerCase(),
                        receipt: copy.common.issueModeShort[p.modeFor('fiscal-receipt')].toLowerCase(),
                      })
                    : '';
                const reauth = raw.get(p.id)?.status === 'needs_reauth';
                return (
                  <li
                    key={p.id}
                    className={['sd-pconn', reauth ? 'is-reauth' : ''].filter(Boolean).join(' ')}
                  >
                    <div className="sd-pconn__who">
                      <ConnectionName connection={p.connection} prov />
                    </div>
                    {canWrite && !reauth ? (
                      <div
                        className="sd-pconn__docs sd-checks"
                        role="group"
                        aria-label={interpolate(cc.kindsLabel, { name: p.connection.name })}
                      >
                        {p.kinds.map((k) => {
                          const on = declared.includes(k);
                          return (
                            <label
                              key={k}
                              className={['sd-check-pill', on ? 'is-on' : ''].filter(Boolean).join(' ')}
                            >
                              <input
                                type="checkbox"
                                checked={on}
                                disabled={pending === p.id || (on && declared.length === 1)}
                                onChange={() =>
                                  void setKinds(
                                    p,
                                    on
                                      ? declared.filter((x) => x !== k)
                                      : p.kinds.filter((x) => x === k || declared.includes(x))
                                  )
                                }
                              />
                              <DocumentKindChip kind={k} size="sm" />
                            </label>
                          );
                        })}
                        {declared.length === 0 ? (
                          <small className="sd-pconn__hint">{cc.kindsNone}</small>
                        ) : null}
                      </div>
                    ) : (
                      <div className="sd-pconn__docs">
                        {(declared.length ? declared : p.kinds).map((k) => (
                          <DocumentKindChip key={k} kind={k} size="sm" />
                        ))}
                      </div>
                    )}
                    <div className="sd-pconn__used">
                      {used.length ? (
                        <span>{used.join(' ')}</span>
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
                      ) : (
                        <>
                          <span className="sd-pconn__lab">{cc.howHeading}</span>
                          <Seg
                            label={interpolate(cc.howLabel, { name: p.connection.name })}
                            value={how}
                            onChange={(v) => {
                              if (pending !== p.id && v !== how) setAsk({ provider: p, to: v });
                            }}
                            selectOnArrow={false}
                            disabled={(m) => !canWrite || (m === 'batch' && !batchable(p))}
                            describedBy={batchable(p) ? undefined : `sd-nobatch-${p.id}`}
                            options={MODES.map((m) => [m, copy.common.issueModeShort[m]] as const)}
                          />
                        </>
                      )}
                      {!reauth ? (
                        <small className="sd-pconn__hint">
                          {how === null ? (
                            mixedHint
                          ) : how === 'batch' ? (
                            <BatchHint connectionId={p.id} />
                          ) : (
                            cc.hint[how]
                          )}
                          {!batchable(p) ? <span id={`sd-nobatch-${p.id}`}> {cc.noBatch}</span> : null}
                        </small>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          {ask ? (
            <SalesDocumentModeDialog
              provider={ask.provider}
              to={ask.to}
              busy={pending === ask.provider.id}
              onClose={() => setAsk(null)}
              onConfirm={() => void setMode(ask.provider, ask.to)}
            />
          ) : null}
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
