/**
 * SalesDocumentsCountriesScreen (#4437, round 11)
 *
 * The "Kraje" place of "Dokumenty sprzedaży": every delivery country with settings of its own, its
 * rules in force and its last row ("pozostałe zamówienia"), the countries orders came from with no
 * settings, and "Pozostałe kraje" - which is set only here. Every row opens that country's rules.
 *
 * Read from the one markets snapshot (which carries each country's last-row mode, #4507), so the
 * table, the counts and the picker's "set" marks cannot disagree. A country whose last row is a
 * document shows the connection the snapshot names.
 *
 * @module features/sales-documents/components
 */
import { useCallback, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { formatCountryName } from '../../../shared/format/format-country';
import { interpolate, useActiveLocale, useMessages, usePlural } from '../../../shared/i18n';
import { LoadingState } from '../../../shared/ui/feedback-state';
import { HelpHint } from '../../../shared/ui/help-hint';
import { useDemoMode } from '../../system';
import type { SalesDocumentMarketRow } from '../api/sales-document-markets.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useSalesDocumentCountryDefaultsQuery } from '../hooks/use-sales-document-country-defaults-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentRulesForCountriesQuery } from '../hooks/use-sales-document-rules-for-countries-query';
import { heldCount, useSalesDocumentRuleSetPreviewsQuery } from '../hooks/use-sales-document-rule-set-preview-query';
import { useUpsertSalesDocumentCountryDefaultMutation } from '../hooks/use-upsert-sales-document-country-default-mutation';
import { lastRowOfMarket, worldDocumentOf } from '../lib/last-row';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { useSalesDocumentConnections } from '../lib/use-sales-document-connections';
import { CodeTile } from './code-tile';
import { CountryPicker } from './country-picker';
import {
  SalesDocumentLastRow,
  SalesDocumentLastRowValueView,
  type SalesDocumentLastRowValue,
} from './sales-document-last-row';
import { ChevronGlyph } from './sales-document-glyphs';
import { SalesDocumentsFrame, useSalesDocumentsToast } from './sales-documents-frame';
import { SalesDocumentsLoadError } from './sales-documents-load-error';

const WORLD = SALES_DOCUMENT_REST_OF_WORLD_COUNTRY;

export function isConfiguredMarket(m: SalesDocumentMarketRow): boolean {
  return (
    m.country !== WORLD &&
    (m.ruleCount > 0 || lastRowOfMarket(m).mode !== 'inherit' || !!m.acknowledgedNoDocumentAt)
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
  const [holdShown, setHoldShown] = useState(false);
  const onHoldShown = useCallback(() => setHoldShown(true), []);

  const markets = (marketsQ.data?.markets ?? []).filter((m) => m.country !== WORLD);
  // `ruleCount` counts drafts too; the row says how many rules are in force.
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
    (b.orderCount ?? 0) - (a.orderCount ?? 0) || name(a.country).localeCompare(name(b.country), locale);
  const configured = markets.filter(isConfiguredMarket).sort(byOrders);
  const unset = markets.filter((m) => !isConfiguredMarket(m) && (m.orderCount ?? 0) > 0).sort(byOrders);
  const unsetOrders = unset.reduce((n, m) => n + (m.orderCount ?? 0), 0);
  const world = worldDocumentOf(worldQ.data ?? []);
  const worldValue: SalesDocumentLastRowValue = world ? { mode: 'document', ...world } : { mode: 'hold' };
  // A hold here stops what reaches the rest of the world: per country, what its own last row would hold.
  const reaching = markets.filter((m) => lastRowOfMarket(m).mode === 'inherit' && (m.waitingCount ?? 0) > 0);
  const reachPreviews = useSalesDocumentRuleSetPreviewsQuery(
    reaching.map((m) => ({ country: m.country, rules: [], lastRow: { mode: 'hold' as const } })),
    canWrite && holdShown
  );
  const worldReach = reachPreviews?.reduce((n, p) => n + (heldCount(p, 'country-set-to-hold') ?? 0), 0);
  const configuredSet = new Set(configured.map((m) => m.country));
  const orderCounts = Object.fromEntries(
    markets.filter((m) => m.orderCount !== null).map((m) => [m.country, m.orderCount as number])
  );
  const open = (code: string): void => void navigate(salesDocumentsPaths.market(code));

  const saveWorld = async (value: SalesDocumentLastRowValue): Promise<void> => {
    try {
      await upsertDefault.mutateAsync(
        value.mode === 'document'
          ? { country: WORLD, mode: 'document', documentKind: value.kind, connectionId: value.connectionId }
          : { country: WORLD, mode: 'hold' }
      );
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
      throw error;
    }
  };

  const row = (m: SalesDocumentMarketRow, withValue: boolean): ReactElement => {
    const n = m.orderCount ?? 0;
    const active = activeRules(m);
    return (
      <li key={m.country}>
        <button
          type="button"
          className={['sd-krow', withValue ? '' : 'sd-krow--plain'].filter(Boolean).join(' ')}
          onClick={() => open(m.country)}
          aria-label={interpolate(c.openAria, { name: name(m.country) })}
        >
          <CodeTile code={m.country} />
          <span className="sd-krow__name">
            <b>{name(m.country)}</b>
            <small>{n ? plural(n, c.orders30d) : c.noOrders30d}</small>
          </span>
          {withValue ? (
            <span className="sd-krow__rules">
              {active === null ? '' : active ? plural(active, copy.common.rules) : c.noRules}
            </span>
          ) : null}
          {withValue ? (
            <SalesDocumentLastRowValueView value={lastRowOfMarket(m)} world={world} connections={connections} />
          ) : null}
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
          <CountryPicker mode="add" configured={configuredSet} orderCounts={orderCounts} onPick={open} />
        ) : null
      }
      subNav="countries"
      toast={toast}
      className="sd-kraje"
    >
      {loading ? (
        <LoadingState title={copy.market.state.loadingTitle} message={copy.market.state.loadingBody} />
      ) : failed ? (
        <SalesDocumentsLoadError />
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
                <ul className="sd-ctable__rows">{configured.map((m) => row(m, true))}</ul>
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
              <ul className="sd-ctable__rows">{unset.map((m) => row(m, false))}</ul>
            </section>
          ) : null}
          <section className="sd-card sd-kraje__world">
            <SalesDocumentLastRow
              title={copy.restOfWorld}
              sub={c.worldSub}
              lead={<CodeTile world />}
              value={worldValue}
              world={null}
              onSave={saveWorld}
              say={say}
              canWrite={canWrite}
              connections={connections}
              allowInherit={false}
              reach={worldReach}
              onHoldShown={onHoldShown}
              holdWho={c.worldHoldWho}
            />
          </section>
        </>
      )}
    </SalesDocumentsFrame>
  );
}
