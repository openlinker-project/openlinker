/**
 * SalesDocumentsMarketScreen (#4437, round 11)
 *
 * The rules page of "Dokumenty sprzedaży" for one delivery country. One representation of the
 * rules: a list read from the top that always ends with the country's last row ("Pozostałe
 * zamówienia z <kraj>": a document, "jak pozostałe kraje", or a deliberate hold). The per-channel
 * table is a second view of the same list, toggled in the same card, with a "Tylko z problemami"
 * filter and a search. The header counts the orders waiting and the orders held. With `scope` the
 * same page is filtered to one channel.
 *
 * URL state: `country`, the composer (`rule=new|<id>`, `hl=<id>` to highlight the rule it collides
 * with) and the Poland template (`template=1`). Server state through the feature's queries;
 * collisions are the server's `overlapsWith`, never a client evaluator.
 *
 * @module apps/web/src/features/sales-documents/components
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { Button, LoadingState, PageLayout } from '@openlinker/ui';
import { GuideButton, PageGuide } from '../../../shared/ui/guide-drawer';
import { HelpHint } from '../../../shared/ui/help-hint';
import { useDemoMode } from '../../system';
import {
  SALES_DOCUMENT_RULE_OVERLAP_CODE,
  type SalesDocumentChannelRule,
  type SalesDocumentDecision,
} from '../api/sales-document-channel.types';
import { SALES_DOCUMENT_REST_OF_WORLD_COUNTRY } from '../api/sales-document-rules.types';
import { useDeleteSalesDocumentRuleMutation } from '../hooks/use-delete-sales-document-rule-mutation';
import { useDisableSalesDocumentRuleMutation } from '../hooks/use-disable-sales-document-rule-mutation';
import { useEnableSalesDocumentRuleMutation } from '../hooks/use-enable-sales-document-rule-mutation';
import { useSalesDocumentCountryDefaultsQuery } from '../hooks/use-sales-document-country-defaults-query';
import { useSalesDocumentMarketsQuery } from '../hooks/use-sales-document-markets-query';
import { useSalesDocumentOrderCheckQuery } from '../hooks/use-sales-document-order-check-query';
import { heldCount, useSalesDocumentRuleSetPreviewQuery } from '../hooks/use-sales-document-rule-set-preview-query';
import { useSalesDocumentRulesQuery } from '../hooks/use-sales-document-rules-query';
import { useUpsertSalesDocumentCountryDefaultMutation } from '../hooks/use-upsert-sales-document-country-default-mutation';
import { lastRowOf, worldDocumentOf } from '../lib/last-row';
import { rememberMarketCountry } from '../lib/last-market-country';
import { channelCondition, ruleAmountFrom, ruleCheckSearch, touchesChannel } from '../lib/rule-conditions';
import { encodePickedExample } from '../lib/rule-sample';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { useCountryPhrase } from '../lib/use-country-phrase';
import { useRuleCopy } from '../lib/use-rule-copy';
import { useSalesDocumentConnections } from '../lib/use-sales-document-connections';
import { useSalesDocumentsGuide } from '../lib/use-sales-documents-guide';
import { CodeTile } from './code-tile';
import { CountryPicker } from './country-picker';
import { SalesDocumentLastRow, type SalesDocumentLastRowValue } from './sales-document-last-row';
import {
  CheckGlyph,
  ChevronGlyph,
  LockGlyph,
  PauseGlyph,
  PlusGlyph,
  SearchGlyph,
  WarningGlyph,
} from './sales-document-glyphs';
import { SalesDocumentMatrix } from './sales-document-matrix';
import { SalesDocumentMenu } from './sales-document-menu';
import { SalesDocumentRuleComposer } from './sales-document-rule-composer';
import { SalesDocumentRuleRow, useRuleChannels } from './sales-document-rule-row';
import { SalesDocumentTemplateWizard } from './sales-document-template-wizard';
import { SalesDocumentsSubNav } from './sales-documents-sub-nav';
import { ScopeSwitch } from './scope-switch';
import { useSalesDocumentsToast } from './sales-documents-frame';
import { SalesDocumentsLoadError } from './sales-documents-load-error';
import { Seg } from './seg';

const DEFAULT_COUNTRY = 'PL';
const TEMPLATE_COUNTRY = 'PL';
const FIRST_PAGE = 12;
const NEXT_PAGE = 20;
const FRESH_MS = 1500;
const LAST_ROW_ID = 'sd-fallback';
type RulesView = 'list' | 'channels';

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export interface SalesDocumentsMarketScreenProps {
  /** One channel's page; `null` is every channel. */
  scope: string | null;
}

