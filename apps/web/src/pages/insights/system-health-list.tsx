/**
 * System health list (#4016).
 *
 * The Insights "System health" panel body. Two groups: the core services
 * OpenLinker itself runs on, in a fixed order so an operator always finds
 * PostgreSQL in the same place, and the connected systems it probes (a
 * connected shop), problems first and shown with the shared `ConnectionChip`.
 *
 * Both groups render on the shared `DataTable` (36 px rows, a status badge in
 * its own column), so this panel reads like every other list in the app. A
 * failure message goes UNDER the name on one line, truncated, with the full
 * text in its tooltip.
 *
 * "Connected systems" lists every connection, not only the ones probed live.
 * On a long list it gets `StatusTabs` (problems / tested / not tested) and
 * opens on the problems, so a tenant with hundreds of connections sees the
 * handful that are broken instead of paging through all of them.
 *
 * @module pages/insights
 */
import { useMemo, useState, type ReactElement } from 'react';
import { DataTable, Input, ListPagination, StatusBadge } from '@openlinker/ui';
import type { DataTableColumn } from '@openlinker/ui';
import { StatusTabs, type StatusTab } from '../../shared/ui/status-tabs';
import { CONNECTION_STATUS_LABEL_KEY } from './connection-health';
import { ConnectionChip, type Connection } from '../../features/connections';
import { resolvePlatformLabel, resolvePlatformShortLabel } from '../../features/mappings';
import type {
  ConnectionHealthEntry,
  DevStackHealth,
  ServiceHealth,
  ServiceStatus,
} from '../../features/health/api/health.types';
import { usePlatforms } from '../../shared/plugins';
import {
  useMessages,
  usePlural,
  type Messages,
  type PluralFn,
  type ResolvedCopy,
} from '../../shared/i18n';

export type SystemHealthCopy = ResolvedCopy<Messages['analytics']>['insightsPage']['systemHealth'];

const SEVERITY: Record<ServiceStatus, number> = { error: 0, warning: 1, ok: 2 };

/** Strip / legend bucket for a status - shared vocabulary with Connection health. */
const BUCKET: Record<ServiceStatus, 'error' | 'attention' | 'healthy'> = {
  error: 'error',
  warning: 'attention',
  ok: 'healthy',
};

interface CoreService {
  key: string;
  name: string;
  health: ServiceHealth;
}

function coreServices(data: DevStackHealth): CoreService[] {
  const services: CoreService[] = [
    { key: 'postgres', name: 'PostgreSQL', health: data.services.postgres },
    { key: 'redis', name: 'Redis', health: data.services.redis },
  ];
  if (data.services.worker) {
    services.push({ key: 'worker', name: 'Worker', health: data.services.worker });
  }
  return services;
}

/** One row of "Connected systems": live-probed, or only known by its stored status. */
export interface ConnectedSystemRow {
  key: string;
  connectionId: string | null;
  name: string;
  platformType: string | null;
  /** Present when the system was probed live; absent rows show the stored connection status. */
  probe: Pick<ConnectionHealthEntry, 'status' | 'message' | 'reason'> | null;
  connection: Connection | null;
}

type ConnectedView = 'all' | 'problems' | 'tested' | 'notTested';

/** Which tab a connected-system row belongs to. */
export function connectedViewOf(row: ConnectedSystemRow): Exclude<ConnectedView, 'all'> {
  if (row.probe) return row.probe.status === 'ok' ? 'tested' : 'problems';
  const status = row.connection?.status;
  return status === 'error' || status === 'needs_reauth' ? 'problems' : 'notTested';
}

const IDLE_SEVERITY = 1.5;

function rowSeverity(row: ConnectedSystemRow): number {
  if (row.probe) return SEVERITY[row.probe.status];
  const status = row.connection?.status;
  return status === 'error' || status === 'needs_reauth' ? IDLE_SEVERITY : 3;
}

/**
 * Every connection OpenLinker knows, merged with the live probes the API
 * returned. Only systems holding products or stock are probed (a marketplace
 * is covered by Connection health), so the rest carry no `probe` and say so
 * instead of claiming a health they were never tested for. The dev-stack
 * PrestaShop probe has no connection id; it is kept as its own row unless a
 * PrestaShop connection was probed itself.
 */
