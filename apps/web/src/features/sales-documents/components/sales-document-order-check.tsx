/**
 * SalesDocumentOrderCheck (#4437 S7)
 *
 * "Check orders": what real orders get under today's rules, and why. Nothing is issued from here.
 * One proportional row per outcome of the waiting orders (the two held states always listed, last),
 * each a filter of the list, tabs for waiting / issued /
 * all, the facts filters with removable chips, two-line rows, and a sticky pane with the routing
 * trace of the chosen order (on a phone the trace opens under the row instead). Every filter and
 * the chosen order live in the URL. A matrix line opens it with an example order (`example`), traced
 * by the server under the saved rules in its own card above the list.
 *
 * The outcome filter narrows the loaded waiting orders on the client: the API filters by facts,
 * not by verdict, so "Show next" keeps fetching until the server has no more pages.
 *
 * @module features/sales-documents/components
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PaymentMethodValues, type PaymentMethod } from '../../orders';
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value';
import { interpolate, useFormat, useMessages, usePlural, type Messages, type ResolvedCopy } from '../../../shared/i18n';
import { Button, ErrorState, LoadingState, PageLayout, Select } from '@openlinker/ui';
import { GuideButton, PageGuide } from '../../../shared/ui/guide-drawer';
import type {
  SalesDocumentDecision,
  SalesDocumentFactFilter,
  SalesDocumentOrderCheckItem,
  SalesDocumentOrderCheckTab,
} from '../api/sales-document-channel.types';
import type { ConcreteDocumentKind } from '../api/sales-documents.types';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentOrderCheckPagesQuery } from '../hooks/use-sales-document-order-check-query';
import { useSalesDocumentRuleDryRunQuery } from '../hooks/use-sales-document-rule-dry-run-query';
import {
  EMPTY_ORDER_CHECK_FILTERS,
  OUTCOME_HELD,
  activeOrderCheckChips,
  clearOrderCheckChip,
  outcomeKey,
  outcomeMatches,
  parseOrderCheckSearch,
  toOrderCheckParams,
  toOrderCheckSearch,
  type OrderCheckChip,
  type OrderCheckFilters,
} from '../lib/order-check-search';
import { decodePickedExample, sampleFacts, savedRulesDryRun, type PickedExample } from '../lib/rule-sample';
import { heldStateOf } from '../lib/routing-trace-text';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { useSalesDocumentConnections, type SalesDocumentConnections } from '../lib/use-sales-document-connections';
import { useSalesDocumentsGuide } from '../lib/use-sales-documents-guide';
import { Reveal } from './reveal';
import { RoutingTrace, useTraceTextDeps } from './routing-trace';
import { CountryPicker } from './country-picker';
import { CheckGlyph, CloseGlyph, PauseGlyph, SearchGlyph, SlidersGlyph } from './sales-document-glyphs';
import { SCOPE_NO_CHANNEL, ScopeSwitch } from './scope-switch';

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
const PAGE = 30;
const CURRENCIES = ['PLN', 'EUR'];
/** The query param the order page reads to offer the way back here. */
export const ORDER_CHECK_FROM = 'sales-documents-check';

type Copy = ResolvedCopy<Messages['sales-documents']>['perChannel'];

function kindLabel(kind: ConcreteDocumentKind, copy: Copy): string {
  return kind === 'invoice' ? copy.common.kind.invoice : copy.common.kind.receipt;
}

