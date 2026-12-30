/**
 * Returns List View (#4624 E7)
 *
 * The returns and complaints list on the shared list engine, so it reads and
 * behaves like the orders, products and shipments lists: the shared toolbar
 * (search, Filters, Columns, Views), the built-in views in place of tabs (to
 * do, in dispute, on the way, closed), sortable columns, the same table with
 * its loading skeleton and row transitions, a bulk bar under the ticked rows
 * and the shared pager.
 *
 * A row says what to do next and by when. View, search, channel, sort and page
 * live in the URL, so a filtered list survives a reload and can be shared.
 * Sorting orders the page on screen: `GET /returns` returns newest first.
 *
 * @module apps/web/src/features/returns/components/list
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActiveFilterChips,
  BulkActionBar,
  Button,
  CheckboxCell,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FilterSection,
  ListPagination,
  ListToolbar,
  PageLayout,
  type ActiveFilterChip,
  type DataTableColumn,
} from '@openlinker/ui';
import { useApiClient } from '../../../../app/api/api-client-provider';
import { interpolate, useMessages, usePlural } from '../../../../shared/i18n';
import { formatAmount } from '../../../../shared/format/format-amount';
import { formatDayMonth } from '../../../../shared/format/format-date';
import { useToast } from '../../../../shared/ui/toast-provider';
import { DataTableSkeleton } from '../../../../shared/ui/data-table-skeleton';
import { ListFilters, ListSearch } from '../../../../shared/ui/list-filters-panel';
import { SearchableSelect } from '../../../../shared/ui/searchable-select';
import { describeApiError } from '../../../../shared/api/describe-api-error';
import { useDebouncedValue } from '../../../../shared/hooks/use-debounced-value';
import { useConnectionsQuery } from '../../../connections';
import { useSalesSpaceNames } from '../../../sales-spaces';
import { refundSendTargetOf } from '../../../orders';
import {
  ColumnsPanel,
  EditedBar,
  RepairBanner,
  ViewDialogs,
  ViewsBar,
  useListView,
  type ViewSort,
} from '../../../saved-views';
import { useReturnsQuery } from '../../hooks/use-returns-query';
import { returnsQueryKeys } from '../../api/returns.query-keys';
import type { ReturnListItem, ReturnListTab } from '../../api/returns.types';
import { daysLeft, deriveListDue, deriveListNext, type ListNext } from '../../lib/return-list-row';
import { buildCsv, downloadCsv } from '../../lib/returns-csv';
import { createReturnsListRegistry, isReturnListTab } from '../../lib/returns.list-config';
import { Thumb } from '../receive/receive-shared';
import { RecordReturnDialog } from '../record-return-dialog';
import { ReturnsRulesDialog } from './returns-rules-dialog';

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;
/** A due date this many days away or fewer reads as "za N dni" rather than a date. */
const RELATIVE_DAYS = 7;

/** The page, ordered on screen by the view's sort; rows without the value sort last. */
function sortRows(rows: readonly ReturnListItem[], sort: ViewSort): ReturnListItem[] {
  const value = (r: ReturnListItem): number | null => {
    if (sort.key === 'amount') return r.summary?.amount ?? null;
    if (sort.key === 'due') {
      const due = deriveListDue(r);
      return due ? Date.parse(due.at) : null;
    }
    return Date.parse(r.openedAt ?? r.createdAt);
  };
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * sign;
  });
}