export function buildConnectedSystemRows(
  data: DevStackHealth,
  connections: readonly Connection[],
  platformLabel: (platformType: string) => string
): ConnectedSystemRow[] {
  const probes = new Map((data.connections ?? []).map((entry) => [entry.connectionId, entry]));
  const rows: ConnectedSystemRow[] = connections.map((connection) => {
    const probe = probes.get(connection.id);
    return {
      key: connection.id,
      connectionId: connection.id,
      name: connection.name,
      platformType: connection.platformType,
      probe: probe ?? null,
      connection,
    };
  });
  const known = new Set(connections.map((c) => c.id));
  for (const entry of data.connections ?? []) {
    if (known.has(entry.connectionId)) continue;
    rows.push({
      key: entry.connectionId,
      connectionId: entry.connectionId,
      name: entry.name ?? platformLabel(entry.platformType),
      platformType: entry.platformType,
      probe: entry,
      connection: null,
    });
  }
  const prestashopProbed = (data.connections ?? []).some((c) => c.platformType === 'prestashop');
  if (data.services.prestashop && !prestashopProbed) {
    rows.push({
      key: 'service:prestashop',
      connectionId: null,
      name: 'PrestaShop',
      platformType: 'prestashop',
      probe: data.services.prestashop,
      connection: null,
    });
  }
  return rows.sort((a, b) => rowSeverity(a) - rowSeverity(b) || a.name.localeCompare(b.name));
}

/** Problems first, then by name. */
export function sortConnectedSystems(
  entries: readonly ConnectionHealthEntry[]
): ConnectionHealthEntry[] {
  return [...entries].sort(
    (a, b) => SEVERITY[a.status] - SEVERITY[b.status] || (a.name ?? '').localeCompare(b.name ?? '')
  );
}

/**
 * The one-sentence summary above the list. Takes the copy and the plural
 * function as arguments so it stays a pure helper the tests can call
 * without rendering.
 */
export function describeSystemHealth(
  statuses: readonly ServiceStatus[],
  copy: SystemHealthCopy,
  plural: PluralFn
): string {
  const failing = statuses.filter((s) => s === 'error').length;
  const warning = statuses.filter((s) => s === 'warning').length;
  const total = statuses.length;
  if (failing === 0 && warning === 0) return plural(total, copy.summary.allPassing);
  if (failing === 0) return plural(total, copy.summary.warnings, { warning });
  if (warning === 0) return plural(total, copy.summary.failing, { failing });
  return plural(total, copy.summary.failingWithWarnings, { failing, warning });
}

/** The line under a system's name: our own copy for a known cause, else the message as sent. */
export function probeMessage(
  probe: ConnectedSystemRow['probe'],
  copy: SystemHealthCopy
): string | null {
  if (!probe || probe.status === 'ok') return null;
  if (probe.reason === 'held-in-own-queue') return copy.heldInOwnQueue;
  return probe.message ?? null;
}

/** One row of either group, already resolved to what it renders. */
interface SystemTableRow {
  key: string;
  name: string;
  chip: ReactElement | null;
  message: string | null;
  statusText: string;
  /** Row tone: the probe status, or `idle` for a system that was not probed. */
  tone: ServiceStatus | 'idle';
}

const BADGE_TONE: Record<SystemTableRow['tone'], 'error' | 'warning' | 'success' | 'neutral'> = {
  error: 'error',
  warning: 'warning',
  ok: 'success',
  idle: 'neutral',
};

const CONNECTED_PAGE_SIZE = 10;

type ConnectedTab = Exclude<ConnectedView, 'all'>;