/** One line under the order number: what it got or will get, coloured only when it needs someone. */
function OutcomeText({
  item,
  connections,
  copy,
}: {
  item: SalesDocumentOrderCheckItem;
  connections: SalesDocumentConnections;
  copy: Copy;
}): ReactElement {
  const d = item.trace.decision;
  if (item.issued) {
    return (
      <span className="sd-t2-out is-done">
        <CheckGlyph size={13} />
        {item.issued.number ?? kindLabel(item.issued.kind, copy)}
      </span>
    );
  }
  const held = heldStateOf(d);
  if (held || d.kind === 'unresolved') {
    return (
      <span className="sd-t2-out is-held">
        {held === 'two-rules' ? copy.common.heldTwoRules : copy.common.heldNoSetting}
      </span>
    );
  }
  const provider = connections.providerOf(d.connectionId);
  const kind = kindLabel(d.documentKind, copy);
  const mode = provider.modeFor(d.documentKind);
  if (mode === 'manual') return <span className="sd-t2-out">{interpolate(copy.check.outcome.manual, { kind })}</span>;
  if (mode === 'batch') {
    const time = provider.batchTimeFor(d.documentKind);
    return (
      <span className="sd-t2-out">
        {time ? interpolate(copy.check.outcome.batch, { kind, time }) : interpolate(copy.check.outcome.batchNoTime, { kind })}
      </span>
    );
  }
  return (
    <span className="sd-t2-out">
      {interpolate(copy.check.outcome.route, { kind, connection: provider.connection.name })}
    </span>
  );
}

function OrderDetail({
  item,
  connections,
  onOpen,
}: {
  item: SalesDocumentOrderCheckItem;
  connections: SalesDocumentConnections;
  onOpen: () => void;
}): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const format = useFormat();
  const source = item.facts.sourceConnectionId
    ? connections.channelOf(item.facts.sourceConnectionId).connection.name
    : copy.common.unknownSource;
  return (
    <div className="sd-t2-detail">
      <header className="sd-t2-detail__head">
        <h2>{item.orderNumber ?? item.orderId}</h2>
        <p>
          {item.buyer}
          {item.buyer && <br />}
          {interpolate(copy.check.detailMeta, { source, when: format.dateTime(item.facts.placedAt) })}
        </p>
      </header>
      <RoutingTrace
        facts={item.facts}
        trace={item.trace}
        issued={item.issued}
        showDecisionOrder={false}
        onOpen={onOpen}
      />
    </div>
  );
}

/** "Example from the table": a matrix line's example order, traced under the saved rules. */
function PickedExampleCard({
  example,
  connections,
}: {
  example: PickedExample;
  connections: SalesDocumentConnections;
}): ReactElement {
  const c = useMessages('sales-documents').perChannel.check;
  const [placedAt] = useState(() => new Date().toISOString());
  // Any issuing connection: the trace-only candidate never applies, it only satisfies the endpoint.
  const anyProvider = connections.providers[0];
  const dryRun = useSalesDocumentRuleDryRunQuery(
    savedRulesDryRun(example.sample, example.country, anyProvider?.id ?? '', anyProvider?.kinds[0] ?? 'invoice'),
    !!anyProvider
  );
  const trace = dryRun.query.data?.trace;
  return (
    <section className="sd-card sd-picked">
      <header className="sd-card__head">
        <div>
          <h2>{interpolate(c.picked, { label: example.label })}</h2>
        </div>
      </header>
      {trace ? (
        <RoutingTrace facts={sampleFacts(example.sample, example.country, placedAt)} trace={trace} showDecisionOrder={false} />
      ) : dryRun.query.isError ? (
        <p className="sd-t2-empty">
          {c.pickedError}{' '}
          <button type="button" className="sd-link sd-linkbtn" onClick={() => void dryRun.query.refetch()}>
            {c.retry}
          </button>
        </p>
      ) : (
        <p className="sd-t2-empty">
          <span className="sd-spin" />
        </p>
      )}
    </section>
  );
}

interface OutcomeBucket {
  key: string;
  decision: SalesDocumentDecision;
  count: number;
}

