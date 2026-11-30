/**
 * Connection health list (#4016).
 *
 * One row per connection on the shared `DataTable`, so the panel reads like
 * every other list in the app: 36 px rows, fixed column widths (switching a tab
 * or a page never resizes a column) and sortable headers. The connection is the
 * shared `ConnectionChip`, name first, with the platform sliding out on hover.
 *
 * A long list (an install with hundreds of connections) gets the list-page
 * toolbar the Orders and Products pages use: `StatusTabs` for the health axis,
 * opening on "Needs attention" so the panel leads with what is broken, a search
 * box and a pager under the table. A short list shows every connection and
 * none of that chrome.
 *
 * @module pages/insights
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { ConnectionChip, readConnectionEnvironment } from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import { usePlatforms } from '../../shared/plugins';
import { DataTable, type DataTableColumn, type DataTableSort } from '../../shared/ui/data-table';
import { Input } from '../../shared/ui/input';
import { ListPagination } from '../../shared/ui/list-pagination';
import { StatusBadge } from '../../shared/ui/status-badge';
import { StatusTabs, type StatusTab } from '../../shared/ui/status-tabs';
import { renderRich, useFormat, useMessages, usePlural } from '../../shared/i18n';
import {
  CONNECTION_STATUS_LABEL_KEY,
  bucketOf,
  describeConnectionHealth,
  sortConnectionHealthRows,
  summarizeConnectionHealth,
  type ConnectionHealthBucket,
  type ConnectionHealthRow,
} from './connection-health';

/** Past this many connections the table gets tabs, a search box and pages. */
const HEALTH_PAGE_SIZE = 12;
/** Up to this many connections the strip draws one segment each; past it, a proportional bar. */
const HEALTH_DOT_STRIP_MAX = 40;

/** The status badge reports the connection's own status; failed jobs have their own column. */
const STATUS_TONE: Record<
  ConnectionHealthRow['connection']['status'],
  'error' | 'success' | 'neutral'
> = {
  active: 'success',
  error: 'error',
  needs_reauth: 'error',
  disabled: 'neutral',
  archived: 'neutral',
};

/** The left tone strip: what needs attention is marked, the rest stays quiet. */
const ROW_TONE: Record<ConnectionHealthBucket, 'warning' | 'none'> = {
  attention: 'warning',
  healthy: 'none',
  off: 'none',
};

const DEFAULT_SORT: DataTableSort = [{ id: 'failed', desc: true }];

