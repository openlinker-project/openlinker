/**
 * Connections Page
 *
 * `/connections`: every sales space with the way its orders go. An open sales space unfolds
 * in place and gives the page its name; nothing here opens another page.
 *
 * In the address: `space` (the open one, empty when all are folded, `new` while one
 * is being added), `view`, `add` (the platforms are unfolded; a job limits them)
 * and `connect` (the item of the setup plan whose wizard is open).
 * `platformType`, `status` and `search` come from links on other pages and limit
 * the list to the matching accounts; `q` is what is typed into the search over the
 * sales spaces. The parts come from their own files, not from the barrel of the feature:
 * the shell reads that one, and the map must stay out of the first download.
 *
 * @module pages/connections
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Button,
  EditIcon,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageLayout,
  SegmentedControl,
} from '@openlinker/ui';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useWriteAccess } from '../../shared/auth/use-permission';
import { interpolate, useMessages } from '../../shared/i18n';
import { usePlatforms } from '../../shared/plugins';
import { readSetupReturn } from '../../features/connections';
import { useDemoMode } from '../../features/system';
import type { SalesSpacesOverview } from '../../features/sales-spaces/api/sales-spaces.types';
import { useSalesSpaceCopy } from '../../features/sales-spaces/hooks/use-sales-space-copy';
import { useSalesSpacesGuide } from '../../features/sales-spaces/hooks/use-sales-spaces-guide';
import { PageGuide } from '../../shared/ui/guide-drawer';
import { useSalesSpaceRows } from '../../features/sales-spaces/hooks/use-sales-space-rows';
import {
  useSalesSpaceActions,
  useSalesSpacesOverview,
} from '../../features/sales-spaces/hooks/use-sales-spaces-overview';
import { useConnectionCheck } from '../../features/sales-spaces/hooks/use-connection-check';
import {
  EMPTY_PLAN,
  JOB_OF,
  JOBS,
  NEW_SALES_SPACE_PLAN,
  accountsOf,
  activityOf,
  fold,
  tilePlatforms,
  toAccount,
  toSalesSpaceView,
  troublesOf,
  type SalesSpaceView,
} from '../../features/sales-spaces/lib/sales-space-view';
import {
  ArchivedConnections,
  ConnectionLinks,
} from '../../features/sales-spaces/components/archived-connections';
import { reducedMotion, show } from '../../features/sales-spaces/components/bits';
import { Faults } from '../../features/sales-spaces/components/faults';
import {
  SalesSpaceBody,
  SalesSpaceSettings,
} from '../../features/sales-spaces/components/sales-space-body';
import {
  SalesSpaceHead,
  SalesSpaceRow,
} from '../../features/sales-spaces/components/sales-space-row';
import {
  SalesSpacesPageContext,
  type SalesSpaceChange,
  type SalesSpacesPageValue,
  type SalesSpacesView,
} from '../../features/sales-spaces/components/sales-spaces-page-context';
import { useRepair } from '../../features/sales-spaces/components/use-repair';

const SEARCH_FROM = 4;
/** Every sales space folded. */
const ALL_SALES_SPACES = '/connections?space=';
/** A sales space being added. It does not exist until it gets a name. */
const DRAFT: SalesSpaceView = {
  id: 'new',
  name: null,
  color: '',
  draft: true,
  skipped: [],
  plan: { ...EMPTY_PLAN, guide: true },
};
const FILTERS = ['platformType', 'status', 'search'] as const;

