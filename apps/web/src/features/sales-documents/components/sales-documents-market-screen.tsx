/**
 * SalesDocumentsMarketScreen (#4437)
 *
 * The market page of "Dokumenty sprzedaży": for one delivery country, who issues the receipt and
 * the invoice - the "Co dostanie zamówienie" table, the rules grouped by channel set, the fallback
 * ladder (the country's default, then the rest of the world) and, on the side, the waiting orders
 * and which connection issues what. With `scope` the same screen is one channel's page.
 *
 * URL state: `country`, the rule filter (`filter`), the rule-group search (`rq`) and the composer
 * (`rule=new|<id>`). Server state through the feature's queries; collisions are the server's
 * `overlapsWith`, never a client evaluator.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button } from '../../../shared/ui/button';
import { LoadingState } from '../../../shared/ui/feedback-state';
import { GuideButton, PageGuide } from '../../../shared/ui/guide-drawer';
import { HelpHint } from '../../../shared/ui/help-hint';
import { TestRunIcon } from '../../../shared/ui/icons';
import { useDemoMode } from '../../system';
import {
  SALES_DOCUMENT_RULE_OVERLAP_CODE,
  type SalesDocumentChannelRule,
} from '../api/sales-document-channel.types';
import {
  SALES_DOCUMENT_REST_OF_WORLD_COUNTRY,
  type SalesDocumentCountryDefault,
} from '../api/sales-document-rules.types';
import { useAdoptSalesDocumentTemplateMutation } from '../hooks/use-adopt-sales-document-template-mutation';
import { useDeleteSalesDocumentCountryDefaultMutation } from '../hooks/use-delete-sales-document-country-default-mutation';
import { useDeleteSalesDocumentRuleMutation } from '../hooks/use-delete-sales-document-rule-mutation';
import { useDisableSalesDocumentRuleMutation } from '../hooks/use-disable-sales-document-rule-mutation';
import { useEnableSalesDocumentRuleMutation } from '../hooks/use-enable-sales-document-rule-mutation';
import { useSalesDocumentCountryDefaultsQuery } from '../hooks/use-sales-document-country-defaults-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentOrderCheckQuery } from '../hooks/use-sales-document-order-check-query';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { useSalesDocumentTemplateQuery } from '../hooks/use-sales-document-template-query';
import { useUpsertSalesDocumentCountryDefaultMutation } from '../hooks/use-upsert-sales-document-country-default-mutation';
import {
  channelCondition,
  ruleCheckSearch,
  ruleGroupKey,
  touchesChannel,
} from '../lib/rule-conditions';
import { rememberMarketCountry } from '../lib/last-market-country';
import { encodePickedExample } from '../lib/rule-sample';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { useCountryPhrase } from '../lib/use-country-phrase';
import { useRuleCopy } from '../lib/use-rule-copy';
import { useSalesDocumentConnections } from '../lib/use-sales-document-connections';
import { useSalesDocumentsGuide } from '../lib/use-sales-documents-guide';
import { CodeTile } from './code-tile';
import { ConnectionLogo } from './connection-name';
import { CountryPicker } from './country-picker';
import {
  SalesDocumentDefaultRow,
  type SalesDocumentDefaultValue,
} from './sales-document-default-row';
import { SalesDocumentFeeds } from './sales-document-feeds';
import {
  BackGlyph,
  CheckGlyph,
  ChevronGlyph,
  LockGlyph,
  PlusGlyph,
  SearchGlyph,
  WarningGlyph,
} from './sales-document-glyphs';
import { SalesDocumentMatrix } from './sales-document-matrix';
import { SalesDocumentRuleComposer } from './sales-document-rule-composer';
import { SalesDocumentRuleRow } from './sales-document-rule-row';
import { SalesDocumentTag } from './sales-document-tag';
import { SalesDocumentTemplateCard } from './sales-document-template-card';
import { SalesDocumentsSubNav } from './sales-documents-sub-nav';
import { ScopeSwitch } from './scope-switch';
import { SalesDocumentsLoadError } from './sales-documents-load-error';

const DEFAULT_COUNTRY = 'PL';
const GROUPS_FIRST_PAGE = 6;
const GROUPS_NEXT_PAGE = 10;
const TOAST_MS = 3200;
const FRESH_MS = 1500;
const RULE_FILTER_VALUES = ['all', 'active', 'drafts', 'overlap'] as const;
type RuleFilter = (typeof RULE_FILTER_VALUES)[number];

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const toValue = (d: SalesDocumentCountryDefault): SalesDocumentDefaultValue => ({
  kind: d.documentKind,
  connectionId: d.connectionId,
});

export interface SalesDocumentsMarketScreenProps {
  /** One channel's page; `null` is every channel. */
  scope: string | null;
}