export function ReturnsListView({ canWrite }: { canWrite: boolean }): ReactElement {
  const copy = useMessages('returns').rmaList;
  const plural = usePlural();
  const navigate = useNavigate();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();

  const rawTab = params.get('tab') ?? '';
  const tab: ReturnListTab = isReturnListTab(rawTab) ? rawTab : 'todo';
  const urlSearch = params.get('search') ?? '';
  const space = params.get('salesSpaceId');
  const channel = params.get('sourceConnectionId');
  const offset = Number(params.get('offset') ?? 0) || 0;

  const [searchInput, setSearchInput] = useState(urlSearch);
  const search = useDebouncedValue(searchInput, SEARCH_DEBOUNCE_MS).trim();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [confirmingRefund, setConfirmingRefund] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

  const setParam = (key: string, value: string | null): void => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
        if (key !== 'offset') next.delete('offset');
        // The channel belonged to the space that was picked before.
        if (key === 'salesSpaceId') next.delete('sourceConnectionId');
        return next;
      },
      { replace: true }
    );
    setPicked({});
  };

  const list = useReturnsQuery(
    {
      tab,
      ...(search ? { search } : {}),
      ...(space ? { salesSpaceId: space } : {}),
      ...(channel ? { sourceConnectionId: channel } : {}),
    },
    { limit: PAGE_SIZE, offset },
    true,
    true
  );
  const connections = useConnectionsQuery();
  const spaces = useSalesSpaceNames();
  const channels = (connections.data ?? []).filter((c) =>
    c.enabledCapabilities.includes('OrderSource')
  );

  const registry = useMemo(() => {
    const channelName = (id: string): string =>
      connections.data?.find((c) => c.id === id)?.name ?? '';
    return createReturnsListRegistry({
      labels: {
        return: copy.col.return,
        returnFields: copy.returnFields,
        next: copy.col.next,
        amount: copy.col.amount,
        due: copy.col.due,
        channel: copy.col.channel,
        kind: copy.col.kind,
        opened: copy.col.opened,
      },
      sorts: copy.sorts,
      viewNames: copy.tabs,
      cells: {
        return: (r) => <ReturnCell r={r} channel={channelName(r.sourceConnectionId)} />,
        next: (r) => <NextStep r={r} />,
        amount: (r) =>
          r.summary?.amount !== null && r.summary?.amount !== undefined ? (
            <span className="rv-strong">
              {formatAmount(r.summary.amount, r.summary.currency ?? 'PLN')}
            </span>
          ) : null,
        due: (r) => <Due r={r} />,
        channel: (r) => channelName(r.sourceConnectionId),
        kind: (r) => copy.kind[r.kind ?? 'return'],
        opened: (r) => formatDayMonth(r.openedAt ?? r.createdAt),
      },
    });
  }, [copy, connections.data]);
  const counts = list.data?.tabCounts ?? undefined;
  const view = useListView<ReturnListItem>({ registry, pageTitle: copy.title, counts });

  const channelName = (id: string): string =>
    connections.data?.find((c) => c.id === id)?.name ?? '';
  const nextText = (next: ListNext): string =>
    next.kind === 'finish-receiving'
      ? interpolate(copy.next['finish-receiving'], { n: next.count ?? 0 })
      : copy.next[next.kind];
  const dueText = (at: string): string => {
    const days = daysLeft(at);
    if (days === 0) return copy.due.today;
    return days <= RELATIVE_DAYS ? plural(days, copy.due.inDays, { n: days }) : formatDayMonth(at);
  };

  const rows = useMemo(() => sortRows(list.data?.items ?? [], view.sort), [list.data, view.sort]);
  const chosen = rows.filter((r) => picked[r.id]);
  // Only rows whose next step is the refund and whose amount is known; the button counts these, not every ticked row.
  const owed = chosen.filter(
    (r) =>
      deriveListNext(r).kind === 'refund' &&
      r.summary?.amount !== null &&
      r.summary?.amount !== undefined
  );
  const selectState = chosen.length === 0 ? 'none' : chosen.length === rows.length ? 'all' : 'some';

  const selectCell = (r: ReturnListItem): ReactElement => (
    <CheckboxCell
      state={picked[r.id] ? 'all' : 'none'}
      ariaLabel={interpolate(copy.selectRow, { id: (r.summary?.number ?? r.id).replace(/^#/, '') })}
      onToggle={() => setPicked({ ...picked, [r.id]: !picked[r.id] })}
    />
  );
  const selectColumn: DataTableColumn<ReturnListItem> = {
    id: 'select',
    width: '2.75rem',
    header: (
      <CheckboxCell
        state={selectState}
        ariaLabel={copy.selectAll}
        onToggle={() =>
          setPicked(selectState === 'all' ? {} : Object.fromEntries(rows.map((r) => [r.id, true])))
        }
      />
    ),
    cell: selectCell,
  };
  const columns = [selectColumn, ...view.toColumns()];

  const clearFilters = (): void => {
    setSearchInput('');
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const key of ['search', 'salesSpaceId', 'sourceConnectionId', 'offset']) next.delete(key);
        return next;
      },
      { replace: true }
    );
  };
  const filtered = search !== '' || space !== null || channel !== null;

  const chips: ActiveFilterChip[] = [];
  const pickedSpace =
    space === null
      ? undefined
      : (spaces.find((s) => s.id === space)?.name ?? copy.unknownSalesSpace);
  if (pickedSpace !== undefined) {
    chips.push({
      key: 'space',
      label: copy.salesSpaceLabel,
      value: pickedSpace,
      valueText: pickedSpace,
      onRemove: () => setParam('salesSpaceId', null),
    });
  }
  const pickedChannel = channels.find((c) => c.id === channel)?.name;
  if (channel !== null && pickedChannel !== undefined) {
    chips.push({
      key: 'channel',
      label: copy.channelLabel,
      value: pickedChannel,
      valueText: pickedChannel,
      onRemove: () => setParam('sourceConnectionId', null),
    });
  }

  async function refundSelected(): Promise<void> {
    setRefunding(true);
    let done = 0;
    const failures: { row: ReturnListItem; error: unknown }[] = [];
    for (const row of owed) {
      try {
        await api.returns.confirmRefund(row.id, {
          amount: (row.summary?.amount ?? 0).toFixed(2),
          currency: row.summary?.currency ?? 'PLN',
          reason: 'withdrawal',
        });
        done += 1;
      } catch (error) {
        failures.push({ row, error });
      }
    }
    setRefunding(false);
    setConfirmingRefund(false);
    setPicked({});
    void queryClient.invalidateQueries({ queryKey: returnsQueryKeys.all });
    const first = failures[0];
    showToast({
      tone: first === undefined ? 'success' : 'warning',
      description:
        interpolate(copy.bulk.result, { done, total: owed.length }) +
        (first === undefined
          ? ''
          : ' ' +
            interpolate(copy.bulk.failed, {
              number: (first.row.summary?.number ?? first.row.id).replace(/^#/, ''),
              message: describeApiError(first.error, 'returns'),
            })),
    });
  }

  /** Per-currency totals, so a mixed batch never adds zloty to euro. */
  const owedTotals = (): string => {
    const sums = new Map<string, number>();
    for (const r of owed) {
      const currency = r.summary?.currency ?? 'PLN';
      sums.set(currency, (sums.get(currency) ?? 0) + (r.summary?.amount ?? 0));
    }
    return [...sums].map(([currency, sum]) => formatAmount(sum, currency)).join(', ');
  };
  const owedChannels = [...new Set(owed.map((r) => r.sourceConnectionId))];

  function exportSelected(): void {
    const header = [
      copy.csv.number,
      copy.csv.product,
      copy.csv.buyer,
      copy.csv.channel,
      copy.csv.next,
      copy.csv.amount,
      copy.csv.currency,
      copy.csv.due,
    ];
    const body = chosen.map((r) => {
      const due = deriveListDue(r);
      return [
        r.summary?.number ?? r.id,
        r.summary?.product ?? null,
        r.summary?.buyer ?? null,
        channelName(r.sourceConnectionId),
        nextText(deriveListNext(r)),
        r.summary?.amount ?? null,
        r.summary?.currency ?? null,
        due ? due.at.slice(0, 10) : null,
      ];
    });
    downloadCsv(buildCsv(header, body), copy.csv.filename);
  }

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      actions={
        <span className="rv-page-actions" data-tour="returns-actions">
          <Button tone="ghost" className="button--sm" onClick={() => setRulesOpen(true)}>
            {copy.rules}
          </Button>
          <Link className="button button--ghost button--sm" to="/returns/report">
            {copy.report}
          </Link>
          {canWrite ? (
            <Button tone="secondary" className="button--sm" onClick={() => setCreating(true)}>
              {copy.newReturn}
            </Button>
          ) : null}
          <Button className="button--sm" onClick={() => void navigate('/returns/receive')}>
            {copy.receive}
          </Button>
        </span>
      }
    >
      <div className="list-filters" data-tour="returns-views">
        <ListToolbar
          search={
            <ListSearch
              label={copy.searchLabel}
              placeholder={copy.searchPlaceholder}
              value={searchInput}
              onChange={(value) => {
                setSearchInput(value);
                setParam('search', value.trim() || null);
              }}
              shortcut="/"
            />
          }
          filters={
            <ListFilters activeCount={chips.length} onClearAll={clearFilters}>
              {spaces.length > 1 || space !== null ? (
                <FilterSection
                  title={copy.salesSpaceLabel}
                  summary={pickedSpace ?? copy.allSalesSpaces}
                  active={space !== null}
                  defaultOpen
                >
                  <SearchableSelect
                    aria-label={copy.salesSpaceLabel}
                    value={space ?? ''}
                    onChange={(e) => setParam('salesSpaceId', e.target.value)}
                  >
                    <option value="">{copy.allSalesSpaces}</option>
                    {spaces.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </SearchableSelect>
                </FilterSection>
              ) : null}
              <FilterSection
                title={copy.channelLabel}
                summary={pickedChannel ?? copy.allChannels}
                active={channel !== null}
                defaultOpen
              >
                <SearchableSelect
                  aria-label={copy.channelLabel}
                  value={channel ?? ''}
                  onChange={(e) => setParam('sourceConnectionId', e.target.value)}
                >
                  <option value="">{copy.allChannels}</option>
                  {channels
                    .filter((c) => space === null || c.salesSpaceId === space)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </SearchableSelect>
              </FilterSection>
            </ListFilters>
          }
          columns={<ColumnsPanel {...view.columnsPanel} />}
          views={<ViewsBar {...view.viewsBar} />}
        />
        <ActiveFilterChips
          chips={chips}
          onClearAll={clearFilters}
          onEmptyFocus={() => undefined}
          clearAllLabel={copy.clearFilters}
        />
      </div>
      {view.editedBar ? (
        <div className="sv-applied">
          <EditedBar {...view.editedBar} />
        </div>
      ) : null}
      {view.repairBanner ? <RepairBanner {...view.repairBanner} /> : null}
      <ViewDialogs {...view.dialogs} />

      {list.isPending ? (
        <DataTableSkeleton columns={columns} label={copy.loading} />
      ) : list.isError ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(list.error, 'returns')}
          action={<Button onClick={() => void list.refetch()}>{copy.retry}</Button>}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          liveRegion="off"
          title={filtered ? copy.noResultTitle : copy.emptyHeading}
          message={filtered ? copy.emptyFiltered : copy.emptyByTab[tab]}
          action={
            filtered ? <Button onClick={clearFilters}>{copy.clearFilters}</Button> : undefined
          }
        />
      ) : (
        <>
          <DataTable
            caption={copy.caption}
            className="returns-table list-table--fixed"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            stickyLeftColumns={2}
            onRowClick={(r) => void navigate(`/returns/${encodeURIComponent(r.id)}`)}
            cardView={{
              select: selectCell,
              title: (r) => <ReturnCell r={r} channel={channelName(r.sourceConnectionId)} />,
              meta: (r) => <NextStep r={r} />,
              summary: (r) => {
                const due = deriveListDue(r);
                return due ? dueText(due.at) : null;
              },
            }}
            footer={
              chosen.length > 0 ? (
                <BulkActionBar
                  count={chosen.length}
                  selectedLabel={copy.bulk.selectedPlural}
                  actions={
                    <>
                      <Button tone="ghost" onClick={() => setPicked({})}>
                        {copy.bulk.clear}
                      </Button>
                      <Button tone="secondary" onClick={exportSelected}>
                        {copy.bulk.csv}
                      </Button>
                      {canWrite ? (
                        owed.length > 0 ? (
                          <Button disabled={refunding} onClick={() => setConfirmingRefund(true)}>
                            {interpolate(copy.bulk.refund, { n: owed.length })}
                          </Button>
                        ) : null
                      ) : null}
                    </>
                  }
                />
              ) : undefined
            }
          />
          <ListPagination
            offset={offset}
            limit={PAGE_SIZE}
            rowCount={rows.length}
            total={list.data?.total ?? null}
            totalState="known"
            showTotalLoader={false}
            onOffsetChange={(next) => setParam('offset', next === 0 ? null : String(next))}
          />
        </>
      )}
      <ConfirmDialog
        open={confirmingRefund}
        onOpenChange={(open) => {
          if (!refunding) setConfirmingRefund(open);
        }}
        title={copy.bulk.confirm.title}
        description={copy.bulk.confirm.lead}
        body={
          <>
            <ul>
              {owed.map((r) => (
                <li key={r.id}>
                  <span className="rv-mono">#{(r.summary?.number ?? r.id).replace(/^#/, '')}</span>
                  {r.summary?.buyer ? <span> · {r.summary.buyer}</span> : null}
                  <b> · {formatAmount(r.summary?.amount ?? 0, r.summary?.currency ?? 'PLN')}</b>
                </li>
              ))}
            </ul>
            <p>
              <b>{interpolate(copy.bulk.confirm.total, { amounts: owedTotals() })}</b>
            </p>
            {owedChannels.map((id) => {
              const connection = connections.data?.find((c) => c.id === id);
              const name = connection?.name ?? '';
              return (
                <p key={id} className="rv-hint">
                  {interpolate(
                    refundSendTargetOf(connection) !== null
                      ? copy.bulk.confirm.channelSends
                      : copy.bulk.confirm.recordOnly,
                    { channel: name }
                  )}
                </p>
              );
            })}
            <p className="rv-hint">{copy.bulk.confirm.noCorrections}</p>
          </>
        }
        confirmLabel={refunding ? copy.bulk.confirm.sending : copy.bulk.confirm.submit}
        isConfirming={refunding}
        onConfirm={() => void refundSelected()}
      />
      <ReturnsRulesDialog
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        canWrite={canWrite}
      />
      {canWrite ? (
        <RecordReturnDialog
          open={creating}
          onOpenChange={setCreating}
          onRecorded={(id) => {
            setCreating(false);
            void queryClient.invalidateQueries({ queryKey: returnsQueryKeys.all });
            void navigate(`/returns/${encodeURIComponent(id)}`);
          }}
        />
      ) : null}
    </PageLayout>
  );
}