export function ConnectionHealthList({
  rows,
}: {
  rows: readonly ConnectionHealthRow[];
}): ReactElement {
  const platforms = usePlatforms();
  const pageCopy = useMessages('analytics').insightsPage;
  const copy = pageCopy.connectionHealth;
  const plural = usePlural();
  const format = useFormat();
  const summary = useMemo(() => summarizeConnectionHealth(rows), [rows]);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<DataTableSort>(DEFAULT_SORT);
  // `undefined` = not picked yet, so the list opens on what needs attention.
  const [pickedTab, setPickedTab] = useState<ConnectionHealthBucket | null | undefined>(undefined);
  const paged = rows.length > HEALTH_PAGE_SIZE;
  const tab: ConnectionHealthBucket | null = !paged
    ? null
    : pickedTab !== undefined
      ? pickedTab
      : summary.attention > 0
        ? 'attention'
        : null;

  const labelOf = (row: ConnectionHealthRow): string =>
    resolvePlatformLabel(platforms, row.connection.platformType);
  const statusOf = (row: ConnectionHealthRow): string =>
    copy.status[CONNECTION_STATUS_LABEL_KEY[row.connection.status]];

  const matched = useMemo(() => {
    const q = search.trim().toLowerCase();
    const inTab = tab === null ? [...rows] : rows.filter((r) => bucketOf(r) === tab);
    const found = q
      ? inTab.filter((r) =>
          [r.connection.name, r.connection.id, r.connection.platformType, labelOf(r)]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : inTab;
    const by = sort[0];
    if (!by) return sortConnectionHealthRows(found);
    const dir = by.desc ? -1 : 1;
    const key = (r: ConnectionHealthRow): string | number =>
      by.id === 'failed'
        ? r.deadJobCount
        : by.id === 'platform'
          ? labelOf(r)
          : by.id === 'status'
            ? statusOf(r)
            : r.connection.name;
    return [...found].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      const cmp =
        typeof ka === 'number' && typeof kb === 'number'
          ? ka - kb
          : String(ka).localeCompare(String(kb));
      return cmp * dir || a.connection.name.localeCompare(b.connection.name);
    });
    // labelOf / statusOf read only `platforms` and `copy`, both listed below.
  }, [rows, search, tab, sort, platforms, copy]);

  const pageOffset = offset >= matched.length ? 0 : offset;
  const visible = matched.slice(pageOffset, pageOffset + HEALTH_PAGE_SIZE);

  if (rows.length === 0) {
    return (
      <p className="muted-text">
        {renderRich(pageCopy.noConnections, {
          link: (text: string) => <Link to="/connections/new">{text}</Link>,
        })}
      </p>
    );
  }

  const attentionText = plural(summary.attention, copy.legend.attention);
  const healthyText = plural(summary.healthy, copy.legend.healthy);
  const offText = plural(summary.off, copy.legend.disabled);
  const legend = [
    summary.attention > 0 ? attentionText : null,
    summary.healthy > 0 ? healthyText : null,
    summary.off > 0 ? offText : null,
  ].filter((part): part is string => part !== null);

  const tabs: StatusTab<ConnectionHealthBucket>[] = [
    { key: null, label: copy.tabs.all, count: rows.length },
    { key: 'attention', label: copy.tabs.attention, tone: 'warning', count: summary.attention },
    { key: 'healthy', label: copy.tabs.healthy, tone: 'success', count: summary.healthy },
    { key: 'off', label: copy.tabs.disabled, count: summary.off },
  ];

  const columns: DataTableColumn<ConnectionHealthRow>[] = [
    {
      id: 'name',
      header: copy.columns.connection,
      sortable: true,
      accessor: (row) => row.connection.name,
      width: '44%',
      cell: (row) => (
        <span className="conn-health__name">
          <ConnectionChip
            floatReveal
            connectionId={row.connection.id}
            name={row.connection.name}
            channel={{
              platformType: row.connection.platformType,
              label: labelOf(row),
              shortLabel: resolvePlatformShortLabel(platforms, row.connection.platformType),
              environment: readConnectionEnvironment(row.connection.config),
            }}
          />
        </span>
      ),
    },
    {
      id: 'platform',
      header: copy.columns.platform,
      sortable: true,
      accessor: labelOf,
      width: '18%',
      hideBelow: 768,
      cell: (row) => <span className="conn-health__platform">{labelOf(row)}</span>,
    },
    {
      id: 'status',
      header: copy.columns.status,
      sortable: true,
      accessor: statusOf,
      width: '18%',
      cell: (row) => (
        <StatusBadge tone={STATUS_TONE[row.connection.status]} withDot compact>
          {statusOf(row)}
        </StatusBadge>
      ),
    },
    {
      id: 'failed',
      header: copy.columns.failedJobs,
      sortable: true,
      align: 'right',
      accessor: (row) => row.deadJobCount,
      width: '20%',
      cell: (row) =>
        row.deadJobCount > 0 ? (
          <Link
            className="conn-health__failed"
            to={`/jobs-logs?status=dead&connectionId=${encodeURIComponent(row.connection.id)}`}
            aria-label={plural(row.deadJobCount, copy.failedJobsOn, { name: row.connection.name })}
          >
            {format.number(row.deadJobCount)}
          </Link>
        ) : (
          <span className="conn-health__none">{copy.none}</span>
        ),
    },
  ];

  return (
    <div className="conn-health">
      <div className="conn-health__summary">
        <p className="conn-health__sentence" data-testid="connection-health-summary">
          {describeConnectionHealth(summary, copy, plural)}
        </p>
        {rows.length <= HEALTH_DOT_STRIP_MAX ? (
          <div className="health-strip" role="img" aria-label={legend.join(', ')}>
            {sortConnectionHealthRows(rows).map((row) => (
              <span
                key={row.connection.id}
                className={`health-strip__segment health-strip__segment--${bucketOf(row)}`}
              />
            ))}
          </div>
        ) : (
          <div className="health-bar" role="img" aria-label={legend.join(', ')}>
            {(['attention', 'healthy', 'off'] as const).map((bucket) =>
              summary[bucket] > 0 ? (
                <span
                  key={bucket}
                  className={`health-bar__part health-bar__part--${bucket}`}
                  style={{ flexGrow: summary[bucket] }}
                />
              ) : null
            )}
          </div>
        )}
        {paged ? null : (
          <ul className="health-legend" aria-hidden="true">
            {summary.attention > 0 ? (
              <li className="health-legend__item health-legend__item--attention">
                {attentionText}
              </li>
            ) : null}
            {summary.healthy > 0 ? (
              <li className="health-legend__item health-legend__item--healthy">{healthyText}</li>
            ) : null}
            {summary.off > 0 ? (
              <li className="health-legend__item health-legend__item--off">{offText}</li>
            ) : null}
          </ul>
        )}
      </div>

      {paged ? (
        <>
          <div className="list-statusbar conn-health__statusbar">
            <StatusTabs<ConnectionHealthBucket>
              tabs={tabs}
              value={tab}
              onChange={(next) => {
                setPickedTab(next);
                setOffset(0);
              }}
              aria-label={copy.filterLabel}
            />
          </div>
          <div className="list-search conn-health__search">
            <span className="list-search__glyph" aria-hidden="true">
              ⌕
            </span>
            <Input
              type="search"
              aria-label={copy.searchLabel}
              placeholder={copy.searchPlaceholder}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
          </div>
        </>
      ) : null}

      <DataTable
        className="conn-health-table bounded-table"
        caption={copy.caption}
        columns={columns}
        rows={visible}
        rowKey={(row) => row.connection.id}
        key={`${tab ?? 'all'}:${pageOffset}:${sort[0]?.id ?? ''}${sort[0]?.desc ? '-' : '+'}`}
        rowClassName={(row) =>
          `conn-health__row conn-health__row--${bucketOf(row)} bounded-table__row bounded-table__row--${ROW_TONE[bucketOf(row)]}`
        }
        manualSorting
        sort={sort}
        onSortChange={(updater) => {
          setSort((prev) => (typeof updater === 'function' ? updater(prev) : updater));
          setOffset(0);
        }}
        cardView={{
          title: (row) => (
            <ConnectionChip
              connectionId={row.connection.id}
              name={row.connection.name}
              channel={{
                platformType: row.connection.platformType,
                label: labelOf(row),
                shortLabel: resolvePlatformShortLabel(platforms, row.connection.platformType),
                environment: readConnectionEnvironment(row.connection.config),
              }}
            />
          ),
          subtitle: (row) => `${labelOf(row)} · ${statusOf(row)}`,
          meta: (row) =>
            row.deadJobCount > 0 ? (
              <StatusBadge tone="error" compact>
                {plural(row.deadJobCount, copy.failedJobs)}
              </StatusBadge>
            ) : null,
        }}
        emptyState={<p className="muted-text">{copy.noMatches}</p>}
      />
      {matched.length > HEALTH_PAGE_SIZE ? (
        <ListPagination
          variant="quiet"
          className="conn-health__pager"
          offset={pageOffset}
          limit={HEALTH_PAGE_SIZE}
          rowCount={visible.length}
          total={matched.length}
          totalState="known"
          showTotalLoader={false}
          onOffsetChange={setOffset}
        />
      ) : null}
    </div>
  );
}
