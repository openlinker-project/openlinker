/**
 * Connections Page
 *
 * `/connections`: every firm with the way its orders go. An open firm unfolds
 * in place; nothing here opens another page.
 *
 * In the address: `firm` (the open one, empty when all are folded, `new` while one
 * is being added), `view`, `add` (the platforms are unfolded; a job limits them)
 * and `connect` (the item of the setup plan whose wizard is open).
 * `platformType`, `status` and `search` come from links on other pages and limit
 * the list to the matching accounts; `q` is what is typed into the search over the
 * firms. The parts come from their own files, not from the barrel of the feature:
 * the shell reads that one, and the map must stay out of the first download.
 *
 * @module pages/connections
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Button, EmptyState, ErrorState, Input, LoadingState, PageLayout } from '@openlinker/ui';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import { OmsAttentionBadges, useOmsAttentionQuery } from '../../features/fulfillment-authority';
import { readSetupReturn } from '../../features/connections';
import { useDemoMode } from '../../features/system';
import type { FirmsOverview } from '../../features/firms/api/firms.types';
import { useFirmCopy } from '../../features/firms/hooks/use-firm-copy';
import { useFirmRows } from '../../features/firms/hooks/use-firm-rows';
import { useFirmActions, useFirmsOverview } from '../../features/firms/hooks/use-firms-overview';
import { useConnectionCheck } from '../../features/firms/hooks/use-connection-check';
import {
  EMPTY_PLAN,
  JOB_OF,
  JOBS,
  NEW_FIRM_PLAN,
  accountsOf,
  activityOf,
  fold,
  tilePlatforms,
  toAccount,
  toFirmView,
  troublesOf,
  type FirmView,
} from '../../features/firms/lib/firm-view';
import {
  ArchivedConnections,
  ArchivedLink,
} from '../../features/firms/components/archived-connections';
import { reducedMotion, show } from '../../features/firms/components/bits';
import { Faults } from '../../features/firms/components/faults';
import { FirmBody } from '../../features/firms/components/firm-body';
import { FirmRow } from '../../features/firms/components/firm-row';
import {
  FirmsPageContext,
  type FirmChange,
  type FirmsPageValue,
  type FirmsView,
} from '../../features/firms/components/firms-page-context';
import { useRepair } from '../../features/firms/components/use-repair';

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

export function ConnectionsPage(): ReactElement {
  const overview = useFirmsOverview();
  const { page } = useMessages('firms');
  const list = useMessages('connections').connectionsListPage;
  const { common } = useMessages('ui');
  if (overview.data) return <Connections overview={overview.data} />;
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

function Connections({ overview }: { overview: FirmsOverview }): ReactElement {
  const { copy, format, plural, when, platformName } = useFirmCopy();
  const listCopy = useMessages('connections').connectionsListPage;
  const location = useLocation();
  const write = useWriteAccess('connections:write', useDemoMode());
  const actions = useFirmActions();
  const [params, setParams] = useSearchParams();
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

  /* ---------------------------------------- the search over the firms */
  const canSearch = firms.length >= SEARCH_FROM;
  const asksFor = params.get('q') ?? '';
  // The router commits an address in a transition, too late for a field that is being typed in.
  const [typed, setTyped] = useState(asksFor);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== field.current) setTyped(asksFor);
  }, [asksFor]);
  const query = canSearch ? typed : '';
  const find = (text: string): void => {
    setTyped(text);
    go({ q: text || null });
  };
  const rows = useFirmRows(firms, accounts, query, openId);

  const elsewhere = troublesOf(accounts).filter(
    ({ account }) => account.firmId === null || account.firmId !== openId
  );
  const sum = activityOf(accounts);
  const orders =
    sum.today > 0 && sum.lastAt
      ? plural(sum.today, copy.page.today, { at: when(sum.lastAt) })
      : sum.lastAt
        ? interpolate(copy.page.lastOrder, { at: when(sum.lastAt) })
        : accounts.length > 0
          ? copy.page.waiting
          : copy.page.start;
  const description = interpolate(copy.page.summary, {
    firms: plural(firms.length, copy.page.firms),
    orders,
  });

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
  ].filter((name): name is string => Boolean(name));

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
          <Faults troubles={elsewhere} firms={firms} repair={repair} canWrite={write.canWrite} />
        )}
        {filtered && (
          <p className="c-lead">
            {format.list(filterNames)}{' '}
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
            {canSearch && (
              <Input
                ref={field}
                className="f-find"
                type="search"
                aria-label={copy.page.search}
                placeholder={copy.page.search}
                value={query}
                onChange={(event) => find(event.target.value)}
              />
            )}
            <div className="f-list">
              {rows.map((row) => {
                const open = row.firm.id === openId;
                return (
                  <FirmRow
                    key={row.firm.id}
                    row={row}
                    open={open}
                    only={firms.length === 1}
                    onToggle={() => openFirm(open ? '' : row.firm.id)}
                  >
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
                  </FirmRow>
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
            {rows.length === 0 && query.trim() && (
              <p className="c-lead">
                {interpolate(copy.page.noMatch, { q: query })}{' '}
                <button type="button" className="c-link" onClick={() => find('')}>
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