export function ConnectionsPage(): ReactElement {
  const overview = useSalesSpacesOverview();
  const { page } = useMessages('sales-spaces');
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

function Connections({ overview }: { overview: SalesSpacesOverview }): ReactElement {
  const { copy, format, plural, when, platformName, salesSpaceName } = useSalesSpaceCopy();
  const listCopy = useMessages('connections').connectionsListPage;
  const guide = useSalesSpacesGuide();
  const location = useLocation();
  const write = useWriteAccess('connections:write', useDemoMode());
  const actions = useSalesSpaceActions();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string>();
  const [detailsOf, setDetailsOf] = useState<string>();
  /** The sales space whose name and colour are unfolded. */
  const [settingsOf, setSettingsOf] = useState<string>();
  const settingsId = useId();
  const allPlatforms = usePlatforms();
  const platforms = useMemo(() => tilePlatforms(allPlatforms), [allPlatforms]);

  const drafting =
    overview.salesSpaces.length === 0 || (params.get('space') === DRAFT.id && write.canWrite);
  const salesSpaces = useMemo(
    () => [...overview.salesSpaces.map(toSalesSpaceView), ...(drafting ? [DRAFT] : [])],
    [overview, drafting]
  );
  const accounts = useMemo(() => overview.connections.map(toAccount), [overview]);
  const check = useConnectionCheck(actions.refresh);
  const repair = useRepair({ salesSpaces, actions, check });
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

  /* ---------------------------------------- which sales space is open */
  const inAddress = params.get('space');
  // A link that cannot know an id, as the guide's: the space the connections started in.
  const asked =
    inAddress === 'default'
      ? (overview.salesSpaces.find((f) => f.isDefault) ?? overview.salesSpaces[0])?.id
      : inAddress;
  const openId =
    asked ??
    (matches
      ? salesSpaces.find((f) => accountsOf(accounts, f.id).some((a) => matches.has(a.id)))?.id
      : salesSpaces.length === 1
        ? salesSpaces[0].id
        : undefined);
  const salesSpace = salesSpaces.find((f) => f.id === openId);
  const view: SalesSpacesView =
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
  const openSalesSpace = (id: string): void => {
    setSelected(undefined);
    setDetailsOf(undefined);
    setBorn(undefined);
    // A link that asks to add a connection still asks once its space is chosen.
    go({
      space: id,
      add: openId === undefined && id !== DRAFT.id ? params.get('add') : null,
      connect: null,
    });
    scrollTo.current = id;
  };
  // Once the sales space has unfolded: before that there may be nothing to scroll to.
  const scrollTo = useRef('');
  useEffect(() => {
    if (!openId || scrollTo.current !== openId) return;
    scrollTo.current = '';
    document
      .querySelector(`[data-f="${openId}"]`)
      ?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }, [openId]);

  /* ---------------------------------------- the search over the sales spaces */
  const canSearch = salesSpaces.length >= SEARCH_FROM;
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
  // An open sales space stands alone; the arrow on top leads back to all of them.
  const rows = useSalesSpaceRows(salesSpaces, accounts, query, openId).filter(
    (row) => salesSpace === undefined || row.salesSpace.id === salesSpace.id
  );

  const showsSettings = openId !== undefined && settingsOf === openId && write.canWrite;
  // Inside a sales space only its own faults are said; the rest waits on the page of all of them.
  const faults = salesSpace ? [] : troublesOf(accounts);
  const named = salesSpace !== undefined && !salesSpace.draft;
  const several = overview.salesSpaces.length > 1;
  const sum = activityOf(named ? accountsOf(accounts, salesSpace.id) : accounts);
  const orders =
    sum.today > 0 && sum.lastAt
      ? plural(sum.today, copy.page.today, { at: when(sum.lastAt) })
      : sum.lastAt
        ? interpolate(copy.page.lastOrder, { at: when(sum.lastAt) })
        : accounts.length > 0
          ? copy.page.waiting
          : copy.page.start;
  const description = named
    ? orders
    : !salesSpace && params.has('add') && write.visible
      ? copy.page.addWhere
      : interpolate(copy.page.summary, {
          salesSpaces: plural(overview.salesSpaces.length, copy.page.salesSpaces),
          orders,
        });

  const changeSalesSpace = ({ plan, skipped }: SalesSpaceChange): void => {
    if (!salesSpace || salesSpace.draft) return;
    const edit = {
      skippedSteps: [...(skipped ?? salesSpace.skipped)],
      setupPlan: { ...salesSpace.plan, ...plan },
    };
    actions.editSalesSpace(salesSpace.id, edit, write.canWrite);
  };

  const value: SalesSpacesPageValue | null = salesSpace
    ? {
        accounts,
        salesSpaces,
        salesSpace,
        list: accountsOf(accounts, salesSpace.id),
        platforms,
        view,
        selected,
        matches,
        canWrite: write.canWrite,
        canAdd: write.visible,
        actions,
        repairing: repair.repairing,
        repairFailed: repair.failed,
        adding: params.has('add') && write.visible && !salesSpace.draft,
        job: JOBS.find((job) => job === params.get('add')) ?? null,
        setJob: (job) => go({ add: job ?? 'all' }),
        connecting: salesSpace.plan.items.find((item) => item.id === params.get('connect')),
        loginReturn: readSetupReturn(location.state),
        select: setSelected,
        showDetails: setDetailsOf,
        showWay: (id) => {
          go({ view: 'map' });
          setSelected(id);
          setDetailsOf(id);
        },
        add: (place) => {
          if (!salesSpace.plan.guide) {
            unfold({ add: place ? JOB_OF[place] : 'all' });
            return;
          }
          changeSalesSpace({ plan: { step: place ?? 'sales' } });
          unfold({});
        },
        connect: (item) => unfold({ connect: item.id }),
        fold: () => unfold({}, true),
        changeSalesSpace,
        nameSalesSpace: async (name) => {
          const { id } = await actions.createSalesSpace({
            name,
            setupPlan: { ...NEW_SALES_SPACE_PLAN, step: 'sales' },
          });
          unfold({ space: id }, true);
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

  if (archived) return <ArchivedConnections canWrite={write.canWrite} />;

  return (
    <PageGuide {...guide}>
      <div className="c-page">
        <PageLayout
          backTo={
            salesSpace && overview.salesSpaces.length > 0
              ? { to: ALL_SALES_SPACES, label: copy.page.allSalesSpaces }
              : undefined
          }
          title={
            named && (several || salesSpace.name !== null) ? (
              <span className="f-title">
                <i style={{ background: salesSpace.color }} aria-hidden="true" />
                {salesSpaceName(salesSpace)}
              </span>
            ) : drafting && overview.salesSpaces.length > 0 ? (
              copy.page.newSalesSpace
            ) : (
              copy.page.title
            )
          }
          description={overview.salesSpaces.length > 0 ? description : copy.page.start}
          actions={
            named && value ? (
              <div className="f-acts">
                <SegmentedControl
                  tone="quiet"
                  aria-label={copy.page.view}
                  value={view}
                  onChange={(next) => {
                    setSelected(undefined);
                    go({ view: next });
                  }}
                  options={[
                    { value: 'map', label: copy.page.map },
                    { value: 'list', label: copy.page.list },
                  ]}
                />
                {write.canWrite && (
                  <Button
                    tone="secondary"
                    className="f-edit"
                    aria-expanded={showsSettings}
                    aria-controls={showsSettings ? settingsId : undefined}
                    onClick={() => setSettingsOf(showsSettings ? undefined : salesSpace.id)}
                  >
                    <EditIcon />
                    <span>{copy.page.settings}</span>
                  </Button>
                )}
                {value.list.length > 0 && value.canAdd && (
                  <Button
                    tone={salesSpace.plan.guide ? 'secondary' : 'primary'}
                    onClick={() => value.add(null)}
                  >
                    {copy.page.addConnection}
                  </Button>
                )}
              </div>
            ) : null
          }
        >
          {showsSettings && value && (
            <div className="f-settings" id={settingsId}>
              <SalesSpacesPageContext.Provider value={value}>
                <SalesSpaceSettings />
              </SalesSpacesPageContext.Provider>
            </div>
          )}
          {faults.length > 0 && !params.has('add') && (
            <Faults
              troubles={faults}
              salesSpaces={salesSpaces}
              repair={repair}
              canWrite={write.canWrite}
            />
          )}
          {filtered && (
            <p className="c-lead">
              {format.list(filterNames)}{' '}
              <button type="button" className="c-link" onClick={clearFilters}>
                {copy.page.clear}
              </button>
            </p>
          )}
          {matches?.size === 0 && (
            <EmptyState title={listCopy.empty.title} message={listCopy.empty.filtered} />
          )}
          {canSearch && !salesSpace && (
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
          {!salesSpace && salesSpaces.length > 0 && (
            <div className="f-listhead">
              <h3 className="f-heading">{copy.page.listTitle}</h3>
              {/* With one space the row under the list offers another. */}
              {write.canWrite && !drafting && salesSpaces.length > 1 && (
                <Button tone="secondary" onClick={() => openSalesSpace(DRAFT.id)}>
                  {copy.page.addSalesSpace}
                </Button>
              )}
            </div>
          )}
          <div className={salesSpace ? 'f-list' : 'f-list s-table'} data-tour="spaces-list">
            {!salesSpace && rows.length > 0 && <SalesSpaceHead />}
            {rows.map((row) => {
              const open = row.salesSpace.id === openId;
              return (
                <SalesSpaceRow
                  key={row.salesSpace.id}
                  row={row}
                  open={open}
                  onOpen={() => openSalesSpace(row.salesSpace.id)}
                >
                  {open && value && (
                    <SalesSpacesPageContext.Provider value={value}>
                      <SalesSpaceBody detailsOf={detailsOf} />
                    </SalesSpacesPageContext.Provider>
                  )}
                </SalesSpaceRow>
              );
            })}
          </div>
          {salesSpaces.length === 1 && !drafting && write.canWrite && (
            <button type="button" className="f-more" onClick={() => openSalesSpace(DRAFT.id)}>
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
          {!drafting && <ConnectionLinks />}
        </PageLayout>
        {repair.panel}
      </div>
    </PageGuide>
  );
}
