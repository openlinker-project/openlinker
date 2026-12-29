/**
 * Firms Page
 *
 * `/connections`: every firm with the way its orders go. An open firm unfolds
 * in place; nothing here opens another page.
 *
 * In the address: `firm` (the open one, empty when all are folded, `new` while one
 * is being added), `view`, `add` (the platforms are unfolded; a job limits them)
 * and `connect` (the item of the setup plan whose wizard is open).
 * `platformType`, `status` and `search` come from links on other pages and limit
 * the list to the matching accounts.
 *
 * @module features/firms/components
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, ErrorState, Input, LoadingState, PageLayout } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../../shared/i18n';
import { usePlatforms } from '../../../shared/plugins';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../fulfillment-authority';
import { readSetupReturn } from '../../connections';
import { useDemoMode } from '../../system';
import type { FirmsOverview } from '../api/firms.types';
import { useFirmCopy, type FirmCopy } from '../hooks/use-firm-copy';
import { useFirmActions, useFirmsOverview } from '../hooks/use-firms-overview';
import { useConnectionCheck } from '../hooks/use-connection-check';
import {
  EMPTY_PLAN,
  JOB_OF,
  JOBS,
  NEW_FIRM_PLAN,
  accountsOf,
  activityOf,
  fold,
  isSharedWith,
  missingPlaces,
  tilePlatforms,
  toAccount,
  toFirmView,
  troublesOf,
  undecidedAccounts,
  waitingItems,
  type Account,
  type FirmView,
} from '../lib/firm-view';
import '../firms.css';
import { ArchivedConnections, ArchivedLink } from './archived-connections';
import { cx, reducedMotion, show } from './bits';
import { FirmBody } from './firm-body';
import {
  FirmsPageContext,
  type FirmChange,
  type FirmsPageValue,
  type FirmsView,
} from './firms-page-context';
import { useRepair } from './use-repair';

const SEARCH_FROM = 4;
/** A firm being added. It does not exist until it gets a name. */
const DRAFT: FirmView = {
  id: 'new',
  name: null,
  color: '',
  draft: true,
  skipped: [],
  plan: { ...EMPTY_PLAN, guide: true },
};
const FILTERS = ['platformType', 'status', 'search'] as const;

export function FirmsPage(): ReactElement {
  const overview = useFirmsOverview();
  const { page } = useMessages('firms');
  const list = useMessages('connections').connectionsListPage;
  const { common } = useMessages('ui');
  if (overview.data) return <Firms overview={overview.data} />;
  return (
    <PageLayout title={page.title}>
      {overview.error ? (
        <ErrorState
          title={list.error.title}
          message={describeApiError(overview.error, 'connections')}
          action={<Button onClick={() => void overview.refetch()}>{common.retry}</Button>}
        />
      ) : (
        <LoadingState title={list.loading.title} message={list.loading.message} />
      )}
    </PageLayout>
  );
}

/** What the firm needs, in a few words. Nothing when it simply works. */
function needs(
  { copy, plural, platformName }: FirmCopy,
  firm: FirmView,
  accounts: readonly Account[]
): { text: string; bad: boolean } {
  const own = troublesOf(accountsOf(accounts, firm.id));
  const trouble = own.find(({ account }) => !isSharedWith(account, firm.id)) ?? own[0];
  if (trouble) {
    const { account, kind } = trouble;
    const words = isSharedWith(account, firm.id)
      ? copy.page.needsRepair
      : kind === 'login'
        ? copy.page.needsLogin
        : copy.page.needsData;
    const said = interpolate(words, {
      name: account.name,
      platform: platformName(account.platformType),
    });
    const more = own.length > 1 ? ` ${interpolate(copy.page.andMore, { n: own.length - 1 })}` : '';
    return { text: said + more, bad: true };
  }
  if (firm.draft) return { text: '', bad: false };
  const missing = missingPlaces(firm, accounts);
  if (missing.length > 0) {
    const left = missing.map((place) => copy.places[place].left).join(', ');
    return { text: interpolate(copy.page.missing, { list: left }), bad: false };
  }
  const waiting = waitingItems(firm).length;
  if (waiting > 0) return { text: interpolate(copy.page.toConnect, { n: waiting }), bad: false };
  const open = undecidedAccounts(firm, accounts).length;
  return { text: open > 0 ? plural(open, copy.page.toChoose) : '', bad: false };
}