interface Toast {
  text: string;
  n: number;
  warn?: boolean;
}

export function SalesDocumentsMarketScreen({
  scope,
}: SalesDocumentsMarketScreenProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const mk = copy.market;
  const plural = usePlural();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const country = (params.get('country') ?? DEFAULT_COUNTRY).toUpperCase();
  const ruleParam = params.get('rule');
  const filterParam = params.get('filter');
  const filter: RuleFilter = (RULE_FILTER_VALUES as readonly string[]).includes(filterParam ?? '')
    ? (filterParam as RuleFilter)
    : 'all';
  const rq = params.get('rq') ?? '';
  const write = useWriteAccess('connections:write', useDemoMode());
  const canWrite = write.canWrite;
  const phrase = useCountryPhrase(country);
  const guide = useSalesDocumentsGuide();
  const today = useMemo(todayIso, []);

  const connections = useSalesDocumentConnections();
  const rulesQ = useSalesDocumentRulesQuery(country);
  const defaultsQ = useSalesDocumentCountryDefaultsQuery(country);
  const worldQ = useSalesDocumentCountryDefaultsQuery(SALES_DOCUMENT_REST_OF_WORLD_COUNTRY);
  const marketsQ = useSalesDocumentMarketsQuery();
  const templateQ = useSalesDocumentTemplateQuery(country);
  const deleteRule = useDeleteSalesDocumentRuleMutation();
  const enableRule = useEnableSalesDocumentRuleMutation();
  const disableRule = useDisableSalesDocumentRuleMutation();
  const upsertDefault = useUpsertSalesDocumentCountryDefaultMutation();
  const deleteDefault = useDeleteSalesDocumentCountryDefaultMutation();
  const adopt = useAdoptSalesDocumentTemplateMutation();
  const [toast, setToast] = useState<Toast | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [glimit, setGlimit] = useState(GROUPS_FIRST_PAGE);
  const [templateGone, setTemplateGone] = useState(false);

  const say = useCallback(
    (text: string, warn = false): void => setToast((t) => ({ text, warn, n: (t?.n ?? 0) + 1 })),
    []
  );
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!fresh) return undefined;
    const timer = window.setTimeout(() => setFresh(null), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  useEffect(() => setGlimit(GROUPS_FIRST_PAGE), [scope, country]);
  useEffect(
    () => rememberMarketCountry(country === DEFAULT_COUNTRY ? undefined : country),
    [country]
  );
  // A channel's own waiting count: the markets read counts per country only.
  const channelWaitingQ = useSalesDocumentOrderCheckQuery(
    { country, connectionId: scope ?? undefined, tab: 'waiting' },
    scope !== null
  );

  const patch = (next: Record<string, string | null>, replace = false): void => {
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(next)) {
          if (v === null || v === '') out.delete(k);
          else out.set(k, v);
        }
        return out;
      },
      { replace }
    );
  };
  const channelNameOf = useCallback(
    (id: string) => connections.channelOf(id).connection.name,
    [connections]
  );
  const providerNameOf = useCallback(
    (id: string) => connections.providerOf(id).connection.name,
    [connections]
  );
  const text = useRuleCopy(channelNameOf, providerNameOf);

  const rules: SalesDocumentChannelRule[] = rulesQ.data ?? [];
  const defaults = (defaultsQ.data ?? []).map(toValue);
  const world = (worldQ.data ?? []).map(toValue);
  // Two defaults with no rule to choose between them hold the order, so neither is "the" fallback.
  const fallback = defaults.length
    ? defaults.length === 1
      ? defaults[0]
      : null
    : rules.length
      ? null
      : world.length === 1
        ? world[0]
        : null;
  const markets = marketsQ.data?.markets ?? [];
  const configured = new Set(
    markets
      .filter(
        (m) =>
          m.ruleCount > 0 ||
          m.invoiceDefaultConnectionId ||
          m.receiptDefaultConnectionId ||
          m.acknowledgedNoDocumentAt
      )
      .map((m) => m.country)
  );
  if (rules.length || defaults.length) configured.add(country);
  const here = configured.has(country);
  const orderCounts = Object.fromEntries(
    markets.filter((m) => m.orderCount !== null).map((m) => [m.country, m.orderCount as number])
  );
  const waiting = scope
    ? channelWaitingQ.data?.summary.waiting
    : markets.find((m) => m.country === country)?.waitingCount;

  const liveIds = connections.channels.map((c) => c.id);
  const deletedIds = [
    ...new Set(
      rules
        .flatMap((r) => channelCondition(r)?.v ?? [])
        .filter((id) => !liveIds.includes(id) && connections.channelOf(id).state === 'deleted')
    ),
  ];
  const channelIds = scope ? [scope] : [...liveIds, ...deletedIds];

  const inScope = scope ? rules.filter((r) => touchesChannel(r, scope)) : rules;
  const groupLabel = (g: string): string =>
    scope && g === scope
      ? mk.rules.onlyThisChannel
      : g === 'any'
        ? copy.common.everyChannel
        : g.startsWith('not:')
          ? interpolate(mk.rules.everyChannelExcept, {
              names: text.list(g.slice(4).split('+').map(channelNameOf), 'and'),
            })
          : text.list(g.split('+').map(channelNameOf), 'comma');
  const groups = [...new Set(inScope.map(ruleGroupKey))].sort((a, b) =>
    a === 'any' ? 1 : b === 'any' ? -1 : a.localeCompare(b)
  );
  const drafts = inScope.filter((r) => r.status === 'draft').length;
  const clashes = (r: SalesDocumentChannelRule): boolean =>
    r.status === 'active' && r.overlapsWith.some((id) => inScope.some((x) => x.id === id));
  const passes = (r: SalesDocumentChannelRule): boolean =>
    filter === 'all' ||
    (filter === 'active'
      ? r.status === 'active'
      : filter === 'drafts'
        ? r.status === 'draft'
        : clashes(r));
  const manyGroups = groups.length > GROUPS_FIRST_PAGE;
  const matched = groups.filter(
    (g) =>
      inScope.some((r) => ruleGroupKey(r) === g && passes(r)) &&
      (!rq || groupLabel(g).toLowerCase().includes(rq.toLowerCase()))
  );
  const shownGroups = manyGroups ? matched.slice(0, glimit) : matched;
  const nClash = inScope.filter(clashes).length;
  const chips: [RuleFilter, string, number][] = [
    ['all', mk.rules.filter.all, inScope.length],
    ['active', mk.rules.filter.active, inScope.length - drafts],
    ...(drafts
      ? ([['drafts', mk.rules.filter.drafts, drafts]] as [RuleFilter, string, number][])
      : []),
    ...(nClash
      ? ([['overlap', mk.rules.filter.overlap, nClash]] as [RuleFilter, string, number][])
      : []),
  ];

  const toCheck = (search: URLSearchParams): void => {
    void navigate(salesDocumentsPaths.check(search));
  };
  const toScope = (id: string | null): void => {
    const query = country === DEFAULT_COUNTRY ? '' : `?country=${encodeURIComponent(country)}`;
    void navigate(
      id
        ? `${salesDocumentsPaths.channel(id)}${query}`
        : salesDocumentsPaths.market(country === DEFAULT_COUNTRY ? undefined : country)
    );
  };
  const checkSearch = (extra: Record<string, string> = {}): URLSearchParams =>
    new URLSearchParams({ country, ...(scope ? { connectionId: scope } : {}), ...extra });

  const onEnable = async (rule: SalesDocumentChannelRule): Promise<void> => {
    try {
      await enableRule.mutateAsync(rule.id);
      setFresh(rule.id);
      say(copy.composer.enabled);
    } catch (error) {
      say(
        error instanceof ApiError && error.code === SALES_DOCUMENT_RULE_OVERLAP_CODE
          ? mk.ruleRow.enable.blocked
          : describeApiError(error, 'sales-documents'),
        true
      );
    }
  };
  const onDisable = async (rule: SalesDocumentChannelRule): Promise<void> => {
    try {
      await disableRule.mutateAsync(rule.id);
      say(copy.composer.disabled);
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    }
  };
  const onDelete = async (rule: SalesDocumentChannelRule): Promise<void> => {
    try {
      await deleteRule.mutateAsync(rule.id);
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
    }
  };
  const saveDefault =
    (
      forCountry: string,
      stored: readonly SalesDocumentCountryDefault[],
      title: string,
      shared: boolean
    ) =>
    async (value: SalesDocumentDefaultValue | null): Promise<void> => {
      try {
        // One default per country on this screen: the other kind's goes, or the two would hold every order.
        for (const d of stored)
          if (!value || d.documentKind !== value.kind) await deleteDefault.mutateAsync(d.id);
        if (value)
          await upsertDefault.mutateAsync({
            country: forCountry,
            documentKind: value.kind,
            connectionId: value.connectionId,
          });
        say(shared ? mk.defaultRow.savedShared : interpolate(mk.defaultRow.saved, { title }));
      } catch (error) {
        say(describeApiError(error, 'sales-documents'), true);
        throw error;
      }
    };

  const loading =
    connections.query.isLoading || rulesQ.isLoading || defaultsQ.isLoading || worldQ.isLoading;
  const failed = connections.query.isError || rulesQ.isError || defaultsQ.isError || worldQ.isError;
  const scopeChannel = scope ? connections.channelOf(scope) : null;
  const editing =
    ruleParam && ruleParam !== 'new' ? rules.find((r) => r.id === ruleParam) ?? null : null;
  const composerOpen =
    canWrite && !!ruleParam && !loading && !failed && (ruleParam === 'new' || editing !== null);
  const showTemplate = !scope && !templateGone && !rules.length && !!templateQ.data;
  const defaultTitle = interpolate(mk.fallback.defaultIn, { in: phrase.in });

  return (
    <PageGuide
      title={guide.title}
      lede={guide.lede}
      sections={guide.sections}
      defaultOpen={guide.defaultOpen}
    >
      <div className="sd-root">
        <div className="sd-view" key={`${scope ?? 'all'}:${country}`}>
          <main className="sd-page">
            <p className="sd-back">
              {scope ? (
                <button type="button" className="sd-backbtn" onClick={() => toScope(null)}>
                  <BackGlyph size={14} />
                  {copy.common.allChannels}
                </button>
              ) : (
                <Link to="/settings" className="sd-backbtn">
                  <BackGlyph size={14} />
                  {copy.common.settings}
                </Link>
              )}
            </p>
            <header className="sd-head">
              <div>
                {scopeChannel ? (
                  <h1 className="sd-h1-ch">
                    <ConnectionLogo connection={scopeChannel.connection} size={34} />
                    {scopeChannel.connection.name}
                  </h1>
                ) : (
                  <h1>{copy.common.pageTitle}</h1>
                )}
                <p>{interpolate(scope ? mk.leadChannel : mk.leadAll, { from: phrase.from })}</p>
              </div>
              <div className="sd-head__ctl">
                <Button
                  tone="secondary"
                  className="sd-headbtn"
                  onClick={() => toCheck(checkSearch())}
                >
                  <TestRunIcon />
                  {mk.checkOrders}
                </Button>
                <GuideButton label={copy.common.help} />
              </div>
            </header>
            {!scope ? <SalesDocumentsSubNav current="rules" /> : null}
            <div className="sd-viewbar" role="group" aria-label={mk.view}>
              <ScopeSwitch channels={connections.channels} scope={scope} onScope={toScope} />
              <CountryPicker
                value={country}
                onPick={(code) =>
                  patch({ country: code === DEFAULT_COUNTRY ? null : code, filter: null, rq: null })
                }
                configured={configured}
                orderCounts={orderCounts}
              />
            </div>

            {loading ? (
              <LoadingState title={mk.state.loadingTitle} message={mk.state.loadingBody} />
            ) : failed ? (
              <SalesDocumentsLoadError />
            ) : (
              <>
                {showTemplate && templateQ.data ? (
                  <SalesDocumentTemplateCard
                    template={templateQ.data}
                    canWrite={canWrite}
                    connections={connections}
                    busy={adopt.isPending}
                    onDismiss={() => setTemplateGone(true)}
                    onAdopt={(selections) => {
                      adopt.mutate(
                        { country, input: { selections } },
                        {
                          onSuccess: () => say(copy.template.adopted),
                          onError: (error) => say(describeApiError(error, 'sales-documents'), true),
                        }
                      );
                    }}
                  />
                ) : null}
                <div className="sd-grid">
                  <div className="sd-main">
                    <section className="sd-card">
                      <header className="sd-card__head">
                        <div>
                          <h2 className="sd-h2-help">
                            {mk.matrix.title}
                            <HelpHint guide="g-table" label={mk.matrix.helpLabel} />
                          </h2>
                          <p>{mk.matrix.sub}</p>
                        </div>
                      </header>
                      <SalesDocumentMatrix
                        rules={rules}
                        channelIds={channelIds}
                        fallback={fallback}
                        country={country}
                        showUnknown={!scope}
                        connections={connections}
                        text={text}
                        onPick={(example) =>
                          toCheck(
                            new URLSearchParams({ country, example: encodePickedExample(example) })
                          )
                        }
                        onScope={scope ? undefined : toScope}
                      />
                    </section>

                    <section className="sd-card">
                      <header className="sd-card__head">
                        <div>
                          <h2 className="sd-h2-help">
                            {scope ? mk.rules.titleChannel : mk.rules.title}
                            <HelpHint guide="g-and" label={mk.rules.helpLabel} />
                          </h2>
                          <p>{mk.rules.sub}</p>
                        </div>
                        {canWrite ? (
                          <Button tone="primary" onClick={() => patch({ rule: 'new' })}>
                            <PlusGlyph size={16} />
                            {mk.rules.add}
                          </Button>
                        ) : (
                          <span className="sd-locked">
                            <LockGlyph size={14} />
                            {mk.rules.locked}
                          </span>
                        )}
                      </header>
                      {manyGroups ? (
                        <div className="sd-mtools">
                          <label className="sd-search">
                            <SearchGlyph size={16} />
                            <input
                              value={rq}
                              onChange={(event) => {
                                patch({ rq: event.target.value }, true);
                                setGlimit(GROUPS_FIRST_PAGE);
                              }}
                              placeholder={copy.common.searchChannel}
                              aria-label={mk.rules.searchAria}
                            />
                          </label>
                          <span className="sd-mtools__n">
                            {plural(groups.length, mk.rules.groupsShown, { shown: matched.length })}
                          </span>
                        </div>
                      ) : null}
                      {inScope.length > 0 ? (
                        <div className="sd-filter" role="group" aria-label={mk.rules.filterAria}>
                          {chips.map(([v, label, n]) => (
                            <button
                              key={v}
                              type="button"
                              aria-pressed={filter === v}
                              className={v === 'overlap' ? 'is-warn' : undefined}
                              onClick={() => patch({ filter: v === 'all' ? null : v }, true)}
                            >
                              {label}
                              <em>{n}</em>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {inScope.length === 0 ? (
                        <p className="sd-group__empty">
                          {scope
                            ? defaults.length
                              ? mk.rules.emptyChannelDefault
                              : interpolate(mk.rules.emptyChannelHeld, {
                                  country: phrase.name,
                                  has: phrase.has,
                                })
                            : defaults.length
                              ? mk.rules.emptyDefault
                              : interpolate(mk.rules.emptyWorld, { from: phrase.from })}
                        </p>
                      ) : null}
                      {shownGroups.map((g) => {
                        const rs = inScope.filter((r) => ruleGroupKey(r) === g && passes(r));
                        const chs = g === 'any' || g.startsWith('not:') ? [] : g.split('+');
                        const sharedWithOthers = scope && !(chs.length === 1 && chs[0] === scope);
                        const solo = chs.length === 1 ? connections.channelOf(chs[0]) : null;
                        return (
                          <div key={g} className="sd-group">
                            <p className="sd-group__head">
                              {chs.length ? (
                                <span className="sd-stack">
                                  {chs.slice(0, 2).map((id) => (
                                    <ConnectionLogo
                                      key={id}
                                      connection={connections.channelOf(id).connection}
                                      size={22}
                                      off={connections.channelOf(id).state !== 'active'}
                                    />
                                  ))}
                                </span>
                              ) : (
                                <ConnectionLogo connection={null} size={22} />
                              )}
                              {solo && !scope ? (
                                <button
                                  type="button"
                                  className="sd-namebtn"
                                  onClick={() => toScope(solo.id)}
                                >
                                  {groupLabel(g)}
                                </button>
                              ) : (
                                <b>{groupLabel(g)}</b>
                              )}
                              {solo && solo.state !== 'active' ? (
                                <SalesDocumentTag tone="off">
                                  {solo.state === 'deleted'
                                    ? copy.common.connectionState.deleted
                                    : copy.common.connectionState.disabled}
                                </SalesDocumentTag>
                              ) : null}
                              {sharedWithOthers ? (
                                <SalesDocumentTag tone="quiet" title={copy.common.sharedRuleTitle}>
                                  {copy.common.tag.shared}
                                </SalesDocumentTag>
                              ) : null}
                            </p>
                            <ul className="sd-rules">
                              {rs.map((rule) => (
                                <SalesDocumentRuleRow
                                  key={rule.id}
                                  rule={rule}
                                  rules={rules}
                                  today={today}
                                  canWrite={canWrite}
                                  fresh={fresh === rule.id}
                                  text={text}
                                  connections={connections}
                                  onEdit={() => patch({ rule: rule.id })}
                                  onEnable={() => void onEnable(rule)}
                                  onDisable={() => void onDisable(rule)}
                                  onDelete={() => void onDelete(rule)}
                                  onTest={() => toCheck(ruleCheckSearch(rule, country, scope))}
                                />
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                      {manyGroups && matched.length > glimit ? (
                        <p className="sd-more">
                          <Button
                            tone="secondary"
                            className="sd-btn-sm"
                            onClick={() => setGlimit((n) => n + GROUPS_NEXT_PAGE)}
                          >
                            {interpolate(mk.matrix.showNext, {
                              count: Math.min(GROUPS_NEXT_PAGE, matched.length - glimit),
                              left: matched.length - glimit,
                            })}
                          </Button>
                        </p>
                      ) : null}
                      {manyGroups && !matched.length ? (
                        <p className="sd-group__empty">
                          {interpolate(mk.rules.groupNoMatch, { query: rq })}
                        </p>
                      ) : null}
                    </section>

                    <section className="sd-card">
                      <header className="sd-card__head">
                        <div>
                          <h2 className="sd-h2-help">
                            {mk.fallback.title}
                            <HelpHint guide="g-order" label={mk.fallback.helpLabel} />
                          </h2>
                          <p>{mk.fallback.sub}</p>
                        </div>
                        <Link className="sd-link sd-linkbtn" to={salesDocumentsPaths.countries()}>
                          {mk.fallback.allCountries}
                        </Link>
                      </header>
                      <ol className="sd-ladder">
                        <li className="sd-ladder__step">
                          <SalesDocumentDefaultRow
                            value={defaults}
                            onSave={saveDefault(
                              country,
                              defaultsQ.data ?? [],
                              defaultTitle,
                              !!scope
                            )}
                            canWrite={canWrite}
                            connections={connections}
                            shared={!!scope}
                            title={defaultTitle}
                            lead={<CodeTile code={country} />}
                            empty={
                              !rules.length ? (
                                <span className="sd-default__v sd-quiet-v">
                                  <span>{mk.fallback.likeRest}</span>
                                </span>
                              ) : undefined
                            }
                            noneHelp={
                              rules.length
                                ? mk.fallback.noneHeld
                                : interpolate(mk.fallback.noneNoRules, { from: phrase.from })
                            }
                          />
                        </li>
                        <li
                          className={['sd-ladder__step', here ? 'is-skipped' : '']
                            .filter(Boolean)
                            .join(' ')}
                        >
                          {here ? (
                            <p className="sd-ladder__note sd-ladder__note--top">
                              {interpolate(mk.fallback.skippedNote, {
                                from: phrase.from,
                                country: phrase.name,
                                has: phrase.has,
                              })}
                            </p>
                          ) : null}
                          <SalesDocumentDefaultRow
                            value={world}
                            onSave={saveDefault(
                              SALES_DOCUMENT_REST_OF_WORLD_COUNTRY,
                              worldQ.data ?? [],
                              copy.restOfWorld,
                              false
                            )}
                            canWrite={canWrite}
                            connections={connections}
                            title={copy.restOfWorld}
                            lead={<CodeTile world />}
                            sub={mk.fallback.restSub}
                            noneHelp={mk.fallback.restNone}
                          />
                          {!here ? (
                            <p className="sd-ladder__note">
                              {interpolate(mk.fallback.landsNote, {
                                from: phrase.from,
                                in: phrase.in,
                              })}
                            </p>
                          ) : null}
                        </li>
                      </ol>
                    </section>
                  </div>

                  <aside className="sd-aside">
                    <button
                      type="button"
                      className="sd-card sd-linkcard sd-waiting"
                      onClick={() => toCheck(checkSearch({ tab: 'waiting' }))}
                    >
                      {waiting === undefined ? null : <b className="sd-waiting__n">{waiting}</b>}
                      <span>
                        <b>
                          {waiting === undefined
                            ? mk.waiting.unknown
                            : plural(waiting, mk.waiting.count)}
                        </b>
                        <small>
                          {interpolate(mk.waiting.sub, {
                            from: phrase.from,
                            scope: scope ? mk.waiting.thisChannel : mk.waiting.allChannels,
                          })}
                        </small>
                      </span>
                      <ChevronGlyph size={16} />
                    </button>
                    {!scope ? (
                      <section className="sd-card">
                        <h2 className="sd-aside__t sd-aside__t--link">
                          {mk.feeds.title}
                          <Link
                            className="sd-link sd-linkbtn"
                            to={salesDocumentsPaths.connections()}
                          >
                            {mk.feeds.connectionsLink}
                          </Link>
                        </h2>
                        <SalesDocumentFeeds
                          rules={rules}
                          channelIds={channelIds}
                          fallback={fallback}
                          connections={connections}
                          text={text}
                        />
                      </section>
                    ) : null}
                  </aside>
                </div>
              </>
            )}
          </main>
        </div>
        <div role="status" aria-live="polite">
          {ruleParam && !canWrite ? (
            <div className="sd-toast sd-toast--warn">
              <LockGlyph size={16} />
              {copy.composer.lockedToast}{' '}
              <button
                type="button"
                className="sd-link sd-linkbtn"
                onClick={() => patch({ rule: null })}
              >
                {copy.composer.back}
              </button>
            </div>
          ) : null}
          {toast ? (
            <div
              key={toast.n}
              className={['sd-toast', toast.warn ? 'sd-toast--warn' : ''].filter(Boolean).join(' ')}
            >
              {toast.warn ? <WarningGlyph size={16} /> : <CheckGlyph size={16} />}
              {toast.text}
            </div>
          ) : null}
        </div>
        {composerOpen ? (
          <SalesDocumentRuleComposer
            key={ruleParam}
            country={country}
            editing={editing}
            channel={scope}
            rules={rules}
            today={today}
            connections={connections}
            text={text}
            onClose={() => patch({ rule: null })}
            onSaved={(message) => say(message)}
            onFailed={(message) => say(message, true)}
          />
        ) : null}
      </div>
    </PageGuide>
  );
}