/** The row's identity: the product with its photo, then number, buyer and channel. */
function ReturnCell({ r, channel }: { r: ReturnListItem; channel: string }): ReactElement {
  const copy = useMessages('returns').rmaList;
  const s = r.summary;
  // A channel's own reference may already carry the '#' the row prints.
  const number = (s?.number ?? r.id).replace(/^#/, '');
  return (
    <span className="rv-who">
      <Thumb src={s?.imageUrl ?? null} />
      <span className="rv-who__text">
        <b title={s?.product ?? undefined}>
          {s?.product ?? copy.noProduct}
          {s && s.more > 0 ? <span className="rv-muted"> +{s.more}</span> : null}
        </b>
        <small>
          <span className="rv-mono">#{number}</span>
          {s?.buyer ? <span>{s.buyer}</span> : null}
          {channel ? <span>{channel}</span> : null}
          {r.kind === 'complaint' ? <span>{copy.complaintMark}</span> : null}
        </small>
      </span>
    </span>
  );
}

function NextStep({ r }: { r: ReturnListItem }): ReactElement {
  const copy = useMessages('returns').rmaList;
  const next = deriveListNext(r);
  const text =
    next.kind === 'finish-receiving'
      ? interpolate(copy.next['finish-receiving'], { n: next.count ?? 0 })
      : copy.next[next.kind];
  return <span className={`rv-next rv-next--${next.tone}`}>{text}</span>;
}

function Due({ r }: { r: ReturnListItem }): ReactElement {
  const copy = useMessages('returns').rmaList;
  const plural = usePlural();
  const due = deriveListDue(r);
  if (!due) return <span className="rv-muted">{copy.due.none}</span>;
  const days = daysLeft(due.at);
  const text =
    days === 0
      ? copy.due.today
      : days <= RELATIVE_DAYS
        ? plural(days, copy.due.inDays, { n: days })
        : formatDayMonth(due.at);
  return (
    <span className={`rv-when rv-when--${due.tone}`}>
      {text}
      {due.after === 'deemed-accepted' ? (
        <small className="rv-after">{copy.due.afterAccepted}</small>
      ) : null}
    </span>
  );
}