function Firms({ overview }: { overview: FirmsOverview }): ReactElement {
  const texts = useFirmCopy();
  const { copy, plural, when, firmName, platformName, fault } = texts;
  const listCopy = useMessages('connections').connectionsListPage;
  const location = useLocation();
  const write = useWriteAccess('connections:write', useDemoMode());
  const actions = useFirmActions();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [detailsOf, setDetailsOf] = useState<string>();
  const attention = useOmsAttentionQuery();
  const allPlatforms = usePlatforms();
  const platforms = useMemo(() => tilePlatforms(allPlatforms), [allPlatforms]);

  const drafting =
    overview.firms.length === 0 || (params.get('firm') === DRAFT.id && write.canWrite);
  const firms = useMemo(
    () => [...overview.firms.map(toFirmView), ...(drafting ? [DRAFT] : [])],
    [overview, drafting]
  );
  const accounts = useMemo(() => overview.connections.map(toAccount), [overview]);
  const check = useConnectionCheck(actions.refresh);
  const repair = useRepair({ firms, actions, check });
  const [born, setBorn] = useState<string>();

  /* ---------------------------------------- a link that asks for some accounts */
  const [platformType, status, search] = FILTERS.map((name) => params.get(name) ?? '');
  const archived = status === 'archived';
  const filtered = platformType !== '' || status !== '' || search !== '';
  const matches = useMemo(() => {
    if (!filtered) return null;
    const wanted = fold(search.trim());
    return new Set(
      overview.connections
        .filter(
          (c) =>
            (platformType === '' || c.platformType === platformType) &&
            (status === '' || c.status === status) &&
            fold(`${c.name} ${c.id} ${c.platformType}`).includes(wanted)
        )
        .map((c) => c.id)
    );
  }, [overview, filtered, platformType, status, search]);
  const clearFilters = (): void =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const name of FILTERS) next.delete(name);
      return next;
    });

  /* ---------------------------------------- which firm is open */
  const asked = params.get('firm');
  const openId =
    asked ??
    (matches
      ? firms.find((f) => accountsOf(accounts, f.id).some((a) => matches.has(a.id)))?.id
      : firms.length === 1
        ? firms[0].id
        : undefined);
  const firm = firms.find((f) => f.id === openId);
  const view: FirmsView =
    (params.get('view') ?? (matches ? 'list' : 'map')) === 'list' ? 'list' : 'map';
  const go = (change: Record<string, string | null>, replace = true): void =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        for (const [name, value] of Object.entries(change)) {
          if (value === null) next.delete(name);
          else next.set(name, value);
        }
        return next;
      },
      { replace, preventScrollReset: true }
    );
  const unfold = (change: Record<string, string | null>, replace = false): void => {
    setSelected(undefined);
    setDetailsOf(undefined);
    go({ add: null, connect: null, ...change }, replace);
    requestAnimationFrame(() => show());
  };
  const openFirm = (id: string): void => {
    setSelected(undefined);
    setDetailsOf(undefined);
    setBorn(undefined);
    go({ firm: id, add: null, connect: null });
    scrollTo.current = id;
  };
  // Once the firm has unfolded: before that there may be nothing to scroll to.
  const scrollTo = useRef('');
  useEffect(() => {
    if (!openId || scrollTo.current !== openId) return;
    scrollTo.current = '';
    document
      .querySelector(`[data-f="${openId}"]`)
      ?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }, [openId]);

  /* ---------------------------------------- the order of the firms */
  // Decided when a firm comes or goes, never while somebody works in the list.
  const order = useRef<string[]>([]);
  if (order.current.length !== firms.length || firms.some((f) => !order.current.includes(f.id))) {
    const rank = (f: FirmView): number => {
      const need = needs(texts, f, accounts);
      return f.draft ? -2 : f.plan.guide ? -1 : need.bad ? 0 : need.text ? 1 : 2;
    };
    const today = (f: FirmView): number => activityOf(accountsOf(accounts, f.id)).today;
    order.current = [...firms]
      .sort((a, b) => rank(a) - rank(b) || today(b) - today(a))
      .map((f) => f.id);
  }
  const wanted = fold(query.trim());
  const rows = order.current
    .map((id) => firms.find((f) => f.id === id))
    .filter((f): f is FirmView => f !== undefined)
    .map((f) => {
      const list = accountsOf(accounts, f.id);
      return {
        firm: f,
        need: needs(texts, f, accounts),
        activity: activityOf(list),
        hits: wanted ? list.filter((a) => fold(a.name).includes(wanted)) : [],
      };
    })
    .filter(
      (row) =>
        !wanted ||
        row.firm.id === openId ||
        row.hits.length > 0 ||
        fold(firmName(row.firm)).includes(wanted)
    );

  const elsewhere = troublesOf(accounts).filter(
    ({ account }) => account.firmId === null || account.firmId !== openId
  );
  const sum = activityOf(accounts);
  const description = [
    `${plural(firms.length, copy.page.firms)}.`,
    sum.today > 0 && sum.lastAt
      ? plural(sum.today, copy.page.today, { at: when(sum.lastAt) })
      : sum.lastAt
        ? interpolate(copy.page.lastOrder, { at: when(sum.lastAt) })
        : accounts.length > 0
          ? copy.page.waiting
          : copy.page.start,
  ].join(' ');

  const changeFirm = ({ plan, skipped }: FirmChange): void => {
    if (!firm || firm.draft) return;
    const edit = {
      skippedSteps: [...(skipped ?? firm.skipped)],
      setupPlan: { ...firm.plan, ...plan },
    };
    actions.editFirm(firm.id, edit, write.canWrite);
  };

  const value: FirmsPageValue | null = firm
    ? {
        accounts,
        firms,
        firm,
        list: accountsOf(accounts, firm.id),
        platforms,
        view,
        selected,
        matches,
        canWrite: write.canWrite,
        canAdd: write.visible,
        actions,
        repairing: repair.repairing,
        repairFailed: repair.failed,
        adding: params.has('add') && !firm.draft,
        job: JOBS.find((job) => job === params.get('add')) ?? null,
        setJob: (job) => go({ add: job ?? 'all' }),
        connecting: firm.plan.items.find((item) => item.id === params.get('connect')),
        loginReturn: readSetupReturn(location.state),
        select: setSelected,
        showDetails: setDetailsOf,
        showWay: (id) => {
          go({ view: 'map' });
          setSelected(id);
        },
        add: (place) => {
          if (!firm.plan.guide) {
            unfold({ add: place ? JOB_OF[place] : 'all' });
            return;
          }
          changeFirm({ plan: { step: place ?? 'sales' } });
          unfold({});
        },
        connect: (item) => unfold({ connect: item.id }),
        fold: () => unfold({}, true),
        changeFirm,
        nameFirm: async (name) => {
          const { id } = await actions.createFirm({
            name,
            setupPlan: { ...NEW_FIRM_PLAN, step: 'sales' },
          });
          unfold({ firm: id }, true);
        },
        check,
        born,
        setBorn,
        repair: repair.start,
      }
    : null;

  const filterNames = [
    platformType && platformName(platformType),
    status in listCopy.statusOptions &&
      listCopy.statusOptions[status as keyof typeof listCopy.statusOptions],
    search,
  ].filter(Boolean);

  return (
    <div className="c-page">
      <PageLayout
        title={copy.page.title}
        description={description}
        actions={
          write.canWrite &&
          !drafting &&
          !archived && (
            <Button
              tone="secondary"
              className={firms.length === 1 ? 'f-add1' : undefined}
              onClick={() => openFirm(DRAFT.id)}
            >
              {copy.page.addFirm}
            </Button>
          )
        }
      >
        {elsewhere.length > 0 && !archived && !params.has('add') && !params.has('connect') && (
          <section className="c-bad" aria-labelledby="firms-faults">
            <h3 id="firms-faults">{copy.faults.title}</h3>
            {elsewhere.map((trouble) => {
              const said = fault(trouble, firms, false);
              const busy = repair.repairing === trouble.account.id;
              return (
                <div key={trouble.account.id} className="c-bad__row">
                  <p>
                    <b>{said.title}</b>
                    <span>
                      {repair.failed?.accountId === trouble.account.id
                        ? repair.failed.reason
                        : said.text}
                    </span>
                  </p>
                  {write.canWrite && (
                    <Button tone="secondary" disabled={busy} onClick={() => repair.start(trouble)}>
                      {busy ? copy.faults.waiting : said.fix}
                    </Button>
                  )}
                </div>
              );
            })}
          </section>
        )}
        {filtered && (
          <p className="c-lead">
            {filterNames.join(', ')}{' '}
            <button type="button" className="c-link" onClick={clearFilters}>
              {copy.page.clear}
            </button>
          </p>
        )}
        {archived ? (
          <ArchivedConnections platformType={platformType || undefined} canWrite={write.canWrite} />
        ) : (
          <>
            {matches?.size === 0 && (
              <EmptyState title={listCopy.empty.title} message={listCopy.empty.filtered} />
            )}
            {firms.length >= SEARCH_FROM && (
              <Input
                className="f-find"
                type="search"
                aria-label={copy.page.search}
                placeholder={copy.page.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
            <div className="f-list">
              {rows.map(({ firm: f, need, activity, hits }) => {
                const open = f.id === openId;
                return (
                  <section key={f.id} className={cx('f-item', open && 'is-open')} data-f={f.id}>
                    <button
                      type="button"
                      className="c-firm"
                      aria-expanded={open}
                      onClick={() => openFirm(open ? '' : f.id)}
                    >
                      <span className="c-chev" aria-hidden="true" />
                      <b>
                        {!f.draft
                          ? firmName(f)
                          : firms.length > 1
                            ? copy.page.newFirm
                            : copy.page.yourFirm}
                        {!f.draft && !open && (
                          <i style={{ background: f.color }} aria-hidden="true" />
                        )}
                        {hits.length > 0 && !open && (
                          <small>
                            {hits
                              .slice(0, 3)
                              .map((a) => a.name)
                              .join(', ')}
                            {hits.length > 3 &&
                              ` ${interpolate(copy.page.andMore, { n: hits.length - 3 })}`}
                          </small>
                        )}
                      </b>
                      <span className={cx('c-firm__s', need.bad && 'is-bad')}>
                        {open ? '' : need.text}
                      </span>
                      <span className="c-firm__n">
                        {activity.today > 0 && interpolate(copy.page.nToday, { n: activity.today })}
                      </span>
                      <span className="c-firm__at">
                        {activity.lastAt &&
                          interpolate(copy.page.lastAt, { at: when(activity.lastAt) })}
                      </span>
                    </button>
                    {open && value && (
                      <FirmsPageContext.Provider value={value}>
                        <FirmBody
                          detailsOf={detailsOf}
                          onView={(next) => {
                            setSelected(undefined);
                            go({ view: next });
                          }}
                        />
                      </FirmsPageContext.Provider>
                    )}
                  </section>
                );
              })}
            </div>
            {firms.length === 1 && !drafting && write.canWrite && (
              <button type="button" className="f-more" onClick={() => openFirm(DRAFT.id)}>
                <i aria-hidden="true">+</i>
                <span>
                  <b>{copy.page.addAnother}</b>
                  <small>{copy.page.addAnotherHint}</small>
                </span>
              </button>
            )}
            {rows.length === 0 && wanted && (
              <p className="c-lead">
                {interpolate(copy.page.noMatch, { q: query })}{' '}
                <button type="button" className="c-link" onClick={() => setQuery('')}>
                  {copy.page.clear}
                </button>
              </p>
            )}
            {overview.oms && (
              <p className="r-idle">
                <Link to={`/connections/${overview.oms.id}`}>{overview.oms.name}</Link>
                <OmsAttentionBadges
                  entries={attention.byConnectionId.get(overview.oms.id) ?? []}
                  compact
                />
              </p>
            )}
            {!drafting && <ArchivedLink />}
          </>
        )}
      </PageLayout>
      {repair.panel}
    </div>
  );
}
