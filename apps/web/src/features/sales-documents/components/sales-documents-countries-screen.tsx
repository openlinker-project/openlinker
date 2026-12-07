/**
 * SalesDocumentsCountriesScreen (#4437)
 *
 * The "Kraje" place of "Dokumenty sprzedaży": every delivery country with settings of its own (its
 * rule count and what happens when no rule matches), the countries orders came from with no
 * settings, and the rest-of-the-world default those fall through to. Every row opens that
 * country's market page.
 *
 * Read from the one markets snapshot, so the table, the counts and the picker's "set" marks cannot
 * disagree; the rest-of-the-world default is read and written through the country-defaults API.
 *
 * @module features/sales-documents/components
 */
import { Fragment, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { formatCountryName } from '../../../shared/format/format-country';
import { interpolate, useActiveLocale, useMessages, usePlural } from '../../../shared/i18n';
import { ErrorState, LoadingState } from '../../../shared/ui/feedback-state';
import { HelpHint } from '../../../shared/ui/help-hint';
import { useDemoMode } from '../../system';
import type { SalesDocumentMarketRow } from '../api/sales-document-markets.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useDeleteSalesDocumentCountryDefaultMutation } from '../hooks/use-delete-sales-document-country-default-mutation';
import { useSalesDocumentCountryDefaultsQuery } from '../hooks/use-sales-document-country-defaults-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentRulesForCountriesQuery } from '../hooks/use-sales-document-rules-for-countries-query';
import { useUpsertSalesDocumentCountryDefaultMutation } from '../hooks/use-upsert-sales-document-country-default-mutation';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import {
  useSalesDocumentConnections,
  type SalesDocumentConnections,
} from '../lib/use-sales-document-connections';
import { CodeTile } from './code-tile';
import { ConnectionName } from './connection-name';
import { CountryPicker } from './country-picker';
import { DocumentKindChip } from './document-kind-chip';
import {
  SalesDocumentDefaultRow,
  type SalesDocumentDefaultValue,
} from './sales-document-default-row';
import { ChevronGlyph, PauseGlyph } from './sales-document-glyphs';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';

const WORLD = SALES_DOCUMENT_REST_OF_WORLD_COUNTRY;

function defaultsOf(m: SalesDocumentMarketRow | undefined): SalesDocumentDefaultValue[] {
  const out: SalesDocumentDefaultValue[] = [];
  if (m?.receiptDefaultConnectionId)
    out.push({ kind: 'fiscal-receipt', connectionId: m.receiptDefaultConnectionId });
  if (m?.invoiceDefaultConnectionId)
    out.push({ kind: 'invoice', connectionId: m.invoiceDefaultConnectionId });
  return out;
}

export function isConfiguredMarket(m: SalesDocumentMarketRow): boolean {
  return (
    m.country !== WORLD &&
    (m.ruleCount > 0 ||
      !!m.invoiceDefaultConnectionId ||
      !!m.receiptDefaultConnectionId ||
      !!m.acknowledgedNoDocumentAt)
  );
}

function Defaults({
  values,
  connections,
}: {
  values: readonly SalesDocumentDefaultValue[];
  connections: SalesDocumentConnections;
}): ReactElement {
  return (
    <>
      {values.map((d) => (
        <Fragment key={d.kind}>
          <DocumentKindChip kind={d.kind} size="sm" />
          <ConnectionName connection={connections.providerOf(d.connectionId).connection} small />
        </Fragment>
      ))}
    </>
  );
}

export function SalesDocumentsCountriesScreen(): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const c = copy.countries;
  const plural = usePlural();
  const locale = useActiveLocale();
  const navigate = useNavigate();
  const canWrite = useWriteAccess('connections:write', useDemoMode()).canWrite;
  const { toast, say } = useSalesDocumentsToast();
  const connections = useSalesDocumentConnections();
  const marketsQ = useSalesDocumentMarketsQuery();
  const worldQ = useSalesDocumentCountryDefaultsQuery(WORLD);
  const upsertDefault = useUpsertSalesDocumentCountryDefaultMutation();
  const deleteDefault = useDeleteSalesDocumentCountryDefaultMutation();

  const markets = (marketsQ.data?.markets ?? []).filter((m) => m.country !== WORLD);
  // `ruleCount` counts drafts and retired rules too; the row says how many rules are in force.
  const rulesByCountry = useSalesDocumentRulesForCountriesQuery(
    markets.filter((m) => m.ruleCount > 0).map((m) => m.country)
  );
  const activeRules = (m: SalesDocumentMarketRow): number | null => {
    if (m.ruleCount === 0) return 0;
    const rules = rulesByCountry.get(m.country);
    return rules ? rules.filter((r) => r.status === 'active').length : null;
  };
  const name = (code: string): string => formatCountryName(code, locale);
  const byOrders = (a: SalesDocumentMarketRow, b: SalesDocumentMarketRow): number =>
    (b.orderCount ?? 0) - (a.orderCount ?? 0) ||
    name(a.country).localeCompare(name(b.country), locale);
  const configured = markets.filter(isConfiguredMarket).sort(byOrders);
  const unset = markets
    .filter((m) => !isConfiguredMarket(m) && (m.orderCount ?? 0) > 0)
    .sort(byOrders);
  const unsetOrders = unset.reduce((n, m) => n + (m.orderCount ?? 0), 0);
  const world = (worldQ.data ?? []).map((d) => ({
    kind: d.documentKind,
    connectionId: d.connectionId,
  }));
  const configuredSet = new Set(configured.map((m) => m.country));
  const orderCounts = Object.fromEntries(
    markets.filter((m) => m.orderCount !== null).map((m) => [m.country, m.orderCount as number])
  );
  const open = (code: string): void => void navigate(salesDocumentsPaths.market(code));

  const saveWorld = async (value: SalesDocumentDefaultValue | null): Promise<void> => {
    try {
      // One default per country on these screens: two with no rule to choose between them hold every order.
      for (const d of worldQ.data ?? [])
        if (!value || d.documentKind !== value.kind) await deleteDefault.mutateAsync(d.id);
      if (value)
        await upsertDefault.mutateAsync({
          country: WORLD,
          documentKind: value.kind,
          connectionId: value.connectionId,
        });
      say(interpolate(copy.market.defaultRow.saved, { title: copy.restOfWorld }));
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
      throw error;
    }
  };

  const held = (
    <span className="sd-dec sd-dec--held">
      <PauseGlyph size={15} />
      {copy.common.held}
    </span>
  );
  const ruleLabel = (n: number | null): string =>
    n === null ? '' : n ? plural(n, copy.common.rules) : c.noRules;
  const row = (m: SalesDocumentMarketRow): ReactElement => {
    const set = isConfiguredMarket(m);
    const n = m.orderCount ?? 0;
    const defs = defaultsOf(m);
    return (
      <li key={m.country}>
        <button
          type="button"
          className="sd-krow"
          onClick={() => open(m.country)}
          aria-label={interpolate(c.openAria, { name: name(m.country) })}
        >
          <CodeTile code={m.country} />
          <span className="sd-krow__name">
            <b>{name(m.country)}</b>
            <small>{n ? plural(n, c.orders30d) : c.noOrders30d}</small>
          </span>
          <span className="sd-krow__rules">
            {set ? ruleLabel(activeRules(m)) : ''}
          </span>
          {set ? (
            defs.length ? (
              <span className="sd-krow__dec">
                <Defaults values={defs} connections={connections} />
              </span>
            ) : (
              held
            )
          ) : (
            <span className="sd-krow__dec sd-krow__dec--world">
              {world.length ? (
                <>
                  <Defaults values={world} connections={connections} />
                  <small>{c.likeRest}</small>
                </>
              ) : (
                held
              )}
            </span>
          )}
          <ChevronGlyph size={14} />
        </button>
      </li>
    );
  };

  const loading = marketsQ.isLoading || worldQ.isLoading || connections.query.isLoading;
  const failed = marketsQ.isError || worldQ.isError || connections.query.isError;
  return (
    <SalesDocumentsFrame
      title={copy.common.pageTitle}
      lead={c.lead}
      withHelp
      controls={
        canWrite ? (
          <CountryPicker
            mode="add"
            configured={configuredSet}
            orderCounts={orderCounts}
            onPick={open}
          />
        ) : null
      }
      subNav="countries"
      toast={toast}
      className="sd-kraje"
    >
      {loading ? (
        <LoadingState
          title={copy.market.state.loadingTitle}
          message={copy.market.state.loadingBody}
        />
      ) : failed ? (
        <ErrorState title={copy.market.state.errorTitle} message={copy.market.state.errorBody} />
      ) : (
        <>
          {configured.length > 0 ? (
            <section className="sd-card">
              <div className="sd-ctable" role="table" aria-label={c.tableAria}>
                <div className="sd-ctable__head" role="row">
                  <span role="columnheader">{c.colCountry}</span>
                  <span role="columnheader">{c.colRules}</span>
                  <span role="columnheader">
                    {c.colFallback}
                    <HelpHint guide="g-default" label={c.fallbackHelpLabel} />
                  </span>
                </div>
                <ul className="sd-ctable__rows">{configured.map(row)}</ul>
              </div>
            </section>
          ) : null}
          {unset.length > 0 ? (
            <section className="sd-card">
              <header className="sd-card__head">
                <div>
                  <h2>{c.unsetTitle}</h2>
                  <p>{plural(unsetOrders, c.unsetSub)}</p>
                </div>
              </header>
              <ul className="sd-ctable__rows">{unset.map(row)}</ul>
            </section>
          ) : null}
          <section className="sd-card sd-kraje__world">
            <header className="sd-card__head">
              <div>
                <h2 className="sd-h2-help">
                  {copy.restOfWorld}
                  <HelpHint guide="g-world" label={c.worldHelpLabel} />
                </h2>
                <p>{c.worldSub}</p>
              </div>
            </header>
            <SalesDocumentDefaultRow
              value={world}
              onSave={saveWorld}
              canWrite={canWrite}
              connections={connections}
              title={c.everyOther}
              lead={<CodeTile world />}
              noneHelp={copy.market.fallback.restNone}
            />
          </section>
        </>
      )}
    </SalesDocumentsFrame>
  );
}