export function SalesDocumentOrderCheck(): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const c = copy.check;
  const plural = usePlural();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const filters = useMemo(() => parseOrderCheckSearch(search), [search]);
  const connections = useSalesDocumentConnections();
  const guide = useSalesDocumentsGuide();
  const money = useTraceTextDeps(connections).rule.money;
  const markets = useSalesDocumentMarketsQuery();
  const [panel, setPanel] = useState(false);
  const [tapped, setTapped] = useState<string | null>(null);
  const [q, setQ] = useState(filters.q);
  const picked = useMemo(() => decodePickedExample(filters.example), [filters.example]);
  const debouncedQ = useDebouncedValue(q, 250);

  const update = (next: Partial<OrderCheckFilters>): void => {
    setSearch(toOrderCheckSearch({ ...filters, ...next }), { replace: true });
  };
  useEffect(() => {
    if (debouncedQ !== filters.q) update({ q: debouncedQ, order: null });
    // Only the settled search text writes the URL; `update` reads the rest of the filters fresh.
  }, [debouncedQ]);

  const params = useMemo(() => toOrderCheckParams(filters), [filters]);
  const query = useSalesDocumentOrderCheckPagesQuery(params);
  const pages = query.data?.pages ?? [];
  const summary = pages[0]?.summary;
  const loaded = pages.flatMap((p) => p.items);

  /* outcomes under today's rules, biggest first; both held states always listed, last */
  const outcomes = useMemo<OutcomeBucket[]>(() => {
    const merged = new Map<string, OutcomeBucket>();
    for (const o of summary?.outcomes ?? []) {
      const key = outcomeKey(o.decision);
      const prev = merged.get(key);
      merged.set(key, { key, decision: prev?.decision ?? o.decision, count: (prev?.count ?? 0) + o.count });
    }
    const held = (state: 'two-rules' | 'no-setting', reason: string): OutcomeBucket => {
      const key = `${OUTCOME_HELD}:${state}`;
      const bucket = merged.get(key) ?? { key, decision: { kind: 'unresolved', reason }, count: 0 };
      merged.delete(key);
      return bucket;
    };
    const two = held('two-rules', 'conflicting-rules-equal-priority');
    const none = held('no-setting', 'no-matching-rule');
    return [...[...merged.values()].sort((a, b) => b.count - a.count), two, none];
  }, [summary]);

  const nWait = summary?.waiting ?? 0;
  const nIssued = summary?.issued ?? 0;
  const outcomeCount = filters.outcome
    ? outcomes.filter((o) => outcomeMatches(filters.outcome ?? '', o.decision)).reduce((n, o) => n + o.count, 0)
    : 0;
  const list = filters.outcome
    ? loaded.filter((i) => !i.issued && outcomeMatches(filters.outcome ?? '', i.trace.decision))
    : loaded;
  const current = list.find((i) => i.orderId === filters.order) ?? list[0];
  const tabCount = (tab: SalesDocumentOrderCheckTab): number => {
    if (filters.outcome) return tab === 'issued' ? 0 : outcomeCount;
    return tab === 'waiting' ? nWait : tab === 'issued' ? nIssued : nWait + nIssued;
  };
  const activeTab: SalesDocumentOrderCheckTab = filters.outcome ? 'waiting' : filters.tab;
  const remaining = tabCount(activeTab) - list.length;
  const chips = activeOrderCheckChips(filters);
  const max = Math.max(1, ...outcomes.map((o) => o.count));
  const configured = useMemo(
    () =>
      new Set(
        (markets.data?.markets ?? [])
          .filter((m) => m.ruleCount > 0 || (m.lastRowMode ?? 'inherit') !== 'inherit')
          .map((m) => m.country)
      ),
    [markets.data]
  );
  const orderCounts = useMemo(
    () => Object.fromEntries((markets.data?.markets ?? []).map((m) => [m.country, m.orderCount ?? 0])),
    [markets.data]
  );
  const countries = useMemo(() => {
    const codes = new Set((markets.data?.markets ?? []).map((m) => m.country).filter((code) => code !== '*'));
    if (filters.country) codes.add(filters.country);
    return [...codes];
  }, [markets.data, filters.country]);

  const clearAll = (): void => {
    setQ('');
    update({ ...EMPTY_ORDER_CHECK_FILTERS, country: filters.country, example: filters.example });
  };
  const choose = (id: string): void => {
    update({ order: id });
    setTapped((t) => (t === id ? null : id));
  };
  const open = (id: string): void => {
    void navigate(`/orders/${encodeURIComponent(id)}?from=${ORDER_CHECK_FROM}`, { state: { checkSearch: search.toString() } });
  };
  const factLabel = (v: SalesDocumentFactFilter, given?: boolean): string =>
    v === 'yes'
      ? given
        ? c.filter.given
        : c.filter.yes
      : v === 'no'
        ? given
          ? c.filter.notGiven
          : c.filter.no
        : given
          ? c.filter.unknown
          : c.filter.unknownNeuter;
  const paymentLabel = (p: PaymentMethod): string => (p === 'unknown' ? c.filter.unknownFeminine : copy.common.payment[p]);
  const chipLabel = (chip: OrderCheckChip): string => {
    switch (chip) {
      case 'tax':
        return interpolate(c.chip.taxId, { value: factLabel(filters.tax ?? 'unknown', true).toLowerCase() });
      case 'wants':
        return interpolate(c.chip.wantsInvoice, { value: factLabel(filters.wants ?? 'unknown').toLowerCase() });
      case 'amount':
        return filters.amountFrom && filters.amountBelow
          ? interpolate(c.chip.amountBetween, { from: filters.amountFrom, below: filters.amountBelow })
          : filters.amountFrom
            ? interpolate(c.chip.amountFrom, { from: filters.amountFrom })
            : interpolate(c.chip.amountBelow, { below: filters.amountBelow });
      case 'currency':
        return interpolate(c.chip.currency, { currency: filters.currency ?? '' });
      case 'payment':
        return interpolate(c.chip.payment, { value: paymentLabel(filters.payment ?? 'unknown').toLowerCase() });
    }
  };
  const tabs: [SalesDocumentOrderCheckTab, string][] = [
    ['waiting', c.tab.waiting],
    ['issued', c.tab.issued],
    ['all', c.tab.all],
  ];

  return (
    <PageGuide title={guide.title} lede={guide.lede} sections={guide.sections} defaultOpen={guide.defaultOpen}>
      <PageLayout
        backTo={{ to: salesDocumentsPaths.market(filters.country ?? undefined), label: copy.common.pageTitle }}
        eyebrow={copy.common.settings}
        title={c.title}
        description={c.lead}
        actions={<GuideButton label={copy.common.help} />}
      >
        <div className="sd-root">
          <div className="sd-view">
            <div className="sd-page sd-t2">
              <div className="sd-t2-tools">
                <label className="sd-search sd-t2-q">
                  <SearchGlyph size={16} />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={c.search} aria-label={c.searchAria} />
                </label>
                <ScopeSwitch
                  channels={connections.channels}
                  none
                  scope={filters.sourceUnknown ? SCOPE_NO_CHANNEL : filters.connectionId}
                  onScope={(id) =>
                    update(
                      id === SCOPE_NO_CHANNEL
                        ? { connectionId: null, sourceUnknown: true, order: null }
                        : { connectionId: id, sourceUnknown: false, order: null }
                    )
                  }
                />
                <CountryPicker
                  value={filters.country ?? undefined}
                  onPick={(code) => update({ country: code || null, order: null })}
                  configured={configured}
                  orderCounts={orderCounts}
                  allowAny
                  codes={countries}
                />
                <Button
                  tone="secondary"
                  className={cx('sd-filterbtn', chips.length > 0 && 'is-on')}
                  aria-expanded={panel}
                  aria-controls="sd-t2-filters"
                  onClick={() => setPanel((v) => !v)}
                >
                  <SlidersGlyph size={16} />
                  {c.filters}
                  {chips.length ? <em>{chips.length}</em> : null}
                </Button>
              </div>
              <Reveal open={panel}>
                <div id="sd-t2-filters" className="sd-filters sd-t2-filters">
                  <label className="sd-sf">
                    <span>{c.filter.taxId}</span>
                    <Select value={filters.tax ?? 'any'} onChange={(e) => update({ tax: e.target.value === 'any' ? null : (e.target.value as SalesDocumentFactFilter), order: null })}>
                      <option value="any">{c.filter.any}</option>
                      <option value="yes">{c.filter.given}</option>
                      <option value="no">{c.filter.notGiven}</option>
                      <option value="unknown">{c.filter.unknown}</option>
                    </Select>
                  </label>
                  <label className="sd-sf">
                    <span>{c.filter.wantsInvoice}</span>
                    <Select value={filters.wants ?? 'any'} onChange={(e) => update({ wants: e.target.value === 'any' ? null : (e.target.value as SalesDocumentFactFilter), order: null })}>
                      <option value="any">{c.filter.any}</option>
                      <option value="yes">{c.filter.yes}</option>
                      <option value="no">{c.filter.no}</option>
                      <option value="unknown">{c.filter.unknownNeuter}</option>
                    </Select>
                  </label>
                  <div className="sd-sf">
                    <span>{c.filter.amount}</span>
                    <div className="sd-amount">
                      <label>
                        <span>{c.filter.amountFrom}</span>
                        <input inputMode="decimal" value={filters.amountFrom} onChange={(e) => update({ amountFrom: e.target.value.replace(/[^\d.,]/g, ''), order: null })} aria-label={c.filter.amountFromAria} />
                        <em>{copy.common.currencySign.PLN}</em>
                      </label>
                      <label>
                        <span>{c.filter.amountBelow}</span>
                        <input inputMode="decimal" value={filters.amountBelow} onChange={(e) => update({ amountBelow: e.target.value.replace(/[^\d.,]/g, ''), order: null })} aria-label={c.filter.amountBelowAria} />
                        <em>{copy.common.currencySign.PLN}</em>
                      </label>
                    </div>
                  </div>
                  <label className="sd-sf">
                    <span>{c.filter.currency}</span>
                    <Select value={filters.currency ?? 'any'} onChange={(e) => update({ currency: e.target.value === 'any' ? null : e.target.value, order: null })}>
                      <option value="any">{c.filter.anyFeminine}</option>
                      {[...new Set([...CURRENCIES, ...(filters.currency ? [filters.currency] : [])])].map((cur) => (
                        <option key={cur} value={cur}>
                          {cur}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="sd-sf">
                    <span>{c.filter.payment}</span>
                    <Select value={filters.payment ?? 'any'} onChange={(e) => update({ payment: e.target.value === 'any' ? null : (e.target.value as PaymentMethod), order: null })}>
                      <option value="any">{c.filter.anyFeminine}</option>
                      {PaymentMethodValues.map((p) => (
                        <option key={p} value={p}>
                          {paymentLabel(p)}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
              </Reveal>
              {chips.length > 0 && (
                <div className="sd-activechips" aria-label={c.activeFilters}>
                  {chips.map((chip) => {
                    const label = chipLabel(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        className="sd-chip-btn is-on"
                        onClick={() => update({ ...clearOrderCheckChip(filters, chip), order: null })}
                        aria-label={interpolate(c.chip.remove, { label })}
                      >
                        {label}
                        <CloseGlyph size={13} />
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="sd-link sd-linkbtn"
                    onClick={() =>
                      update({
                        ...EMPTY_ORDER_CHECK_FILTERS,
                        q: filters.q,
                        country: filters.country,
                        connectionId: filters.connectionId,
                        sourceUnknown: filters.sourceUnknown,
                        tab: filters.tab,
                        example: filters.example,
                      })
                    }
                  >
                    {c.clearFilters}
                  </button>
                </div>
              )}

              {picked ? <PickedExampleCard example={picked} connections={connections} /> : null}

              {query.isError && !query.data ? (
                <ErrorState
                  title={c.errorTitle}
                  message={c.errorMessage}
                  action={<Button onClick={() => void query.refetch()}>{c.retry}</Button>}
                />
              ) : query.isPending ? (
                <LoadingState title={c.loading} message={c.loadingMessage} liveRegion="off" />
              ) : (
                <section className="sd-card sd-t2-board">
                  <div className="sd-t2-mix">
                    <p className="sd-t2-mix__t">
                      <b>{plural(nWait, c.mixWaiting)}</b> {c.mixLead}
                    </p>
                    <ul className="sd-dist sd-dist--btn" role="group" aria-label={c.legendAria}>
                      {outcomes.map((o) => {
                        const held = heldStateOf(o.decision);
                        return (
                          <li key={o.key}>
                            <button
                              type="button"
                              aria-pressed={filters.outcome === o.key}
                              disabled={!o.count && filters.outcome !== o.key}
                              className={cx(held && 'is-held', !o.count && 'is-zero')}
                              onClick={() =>
                                update(
                                  filters.outcome === o.key
                                    ? { outcome: null, order: null }
                                    : { outcome: o.key, tab: 'waiting', order: null }
                                )
                              }
                            >
                              <span className="sd-dist__l">
                                {o.decision.kind === 'unresolved' ? (
                                  <>
                                    <PauseGlyph size={14} />
                                    {interpolate(copy.trace.heldTitle, {
                                      state: (held === 'two-rules'
                                        ? copy.common.heldTwoRules
                                        : copy.common.heldNoSetting
                                      ).toLowerCase(),
                                    })}
                                  </>
                                ) : (
                                  <>
                                    {kindLabel(o.decision.documentKind, copy)}
                                    <small>{connections.providerOf(o.decision.connectionId).connection.name}</small>
                                  </>
                                )}
                              </span>
                              <span className="sd-dist__bar">
                                <i style={{ '--w': o.count / max } as CSSProperties} />
                              </span>
                              <b>{o.count}</b>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <div className="sd-t2-split">
                    <div className="sd-t2-listcol">
                      <div className="sd-t2-tabs" role="tablist" aria-label={c.tabsAria}>
                        {tabs.map(([tab, label]) => (
                          <button
                            key={tab}
                            type="button"
                            role="tab"
                            aria-selected={activeTab === tab}
                            onClick={() => update(tab === 'issued' ? { tab, outcome: null, order: null } : { tab, order: null })}
                          >
                            {label}
                            <em>{tabCount(tab)}</em>
                          </button>
                        ))}
                      </div>
                      {!list.length && (
                        <p className="sd-t2-empty">
                          {c.empty}
                          <button type="button" className="sd-link sd-linkbtn" onClick={clearAll}>
                            {c.clearFilters}
                          </button>
                        </p>
                      )}
                      <ul className="sd-t2-list">
                        {list.map((item) => {
                          const on = current?.orderId === item.orderId;
                          return (
                            <li key={item.orderId} className={cx(on && 'is-on')}>
                              <button
                                type="button"
                                className="sd-t2-row"
                                aria-current={on ? 'true' : undefined}
                                aria-expanded={tapped === item.orderId}
                                onClick={() => choose(item.orderId)}
                              >
                                <span className="sd-t2-row__id">
                                  <b>{item.orderNumber ?? item.orderId}</b>
                                  {!filters.country && item.facts.country && <small>{item.facts.country.toUpperCase()}</small>}
                                </span>
                                <span className="sd-t2-row__amt">{money(item.facts.totalGross, item.facts.currency)}</span>
                                <span className="sd-t2-row__who">{item.buyer}</span>
                                <OutcomeText item={item} connections={connections} copy={copy} />
                              </button>
                              <Reveal open={tapped === item.orderId}>
                                <div className="sd-t2-inline">
                                  {tapped === item.orderId && (
                                    <OrderDetail item={item} connections={connections} onOpen={() => open(item.orderId)} />
                                  )}
                                </div>
                              </Reveal>
                            </li>
                          );
                        })}
                      </ul>
                      {query.hasNextPage && (
                        <p className="sd-more">
                          <Button
                            tone="secondary"
                            className="sd-btn-sm"
                            disabled={query.isFetchingNextPage}
                            onClick={() => void query.fetchNextPage()}
                          >
                            {interpolate(c.showNext, { count: remaining > 0 ? Math.min(PAGE, remaining) : PAGE })}
                          </Button>
                        </p>
                      )}
                    </div>
                    <aside className="sd-t2-pane" aria-live="polite">
                      {current ? (
                        <div key={current.orderId} className="sd-t2-pane__in">
                          <OrderDetail item={current} connections={connections} onOpen={() => open(current.orderId)} />
                        </div>
                      ) : (
                        <p className="sd-t2-empty">{c.selectOrder}</p>
                      )}
                    </aside>
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      </PageLayout>
    </PageGuide>
  );
}