function SystemTable({
  rows,
  caption,
  columnLabels,
  pager,
  emptyText,
  compact = false,
}: {
  rows: SystemTableRow[];
  caption: string;
  columnLabels: { system: string; status: string };
  pager?: ReactElement;
  emptyText: string;
  /** A short fixed list (core services) reads better without a visible header row. */
  compact?: boolean;
}): ReactElement {
  const columns: DataTableColumn<SystemTableRow>[] = [
    {
      id: 'system',
      header: columnLabels.system,
      width: '60%',
      lines: 2,
      cell: (row) => (
        <span className="sys-health__body">
          <span className="sys-health__name-line">
            {row.chip ?? <span className="sys-health__name">{row.name}</span>}
          </span>
          {row.message ? (
            <span className="sys-health__message" title={row.message}>
              {row.message}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'status',
      header: columnLabels.status,
      align: 'right',
      width: '40%',
      cell: (row) => (
        <StatusBadge tone={BADGE_TONE[row.tone]} withDot compact>
          {row.statusText}
        </StatusBadge>
      ),
    },
  ];
  return (
    <>
      <DataTable
        className={`sys-health-table bounded-table${compact ? ' sys-health-table--compact' : ''}`}
        caption={caption}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        rowClassName={(row) =>
          `sys-health__row sys-health__row--${row.tone} bounded-table__row bounded-table__row--${row.tone === 'error' ? 'error' : row.tone === 'warning' ? 'warning' : 'none'}`
        }
        cardView={{
          title: (row) => row.chip ?? <span className="sys-health__name">{row.name}</span>,
          subtitle: (row) => row.message ?? undefined,
          meta: (row) => (
            <StatusBadge tone={BADGE_TONE[row.tone]} withDot compact>
              {row.statusText}
            </StatusBadge>
          ),
        }}
        emptyState={<p className="muted-text">{emptyText}</p>}
      />
      {pager ?? null}
    </>
  );
}

export function SystemHealthList({
  data,
  connectionById,
}: {
  data: DevStackHealth;
  connectionById: ReadonlyMap<string, Connection>;
}): ReactElement {
  const platforms = usePlatforms();
  const pageCopy = useMessages('analytics').insightsPage;
  const copy = pageCopy.systemHealth;
  const connectionCopy = pageCopy.connectionHealth;
  const plural = usePlural();
  const core = coreServices(data);
  const connections = useMemo(() => Array.from(connectionById.values()), [connectionById]);
  const connected = useMemo(
    () =>
      buildConnectedSystemRows(data, connections, (platformType) =>
        resolvePlatformLabel(platforms, platformType)
      ),
    [data, connections, platforms]
  );
  const viewCounts = useMemo(() => {
    const counts = { problems: 0, tested: 0, notTested: 0 };
    for (const row of connected) counts[connectedViewOf(row)] += 1;
    return counts;
  }, [connected]);
  const long = connected.length > CONNECTED_PAGE_SIZE;
  // `undefined` = not picked yet: a long list opens on the problems.
  const [pickedTab, setPickedTab] = useState<ConnectedTab | null | undefined>(undefined);
  const tab: ConnectedTab | null = !long
    ? null
    : pickedTab !== undefined
      ? pickedTab
      : viewCounts.problems > 0
        ? 'problems'
        : null;
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const matched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return connected.filter((row) => {
      if (tab !== null && connectedViewOf(row) !== tab) return false;
      if (!q) return true;
      return `${row.name} ${row.platformType ?? ''} ${row.connectionId ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [connected, tab, search]);
  const pageOffset = offset >= matched.length ? 0 : offset;
  const pageRows = matched.slice(pageOffset, pageOffset + CONNECTED_PAGE_SIZE);

  // Only what was actually tested counts towards the summary and the strip.
  const statuses: ServiceStatus[] = [
    ...core.map((s) => s.health.status),
    ...connected.flatMap((row) => (row.probe ? [row.probe.status] : [])),
  ];
  const counts = {
    error: statuses.filter((s) => s === 'error').length,
    attention: statuses.filter((s) => s === 'warning').length,
    healthy: statuses.filter((s) => s === 'ok').length,
  };
  const failingText = plural(counts.error, copy.legend.failing);
  const warningText = plural(counts.attention, copy.legend.warning);
  const okText = plural(counts.healthy, copy.legend.ok);
  const legend = [
    counts.error > 0 ? failingText : null,
    counts.attention > 0 ? warningText : null,
    counts.healthy > 0 ? okText : null,
  ].filter((part): part is string => part !== null);
  const ordered = [...statuses].sort((a, b) => SEVERITY[a] - SEVERITY[b]);

  const coreRows: SystemTableRow[] = core.map((service) => ({
    key: service.key,
    name: service.name,
    chip: null,
    message:
      service.health.message && service.health.status !== 'ok' ? service.health.message : null,
    statusText: copy.status[service.health.status] ?? service.health.status,
    tone: service.health.status,
  }));

  const connectedRows: SystemTableRow[] = pageRows.map((row) => {
    const platformType = row.platformType;
    const platformLabel = platformType ? resolvePlatformLabel(platforms, platformType) : row.name;
    const stored = row.connection?.status;
    const statusText = row.probe
      ? copy.status[row.probe.status] ?? row.probe.status
      : stored
        ? connectionCopy.status[CONNECTION_STATUS_LABEL_KEY[stored]]
        : copy.notProbed;
    const tone: SystemTableRow['tone'] = row.probe
      ? row.probe.status
      : stored === 'error' || stored === 'needs_reauth'
        ? 'error'
        : 'idle';
    return {
      key: row.key,
      name: row.name,
      chip:
        row.connectionId && platformType ? (
          <ConnectionChip
            floatReveal
            connectionId={row.connectionId}
            name={row.name}
            channel={{
              platformType,
              label: platformLabel,
              shortLabel: resolvePlatformShortLabel(platforms, platformType),
            }}
          />
        ) : null,
      message: probeMessage(row.probe, copy),
      statusText,
      tone,
    };
  });

  const tabs: StatusTab<ConnectedTab>[] = [
    { key: null, label: connectionCopy.tabs.all, count: connected.length },
    { key: 'problems', label: copy.tabs.problems, tone: 'error', count: viewCounts.problems },
    { key: 'tested', label: copy.tabs.tested, tone: 'success', count: viewCounts.tested },
    { key: 'notTested', label: copy.tabs.notTested, count: viewCounts.notTested },
  ];
  const columnLabels = { system: copy.columns.system, status: copy.columns.status };

  return (
    <div className="sys-health">
      <div className="conn-health__summary">
        <p className="conn-health__sentence" data-testid="system-health-summary">
          {describeSystemHealth(statuses, copy, plural)}
        </p>
        <div className="health-strip" role="img" aria-label={legend.join(', ')}>
          {ordered.map((status, i) => (
            <span
              key={i}
              className={`health-strip__segment health-strip__segment--${BUCKET[status]}`}
            />
          ))}
        </div>
        <ul className="health-legend" aria-hidden="true">
          {counts.error > 0 ? (
            <li className="health-legend__item health-legend__item--error">{failingText}</li>
          ) : null}
          {counts.attention > 0 ? (
            <li className="health-legend__item health-legend__item--attention">{warningText}</li>
          ) : null}
          {counts.healthy > 0 ? (
            <li className="health-legend__item health-legend__item--healthy">{okText}</li>
          ) : null}
        </ul>
      </div>

      <section className="sys-health__group" aria-labelledby="sys-health-core">
        <h4 id="sys-health-core" className="sys-health__group-title">
          {copy.coreServices}
        </h4>
        <SystemTable
          compact
          rows={coreRows}
          caption={copy.coreServices}
          columnLabels={columnLabels}
          emptyText={copy.noMatches}
        />
      </section>

      {connected.length > 0 ? (
        <section className="sys-health__group" aria-labelledby="sys-health-connected">
          <h4 id="sys-health-connected" className="sys-health__group-title">
            {copy.connectedSystems}
          </h4>
          <p className="sys-health__note">{copy.probeNote}</p>
          {long ? (
            <>
              <div className="list-statusbar sys-health__statusbar">
                <StatusTabs<ConnectedTab>
                  tabs={tabs}
                  value={tab}
                  onChange={(next) => {
                    setPickedTab(next);
                    setOffset(0);
                  }}
                  aria-label={copy.connectedSystems}
                />
              </div>
              <div className="list-search sys-health__search">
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
          <SystemTable
            rows={connectedRows}
            caption={copy.connectedSystems}
            columnLabels={columnLabels}
            emptyText={copy.noMatches}
            pager={
              matched.length > CONNECTED_PAGE_SIZE ? (
                <ListPagination
                  variant="quiet"
                  offset={pageOffset}
                  limit={CONNECTED_PAGE_SIZE}
                  rowCount={pageRows.length}
                  total={matched.length}
                  totalState="known"
                  showTotalLoader={false}
                  onOffsetChange={setOffset}
                />
              ) : undefined
            }
          />
        </section>
      ) : null}
    </div>
  );
}