export function SalesDocumentsMarketScreen({ scope }: SalesDocumentsMarketScreenProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const mk = copy.market;
  const plural = usePlural();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const country = (params.get('country') ?? DEFAULT_COUNTRY).toUpperCase();
  const ruleParam = params.get('rule');
  const highlightId = params.get('hl');
  const templateOpen = params.get('template') === '1';
  const lastRowOpen = params.get('lastRow') === '1';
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
  const waitingQ = useSalesDocumentOrderCheckQuery({
    country,
    connectionId: scope ?? undefined,
    tab: 'waiting',
  });
  const deleteRule = useDeleteSalesDocumentRuleMutation();
  const enableRule = useEnableSalesDocumentRuleMutation();
  const disableRule = useDisableSalesDocumentRuleMutation();
  const upsertDefault = useUpsertSalesDocumentCountryDefaultMutation();
  const [fresh, setFresh] = useState<string | null>(null);
  const [view, setView] = useState<RulesView>('list');
  const [problems, setProblems] = useState(false);
  const [rq, setRq] = useState('');
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [holdShown, setHoldShown] = useState(false);
  const onHoldShown = useCallback(() => setHoldShown(true), []);
  const reachQ = useSalesDocumentRuleSetPreviewQuery(
    { country, rules: [], lastRow: { mode: 'hold' } },
    canWrite && holdShown
  );

  const { say, toast } = useSalesDocumentsToast();
  useEffect(() => {
    if (!fresh) return undefined;
    const timer = window.setTimeout(() => setFresh(null), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  useEffect(() => {
    setProblems(false);
    setRq('');
    setLimit(FIRST_PAGE);
  }, [scope, country]);
  useEffect(
    () => rememberMarketCountry(country === DEFAULT_COUNTRY ? undefined : country),
    [country]
  );
  // "Ustaw pozostałe zamówienia" from a held order lands on the open editor of the last row.
  useEffect(() => {
    if (!lastRowOpen) return undefined;
    const timer = window.setTimeout(
      () => document.getElementById(LAST_ROW_ID)?.scrollIntoView({ block: 'center' }),
      350
    );
    return () => window.clearTimeout(timer);
  }, [lastRowOpen]);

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
  const ruleChannels = useRuleChannels(text, connections);

  const rules: SalesDocumentChannelRule[] = rulesQ.data ?? [];
  const lastRow = lastRowOf(defaultsQ.data ?? []);
  const world = worldDocumentOf(worldQ.data ?? []);
  // What an order no rule takes gets, with "jak pozostałe kraje" resolved.
  const rest: SalesDocumentDecision =
    lastRow.mode === 'document'
      ? { kind: 'route', documentKind: lastRow.kind, connectionId: lastRow.connectionId }
      : lastRow.mode === 'inherit' && world
        ? { kind: 'route', documentKind: world.kind, connectionId: world.connectionId }
        : { kind: 'unresolved', reason: lastRow.mode === 'hold' ? 'country-set-to-hold' : 'no-configuration-for-country' };
  const markets = marketsQ.data?.markets ?? [];
  const configured = new Set(
    markets
      .filter(
        (m) =>
          m.ruleCount > 0 ||
          (m.lastRowMode ?? 'inherit') !== 'inherit' ||
          m.invoiceDefaultConnectionId ||
          m.receiptDefaultConnectionId ||
          m.acknowledgedNoDocumentAt
      )
      .map((m) => m.country)
  );
  if (rules.length || lastRow.mode !== 'inherit') configured.add(country);
  const orderCounts = Object.fromEntries(
    markets.filter((m) => m.orderCount !== null).map((m) => [m.country, m.orderCount as number])
  );
  const summary = waitingQ.data?.summary;
  const waiting = summary?.waiting;
  const held = summary?.outcomes
    .filter((o) => o.decision.kind === 'unresolved')
    .reduce((n, o) => n + o.count, 0);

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
  const clashes = (r: SalesDocumentChannelRule): boolean =>
    r.status === 'active' && r.overlapsWith.some((id) => inScope.some((x) => x.id === id && x.status === 'active'));
  const blocked = (r: SalesDocumentChannelRule): boolean =>
    r.status !== 'active' && r.overlapsWith.some((id) => rules.some((x) => x.id === id && x.status === 'active'));
  const dead = (r: SalesDocumentChannelRule): boolean =>
    !!channelCondition(r)?.v.some((id) => connections.channelOf(id).state === 'deleted');
  const isProblem = (r: SalesDocumentChannelRule): boolean => clashes(r) || blocked(r) || dead(r);
  const nProblems = inScope.filter(isProblem).length;
  const order = (r: SalesDocumentChannelRule): number => (r.status === 'active' ? 0 : 1);
  const sorted = [...inScope].sort(
    (a, b) =>
      Number(isProblem(b)) - Number(isProblem(a)) ||
      order(a) - order(b) ||
      ruleChannels(a).localeCompare(ruleChannels(b)) ||
      ruleAmountFrom(a) - ruleAmountFrom(b)
  );
  const needle = rq.trim().toLowerCase();
  const matched = sorted.filter(
    (r) =>
      (!problems || isProblem(r)) &&
      (!needle || `${ruleChannels(r)} ${text.ruleWhen(r)}`.toLowerCase().includes(needle))
  );
  const shown = matched.slice(0, limit);
  const showSearch = inScope.length > FIRST_PAGE || channelIds.length > 3;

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
  const saveLastRow = async (value: SalesDocumentLastRowValue): Promise<void> => {
    try {
      await upsertDefault.mutateAsync(
        value.mode === 'document'
          ? { country, mode: 'document', documentKind: value.kind, connectionId: value.connectionId }
          : { country, mode: value.mode }
      );
    } catch (error) {
      say(describeApiError(error, 'sales-documents'), true);
      throw error;
    }
  };

  const loading =
    connections.query.isLoading || rulesQ.isLoading || defaultsQ.isLoading || worldQ.isLoading;
  const failed = connections.query.isError || rulesQ.isError || defaultsQ.isError || worldQ.isError;
  const scopeName = scope ? connections.channelOf(scope).connection.name : '';
  const editing =
    ruleParam && ruleParam !== 'new' ? rules.find((r) => r.id === ruleParam) ?? null : null;
  const highlight = highlightId ? rules.find((r) => r.id === highlightId) ?? null : null;
  const composerOpen =
    canWrite && !!ruleParam && !loading && !failed && (ruleParam === 'new' || editing !== null);
  const isTemplateCountry = country === TEMPLATE_COUNTRY;
  const wizardOpen = canWrite && templateOpen && isTemplateCountry && !loading && !failed;
  const lastRowTitle = interpolate(mk.lastRow.title, { from: phrase.from });
  const openTemplate = (): void => patch({ template: '1', country: null });

  return (
    <PageGuide
      title={guide.title}
      lede={guide.lede}
      sections={guide.sections}
      defaultOpen={guide.defaultOpen}
    >
      <PageLayout
        backTo={{ to: '/settings', label: copy.common.settings }}
        eyebrow={copy.common.settings}
        title={copy.common.pageTitle}
        description={
          scope
            ? interpolate(mk.leadChannel, { from: phrase.from, channel: scopeName })
            : interpolate(mk.leadAll, { from: phrase.from })
        }
        actions={
          <span className="page-header__actions--row" data-tour="sales-documents-check">
            <Button tone="secondary" onClick={() => toCheck(checkSearch())}>
              {mk.checkOrders}
            </Button>
            <GuideButton label={copy.common.help} />
          </span>
        }
      >
        <div className="sd-root">
          <div className="sd-view" key={`${scope ?? 'all'}:${country}`}>
            <div className="sd-page">
              <p className="sd-head__stats">
                <button
                  type="button"
                  className="sd-stat"
                  onClick={() => toCheck(checkSearch({ tab: 'waiting' }))}
                >
                  <b>{waiting ?? '-'}</b>
                  {plural(waiting ?? 0, mk.waiting.count)}
                </button>
                <button
                  type="button"
                  className={['sd-stat', held ? 'is-held' : ''].filter(Boolean).join(' ')}
                  disabled={!held}
                  onClick={() => toCheck(checkSearch({ tab: 'waiting', outcome: 'held' }))}
                >
                  {held ? <PauseGlyph size={14} /> : null}
                  <b>{held ?? '-'}</b>
                  {plural(held ?? 0, mk.stats.held)}
                </button>
              </p>
              <SalesDocumentsSubNav current="rules" />
              <div className="sd-viewbar" role="group" aria-label={mk.view} data-tour="sales-documents-scope">
                <CountryPicker
                  value={country}
                  onPick={(code) => patch({ country: code === DEFAULT_COUNTRY ? null : code })}
                  configured={configured}
                  orderCounts={orderCounts}
                />
                <ScopeSwitch channels={connections.channels} scope={scope} onScope={toScope} />
              </div>

              {loading ? (
                <LoadingState title={mk.state.loadingTitle} message={mk.state.loadingBody} />
              ) : failed ? (
                <SalesDocumentsLoadError />
              ) : (
                <section className="sd-card sd-rcard">
                  <header className="sd-card__head">
                    <div>
                      <h2 className="sd-h2-help">
                        {scope
                          ? interpolate(mk.rules.titleScoped, { from: phrase.from, channel: scopeName })
                          : interpolate(mk.rules.titleCountry, { from: phrase.from })}
                        <HelpHint guide="g-and" label={mk.rules.helpLabel} />
                      </h2>
                      <p>{mk.rules.sub}</p>
                    </div>
                    {canWrite ? (
                      <SalesDocumentMenu
                        className="sd-addmenu"
                        label={mk.rules.add}
                        trigger={
                          <>
                            <PlusGlyph size={16} />
                            {mk.rules.add}
                            <ChevronGlyph size={14} />
                          </>
                        }
                        items={[
                          {
                            label: mk.rules.addNew,
                            hint: mk.rules.addNewHint,
                            onClick: () => patch({ rule: 'new', hl: null }),
                          },
                          ...(isTemplateCountry
                            ? [{ label: mk.rules.addTemplate, hint: mk.rules.addTemplateHint, onClick: openTemplate }]
                            : []),
                        ]}
                      />
                    ) : (
                      <Button tone="primary" disabled title={mk.rules.locked}>
                        <LockGlyph size={14} />
                        {mk.rules.add}
                      </Button>
                    )}
                  </header>
                  <div className="sd-rtools">
                    <span className="sd-rtools__view">
                      <span className="sd-sr">{mk.view}</span>
                      <Seg
                        className="sd-viewtoggle"
                        label={mk.rules.viewLabel}
                        value={view}
                        onChange={setView}
                        options={[
                          ['list', mk.rules.viewList],
                          ['channels', mk.rules.viewChannels],
                        ]}
                      />
                    </span>
                    <button
                      type="button"
                      className={['sd-chip-btn', problems ? 'is-on' : '', nProblems ? 'is-warn' : '']
                        .filter(Boolean)
                        .join(' ')}
                      aria-pressed={problems}
                      disabled={!nProblems && !problems}
                      onClick={() => setProblems((v) => !v)}
                    >
                      {nProblems ? <WarningGlyph size={14} /> : null}
                      {mk.rules.problemsOnly}
                      <em>{nProblems}</em>
                    </button>
                    {showSearch ? (
                      <label className="sd-search sd-rtools__q">
                        <SearchGlyph size={16} />
                        <input
                          value={rq}
                          onChange={(event) => {
                            setRq(event.target.value);
                            setLimit(FIRST_PAGE);
                          }}
                          placeholder={view === 'list' ? mk.rules.searchRules : copy.common.searchChannel}
                          aria-label={view === 'list' ? mk.rules.searchRules : copy.common.searchChannel}
                        />
                      </label>
                    ) : null}
                  </div>

                  {view === 'channels' ? (
                    <SalesDocumentMatrix
                      rules={rules}
                      channelIds={channelIds}
                      rest={rest}
                      country={country}
                      showUnknown={!scope}
                      connections={connections}
                      text={text}
                      problemsOnly={problems}
                      query={rq}
                      onPick={(example) =>
                        toCheck(new URLSearchParams({ country, example: encodePickedExample(example) }))
                      }
                      onScope={scope ? undefined : toScope}
                    />
                  ) : (
                    <>
                      {!inScope.length ? (
                        <div className="sd-rempty">
                          <p>
                            {scope
                              ? interpolate(mk.rules.emptyChannel, { channel: scopeName })
                              : interpolate(mk.rules.emptyCountry, { country: phrase.name, has: phrase.has })}
                          </p>
                          {isTemplateCountry && canWrite && !scope ? (
                            <Button tone="secondary" className="sd-btn-sm" onClick={openTemplate}>
                              {mk.rules.emptyTemplate}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      {inScope.length > 0 && !matched.length ? (
                        <p className="sd-group__empty">
                          {problems && !needle ? mk.rules.noProblems : interpolate(mk.rules.noMatch, { query: rq })}
                        </p>
                      ) : null}
                      <ol className="sd-rules" aria-label={mk.rules.listAria}>
                        {shown.map((rule) => (
                          <SalesDocumentRuleRow
                            key={rule.id}
                            rule={rule}
                            rules={rules}
                            today={today}
                            canWrite={canWrite}
                            scope={scope}
                            fresh={fresh === rule.id}
                            text={text}
                            connections={connections}
                            onEdit={() => patch({ rule: rule.id, hl: null })}
                            onFix={(other) => patch({ rule: rule.id, hl: other.id })}
                            onEnable={() => void onEnable(rule)}
                            onDisable={() => void onDisable(rule)}
                            onDelete={() => void onDelete(rule)}
                            onTest={() => toCheck(ruleCheckSearch(rule, country, scope))}
                          />
                        ))}
                      </ol>
                      {matched.length > limit ? (
                        <p className="sd-more">
                          <Button tone="secondary" className="sd-btn-sm" onClick={() => setLimit((n) => n + NEXT_PAGE)}>
                            {interpolate(mk.matrix.showNext, {
                              count: Math.min(NEXT_PAGE, matched.length - limit),
                              left: matched.length - limit,
                            })}
                          </Button>
                        </p>
                      ) : null}
                    </>
                  )}

                  <div className="sd-rest" data-tour="sales-documents-last-row">
                    <SalesDocumentLastRow
                      id={LAST_ROW_ID}
                      key={`${country}:${lastRowOpen ? 'o' : ''}`}
                      openInit={lastRowOpen && canWrite}
                      title={lastRowTitle}
                      sub={mk.lastRow.sub}
                      lead={<CodeTile code={country} />}
                      value={lastRow}
                      world={world}
                      onSave={saveLastRow}
                      say={say}
                      canWrite={canWrite}
                      connections={connections}
                      reach={heldCount(reachQ.data, 'country-set-to-hold')}
                      onHoldShown={onHoldShown}
                      holdWho={interpolate(mk.lastRow.holdWho, { from: phrase.from })}
                    />
                    {lastRow.mode === 'inherit' ? (
                      <p className="sd-rest__note">
                        {mk.lastRow.restNoteBefore}
                        <Link className="sd-link sd-linkbtn" to={salesDocumentsPaths.countries()}>
                          {copy.subNav.countries}
                        </Link>
                        {mk.lastRow.restNoteAfter}
                      </p>
                    ) : null}
                  </div>
                </section>
              )}
            </div>
          </div>
          <div role="status" aria-live="polite">
            {(ruleParam || templateOpen) && !canWrite ? (
              <div className="sd-toast sd-toast--warn">
                <LockGlyph size={16} />
                {copy.composer.lockedToast}{' '}
                <button
                  type="button"
                  className="sd-link sd-linkbtn"
                  onClick={() => patch({ rule: null, hl: null, template: null })}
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
              highlight={highlight}
              channel={scope}
              rules={rules}
              today={today}
              connections={connections}
              text={text}
              rest={rest}
              onClose={() => patch({ rule: null, hl: null })}
              onSaved={(message) => say(message)}
              onFailed={(message) => say(message, true)}
            />
          ) : null}
          {wizardOpen ? (
            <SalesDocumentTemplateWizard
              country={country}
              rules={rules}
              lastRow={lastRow}
              world={world}
              connections={connections}
              onClose={() => patch({ template: null })}
              onDone={(message, warn) => {
                patch({ template: null });
                say(message, warn);
              }}
            />
          ) : null}
        </div>
      </PageLayout>
    </PageGuide>
  );
}
