/**
 * Insights Page — Operations overview
 *
 * Triage-first ops surface. KPI strip + "What's broken right now" pattern +
 * connection health roll-up. Failed-jobs KPI links to `/jobs-logs?status=dead`
 * and the grouped triage surface exposes Retry / View actions per group.
 *
 * @module pages/insights
 */
import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { describeApiError } from '../../shared/api/describe-api-error';
import { useConnectionsQuery } from '../../features/connections/hooks/use-connections-query';
import { useDevStackHealthQuery } from '../../features/health/hooks/use-dev-stack-health-query';
import { useSyncJobsQuery } from '../../features/sync-jobs/hooks/use-sync-jobs-query';
import { useFailedJobGroupsQuery } from '../../features/sync-jobs/hooks/use-failed-job-groups-query';
import { useRetryGroupedSyncJobsMutation } from '../../features/sync-jobs/hooks/use-retry-grouped-sync-jobs-mutation';
import { usePlatforms } from '../../shared/plugins';
import { useCostCoverageQuery } from '../../features/products/hooks/use-cost-coverage-query';
import { useTrackMargin } from '../../features/analytics';
import { getMessages, interpolate, useFormat, useMessages, usePlural } from '../../shared/i18n';
import { resolvePlatformLabel } from '../../features/mappings';
import type {
  DevStackHealth,
  ServiceHealth,
  ServiceStatus,
  OverallStatus,
} from '../../features/health/api/health.types';
import type {
  Connection,
  ConnectionStatus,
} from '../../features/connections/api/connections.types';
import type {
  JobStatus,
  SyncJob,
  SyncJobGroup,
} from '../../features/sync-jobs/api/sync-jobs.types';
import { INSIGHTS_HEALTH_INTERVAL_MS, INSIGHTS_JOBS_INTERVAL_MS } from './intervals';
import { ConnectionHealthList } from './connection-health-list';
import { buildConnectedSystemRows, SystemHealthList } from './system-health-list';
import { Button, DataTable, ErrorState, Input, KpiCard, ListPagination, LoadingState, PageLayout, StatusBadge, TimeDisplay } from '@openlinker/ui';
import type { DataTableColumn, DataTableSort } from '@openlinker/ui';
import { FilterDropdown, FilterGroup } from '../../shared/ui/filter-dropdown';
import { useToast } from '../../shared/ui/toast-provider';

type InsightsTone = 'success' | 'warning' | 'error' | 'neutral';

/** Stable row key for the grouped dead-job table; also used to track per-row pending state. */
function groupKey(group: Pick<SyncJobGroup, 'connectionId' | 'jobType'>): string {
  return `${group.connectionId}::${group.jobType}`;
}

function toRowStatusTone(status: ConnectionStatus | JobStatus): InsightsTone {
  if (status === 'active' || status === 'succeeded') return 'success';
  if (status === 'error' || status === 'dead') return 'error';
  if (status === 'needs_reauth') return 'warning';
  return 'neutral';
}

function mapHealthTone(
  status: ServiceStatus | OverallStatus | undefined,
  hasError: boolean
): InsightsTone {
  if (hasError || status === 'error') return 'error';
  if (status === 'warning' || status === 'degraded') return 'warning';
  if (status === 'ok') return 'success';
  return 'neutral';
}

function toHealthLabel(status: OverallStatus | undefined): string {
  const health = getMessages('analytics').insightsPage.health;
  if (status === 'ok') return health.ok;
  if (status === 'degraded') return health.degraded;
  if (status === 'error') return health.error;
  return health.unknown;
}

/** Operator label for a raw health, connection or job status; an unknown value is shown as sent. */
function statusLabel(status: string): string {
  const labels = getMessages('analytics').insightsPage.status;
  switch (status) {
    case 'ok':
      return labels.ok;
    case 'warning':
      return labels.warning;
    case 'error':
      return labels.error;
    case 'degraded':
      return labels.degraded;
    case 'active':
      return labels.active;
    case 'disabled':
      return labels.disabled;
    case 'needs_reauth':
      return labels.needsReauth;
    case 'archived':
      return labels.archived;
    case 'queued':
      return labels.queued;
    case 'running':
      return labels.running;
    case 'succeeded':
      return labels.succeeded;
    case 'dead':
      return labels.dead;
    default:
      return status;
  }
}

function formatJobType(jobType: string): string {
  return jobType.replaceAll('.', ' › ');
}

function renderHealthValue(
  status: OverallStatus | undefined,
  isLoading: boolean,
  hasError: boolean
): string {
  if (isLoading) return '—';
  if (hasError) return getMessages('analytics').insightsPage.health.unreachable;
  return toHealthLabel(status);
}

/** Status rank: the worst one decides a card's tone. */
const STATUS_RANK: Record<ServiceStatus, number> = { error: 0, warning: 1, ok: 2 };

function worstStatus(statuses: readonly ServiceStatus[]): ServiceStatus | undefined {
  return [...statuses].sort((x, y) => STATUS_RANK[x] - STATUS_RANK[y])[0];
}

/** The core services OpenLinker itself runs on, named the way the list below names them. */
function coreServiceSummary(data: DevStackHealth | undefined): {
  names: string[];
  status: ServiceStatus | undefined;
} {
  if (!data) return { names: [], status: undefined };
  const services: [string, ServiceHealth][] = [
    ['PostgreSQL', data.services.postgres],
    ['Redis', data.services.redis],
  ];
  if (data.services.worker) services.push(['Worker', data.services.worker]);
  return {
    names: services.map(([name]) => name),
    status: worstStatus(services.map(([, health]) => health.status)),
  };
}

const SERVICE_TO_OVERALL: Record<ServiceStatus, OverallStatus> = {
  ok: 'ok',
  warning: 'degraded',
  error: 'error',
};

interface ConnectionFailureSignal {
  connectionId: string;
  deadJobCount: number;
}

interface RolledUpConnection {
  connection: Connection;
  deadJobCount: number;
  rollupTone: InsightsTone;
}

/**
 * Tally dead-job counts per connection from the server-returned groups.
 * Every dead job belongs to exactly one (connectionId, jobType) group, so the
 * per-connection total is `sum(group.count) where group.connectionId = C`.
 */
function summarizeFailuresByConnection(
  groups: SyncJobGroup[]
): Map<string, ConnectionFailureSignal> {
  const byConnection = new Map<string, ConnectionFailureSignal>();
  for (const group of groups) {
    const existing = byConnection.get(group.connectionId);
    if (existing) {
      existing.deadJobCount += group.count;
    } else {
      byConnection.set(group.connectionId, {
        connectionId: group.connectionId,
        deadJobCount: group.count,
      });
    }
  }
  return byConnection;
}

function rollUpConnectionHealth(
  connections: Connection[],
  failureSignals: Map<string, ConnectionFailureSignal>
): RolledUpConnection[] {
  return connections.map((connection) => {
    const deadJobCount = failureSignals.get(connection.id)?.deadJobCount ?? 0;
    let rollupTone: InsightsTone = toRowStatusTone(connection.status);
    // Job-signal roll-up: even if the DB row still says `active`, a connection
    // that is spilling dead jobs is not healthy. This replaces the
    // reassuring "All channels active" message with something actionable.
    if (connection.status !== 'error' && deadJobCount > 0) {
      rollupTone = 'warning';
    }
    return { connection, deadJobCount, rollupTone };
  });
}

/** Server cap for the grouped-failures read; the panel pages and filters within it. */
const INCIDENT_GROUPS_FETCH_LIMIT = 100;
const INCIDENT_PAGE_SIZE = 12;

export function InsightsPage(): ReactElement {
  const copy = useMessages('analytics').insightsPage;
  const format = useFormat();
  const plural = usePlural();
  const connectionsQuery = useConnectionsQuery(undefined, {
    refetchInterval: INSIGHTS_HEALTH_INTERVAL_MS,
  });
  const healthQuery = useDevStackHealthQuery({ refetchInterval: INSIGHTS_HEALTH_INTERVAL_MS });
  const recentJobsQuery = useSyncJobsQuery(
    undefined,
    { limit: 5 },
    { refetchInterval: INSIGHTS_JOBS_INTERVAL_MS }
  );
  const queuedJobsQuery = useSyncJobsQuery(
    { status: 'queued' },
    { limit: 1 },
    { refetchInterval: INSIGHTS_JOBS_INTERVAL_MS }
  );
  const deadGroupsQuery = useFailedJobGroupsQuery(
    { status: 'dead', limit: INCIDENT_GROUPS_FETCH_LIMIT },
    { refetchInterval: INSIGHTS_JOBS_INTERVAL_MS }
  );
  const retryGrouped = useRetryGroupedSyncJobsMutation();
  const { showToast } = useToast();
  // Per-group pending state. Retry disables only its own row button so an
  // operator can fire retries against different groups in parallel without
  // the whole table freezing on a shared mutation flag.
  const [pendingGroupKey, setPendingGroupKey] = useState<string | null>(null);

  const connections = useMemo(() => connectionsQuery.data ?? [], [connectionsQuery.data]);
  const connectionById = useMemo(
    () => new Map(connections.map((c) => [c.id, c] as const)),
    [connections]
  );
  const failedGroups = useMemo<SyncJobGroup[]>(
    () => deadGroupsQuery.data?.groups ?? [],
    [deadGroupsQuery.data]
  );
  const failureSignals = useMemo(() => summarizeFailuresByConnection(failedGroups), [failedGroups]);
  const [incidentSearch, setIncidentSearch] = useState('');
  const [incidentConnection, setIncidentConnection] = useState('');
  const [incidentJobType, setIncidentJobType] = useState('');
  const [incidentOffset, setIncidentOffset] = useState(0);
  const [incidentSort, setIncidentSort] = useState<DataTableSort>([{ id: 'count', desc: true }]);
  const rolledUpConnections = useMemo(
    () => rollUpConnectionHealth(connections, failureSignals),
    [connections, failureSignals]
  );

  const platforms = usePlatforms();
  const core = useMemo(() => coreServiceSummary(healthQuery.data), [healthQuery.data]);
  // Only systems OpenLinker actually tested count here; the rest are covered by Connection health.
  const testedSystems = useMemo(
    () =>
      healthQuery.data
        ? buildConnectedSystemRows(healthQuery.data, connections, (type) =>
            resolvePlatformLabel(platforms, type)
          ).filter((row) => row.probe !== null)
        : [],
    [healthQuery.data, connections, platforms]
  );
  const testedOk = testedSystems.filter((row) => row.probe?.status === 'ok').length;
  const testedWorst = worstStatus(testedSystems.flatMap((row) => (row.probe ? [row.probe.status] : [])));
  const systemHealthDescription = healthQuery.isLoading
    ? copy.checkingDependencies
    : core.names.join(', ');
  const connectedSystemsDescription = healthQuery.isLoading
    ? copy.checkingDependencies
    : testedSystems.length > 0
      ? testedSystems.map((row) => row.name).join(', ')
      : copy.kpis.noConnectedSystems;

  const activeCount = connections.filter((c) => c.status === 'active').length;
  const errorCount = connections.filter((c) => c.status === 'error').length;
  const warningCount = rolledUpConnections.filter((r) => r.rollupTone === 'warning').length;
  const deadTotal = deadGroupsQuery.data?.totalJobs ?? 0;
  const totalGroups = deadGroupsQuery.data?.totalGroups ?? 0;
  const queuedTotal = queuedJobsQuery.data?.total ?? 0;

  const integrationTone: InsightsTone =
    errorCount > 0 ? 'warning' : warningCount > 0 ? 'warning' : 'neutral';
  const integrationDescription =
    errorCount > 0
      ? plural(errorCount, copy.connectionsInError)
      : warningCount > 0
        ? plural(warningCount, copy.connectionsFailing)
        : copy.allChannelsActive;

  const isFetching =
    connectionsQuery.isFetching ||
    healthQuery.isFetching ||
    recentJobsQuery.isFetching ||
    queuedJobsQuery.isFetching ||
    deadGroupsQuery.isFetching;

  function handleRefresh(): void {
    void connectionsQuery.refetch();
    void healthQuery.refetch();
    void recentJobsQuery.refetch();
    void queuedJobsQuery.refetch();
    void deadGroupsQuery.refetch();
  }

  const connectionNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of connections) m.set(c.id, c.name);
    return m;
  }, [connections]);

  const incidentJobTypes = useMemo(
    () => Array.from(new Set(failedGroups.map((g) => g.jobType))).sort(),
    [failedGroups]
  );
  const incidentConnectionIds = useMemo(
    () => Array.from(new Set(failedGroups.map((g) => g.connectionId))),
    [failedGroups]
  );
  const filteredGroups = useMemo(() => {
    const q = incidentSearch.trim().toLowerCase();
    return failedGroups.filter((g) => {
      if (incidentConnection && g.connectionId !== incidentConnection) return false;
      if (incidentJobType && g.jobType !== incidentJobType) return false;
      if (!q) return true;
      const hay = `${formatJobType(g.jobType)} ${g.jobType} ${connectionNameById.get(g.connectionId) ?? g.connectionId} ${g.lastError ?? ''}`;
      return hay.toLowerCase().includes(q);
    });
  }, [failedGroups, incidentSearch, incidentConnection, incidentJobType, connectionNameById]);
  const sortedGroups = useMemo(() => {
    const by = incidentSort[0];
    if (!by) return filteredGroups;
    const dir = by.desc ? -1 : 1;
    const key = (g: SyncJobGroup): string | number =>
      by.id === 'count'
        ? g.count
        : by.id === 'latest'
          ? Date.parse(g.latestUpdatedAt)
          : by.id === 'connection'
            ? connectionNameById.get(g.connectionId) ?? g.connectionId
            : formatJobType(g.jobType);
    return [...filteredGroups].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      const cmp =
        typeof ka === 'number' && typeof kb === 'number'
          ? ka - kb
          : String(ka).localeCompare(String(kb));
      return cmp * dir;
    });
  }, [filteredGroups, incidentSort, connectionNameById]);
  const incidentPageOffset = incidentOffset >= sortedGroups.length ? 0 : incidentOffset;
  const pagedGroups = useMemo(
    () => sortedGroups.slice(incidentPageOffset, incidentPageOffset + INCIDENT_PAGE_SIZE),
    [sortedGroups, incidentPageOffset]
  );
  const incidentFiltersActive = Boolean(incidentSearch || incidentConnection || incidentJobType);

  const handleRetryGroup = useCallback(
    async (group: SyncJobGroup): Promise<void> => {
      const key = groupKey(group);
      setPendingGroupKey(key);
      try {
        const result = await retryGrouped.mutateAsync({
          connectionId: group.connectionId,
          jobType: group.jobType,
        });
        if (result.count === 0) {
          // Race case: every candidate flipped out of `dead` between our
          // group-list fetch and the bulk retry — another operator beat us to
          // it, or a worker started processing. Not an error, but not a
          // green-checkmark success either.
          showToast({
            tone: 'info',
            title: copy.toast.nothingRequeued,
            description: interpolate(copy.toast.noDeadJobs, {
              jobType: formatJobType(group.jobType),
              skipped: format.number(result.skipped),
            }),
          });
        } else {
          const description =
            result.skipped > 0
              ? interpolate(copy.toast.requeuedSkipped, {
                  jobType: formatJobType(group.jobType),
                  count: format.number(result.count),
                  skipped: format.number(result.skipped),
                })
              : interpolate(copy.toast.willRerun, { jobType: formatJobType(group.jobType) });
          showToast({
            tone: 'success',
            title: plural(result.count, copy.toast.requeued),
            description,
          });
        }
      } catch (error) {
        showToast({
          tone: 'error',
          title: copy.toast.retryFailed,
          description: describeApiError(error, 'analytics'),
        });
      } finally {
        setPendingGroupKey((current) => (current === key ? null : current));
      }
    },
    [copy, format, plural, retryGrouped, showToast]
  );

  const incidentColumns: DataTableColumn<SyncJobGroup>[] = [
    {
      id: 'jobType',
      header: copy.columns.jobType,
      sortable: true,
      accessor: (group) => formatJobType(group.jobType),
      width: '29%',
      cell: (group) => (
        <span className="mono-text incidents-table__type" title={formatJobType(group.jobType)}>
          {formatJobType(group.jobType)}
        </span>
      ),
    },
    {
      id: 'connection',
      header: copy.columns.connection,
      sortable: true,
      accessor: (group) => connectionNameById.get(group.connectionId) ?? group.connectionId,
      width: '17%',
      hideBelow: 768,
      cell: (group) => {
        const name = connectionNameById.get(group.connectionId) ?? group.connectionId;
        return (
          <span className="incidents-table__clip" title={name}>
            {name}
          </span>
        );
      },
    },
    {
      id: 'count',
      header: copy.columns.failures,
      sortable: true,
      align: 'right',
      accessor: (group) => group.count,
      width: '8%',
      cell: (group) => <span className="incidents-table__count">{format.number(group.count)}</span>,
    },
    {
      id: 'lastError',
      header: copy.columns.lastError,
      width: '21%',
      hideBelow: 1024,
      cell: (group) => (
        <span className="incidents-table__clip muted-text" title={group.lastError ?? undefined}>
          {group.lastError ?? '-'}
        </span>
      ),
    },
    {
      id: 'latest',
      header: copy.columns.latest,
      sortable: true,
      align: 'right',
      accessor: (group) => group.latestUpdatedAt,
      width: '9%',
      cell: (group) => (
        <TimeDisplay iso={group.latestUpdatedAt} format="relative" className="muted-text" />
      ),
    },
    {
      id: 'actions',
      header: <span className="sr-only">{copy.columns.actions}</span>,
      align: 'right',
      width: '16%',
      cell: (group): ReactElement => {
        const key = groupKey(group);
        const connectionName = connectionNameById.get(group.connectionId) ?? group.connectionId;
        const signature = interpolate(copy.signature, {
          jobType: formatJobType(group.jobType),
          connection: connectionName,
        });
        return (
          <span className="insights-incidents__actions">
            <Button
              tone="secondary"
              className="button--sm"
              onClick={() => void handleRetryGroup(group)}
              disabled={pendingGroupKey === key}
              aria-label={interpolate(copy.retryAria, { signature })}
            >
              {pendingGroupKey === key ? copy.retrying : copy.retry}
            </Button>
            <Link
              className="button button--ghost button--sm"
              to={`/jobs-logs?status=dead&connectionId=${encodeURIComponent(group.connectionId)}&jobType=${encodeURIComponent(group.jobType)}`}
              aria-label={interpolate(copy.viewJobsAria, { signature })}
            >
              {copy.viewJobs}
            </Link>
          </span>
        );
      },
    },
  ];

  const recentJobColumns: DataTableColumn<SyncJob>[] = useMemo(
    () => [
      {
        id: 'jobType',
        header: copy.columns.jobType,
        cell: (job) => <span className="mono-text">{formatJobType(job.jobType)}</span>,
      },
      {
        id: 'status',
        header: copy.columns.status,
        cell: (job) => (
          <StatusBadge tone={toRowStatusTone(job.status)} compact>
            {statusLabel(job.status)}
          </StatusBadge>
        ),
      },
      {
        id: 'attempts',
        header: copy.columns.attempts,
        align: 'right',
        cell: (job) =>
          interpolate(copy.attempts, {
            attempts: format.number(job.attempts),
            max: format.number(job.maxAttempts),
          }),
        hideBelow: 768,
      },
      {
        id: 'updatedAt',
        header: copy.columns.updated,
        align: 'right',
        cell: (job) => <TimeDisplay iso={job.updatedAt} format="relative" className="muted-text" />,
      },
    ],
    [copy, format]
  );

  // #3588 - data to fill in. Not an incident: nothing is blocked, margin is just
  // missing a number. Rendered only when there is something to fill in.
  const trackMargin = useTrackMargin();
  const costCoverageQuery = useCostCoverageQuery({ enabled: trackMargin });
  const costGap = trackMargin ? costCoverageQuery.data : undefined;
  const hasCostGap = costGap !== undefined && costGap.soldVariantsWithoutCost > 0;

  return (
    <PageLayout
      eyebrow={copy.eyebrow}
      title={copy.title}
      description={copy.description}
      actions={
        <Button onClick={handleRefresh} disabled={isFetching}>
          {isFetching ? copy.refreshing : copy.refresh}
        </Button>
      }
    >
      {/* ── KPI strip ────────────────────────────────────────────── */}
      <section className="status-strip">
        <KpiCard
          label={copy.kpis.integrationHealth}
          value={
            connectionsQuery.isLoading
              ? '—'
              : interpolate(copy.kpis.activeOfTotal, {
                  active: format.number(activeCount),
                  total: format.number(connections.length),
                })
          }
          tone={integrationTone}
          href="#insights-connections"
          description={integrationDescription}
        />

        <KpiCard
          label={copy.kpis.systemHealth}
          value={renderHealthValue(
            core.status && SERVICE_TO_OVERALL[core.status],
            healthQuery.isLoading,
            Boolean(healthQuery.error)
          )}
          tone={mapHealthTone(core.status, Boolean(healthQuery.error))}
          href="#insights-infrastructure"
          description={systemHealthDescription}
        />

        <KpiCard
          label={copy.kpis.connectedSystems}
          value={
            healthQuery.isLoading
              ? '—'
              : interpolate(copy.kpis.activeOfTotal, {
                  active: format.number(testedOk),
                  total: format.number(testedSystems.length),
                })
          }
          tone={testedSystems.length > 0 ? mapHealthTone(testedWorst, Boolean(healthQuery.error)) : 'neutral'}
          href="#insights-infrastructure"
          description={connectedSystemsDescription}
        />

        {deadTotal > 0 ? (
          <KpiCard
            label={copy.kpis.failedJobs}
            value={deadTotal}
            tone="error"
            to="/jobs-logs?status=dead"
            description={plural(deadTotal, copy.kpis.needAttention)}
          />
        ) : (
          <KpiCard
            label={copy.kpis.failedJobs}
            value={deadGroupsQuery.isLoading ? '—' : 0}
            tone="neutral"
            to="/jobs-logs"
            description={copy.kpis.noFailures}
          />
        )}

        {queuedTotal > 0 ? (
          <KpiCard
            label={copy.kpis.queuedJobs}
            value={queuedTotal}
            tone="neutral"
            to="/jobs-logs?status=queued"
            description={plural(queuedTotal, copy.kpis.waiting)}
          />
        ) : (
          <KpiCard
            label={copy.kpis.queuedJobs}
            value={queuedJobsQuery.isLoading ? '—' : 0}
            tone="neutral"
            to="/jobs-logs"
            description={copy.kpis.queueEmpty}
          />
        )}
      </section>

      {hasCostGap ? (
        <article className="panel panel--dense" data-testid="insights-setup-gaps">
          <div className="panel__header">
            <div>
              <p className="eyebrow">{copy.setup.eyebrow}</p>
              <h3 className="section-title">{copy.setup.title}</h3>
            </div>
            <span className="panel__meta">{copy.setup.meta}</span>
          </div>
          <ul className="insights-gaps">
            <li data-testid="insights-gap-cost-price">
              <StatusBadge tone="warning" withDot compact>
                {copy.setup.margin}
              </StatusBadge>
              <div className="insights-gaps__body">
                <b>
                  {plural(costGap.soldVariantsWithoutCost, copy.setup.variantsWithoutCost, {
                    days: format.number(costGap.days),
                  })}
                </b>
                <span className="text-muted">
                  {interpolate(copy.setup.leftOut, {
                    amount: format.money(costGap.netSalesWithoutCost, costGap.currency),
                  })}
                  {costGap.top3SharePct !== null && costGap.soldVariantsWithoutCost > 3
                    ? ` ${interpolate(copy.setup.topThree, {
                        pct: format.percent(Math.round(costGap.top3SharePct) / 100, {
                          maximumFractionDigits: 0,
                        }),
                      })}`
                    : ''}
                </span>
              </div>
              <Link
                className="button button--secondary button--sm"
                to="/products/cost-prices"
                data-testid="insights-gap-cost-price-open"
              >
                {copy.setup.addCostPrices}
              </Link>
            </li>
          </ul>
        </article>
      ) : null}

      {/* ── What's broken right now (primary triage surface) ──────── */}
      <article className="panel panel--dense insights-incidents">
        <div className="panel__header">
          <div>
            <p className="eyebrow">{copy.incidents.eyebrow}</p>
            <h3 className="section-title">{copy.incidents.title}</h3>
          </div>
          {deadTotal > 0 ? (
            <span className="panel__meta">
              {plural(totalGroups, copy.incidents.signatures)}
              {' · '}
              {plural(deadTotal, copy.incidents.totalFailures)}
            </span>
          ) : null}
        </div>

        {deadGroupsQuery.isLoading ? (
          <LoadingState
            title={copy.incidents.loadingTitle}
            message={copy.incidents.loadingMessage}
            liveRegion="off"
          />
        ) : deadGroupsQuery.error ? (
          <ErrorState
            title={copy.incidents.errorTitle}
            message={describeApiError(deadGroupsQuery.error, 'analytics')}
            action={<Button onClick={() => void deadGroupsQuery.refetch()}>{copy.retry}</Button>}
          />
        ) : (
          <>
            {failedGroups.length > INCIDENT_PAGE_SIZE || incidentFiltersActive ? (
              <div className="list-toolbar insights-incidents__toolbar">
                <div className="list-search">
                  <span className="list-search__glyph" aria-hidden="true">
                    ⌕
                  </span>
                  <Input
                    type="search"
                    aria-label={copy.incidents.filters.search}
                    placeholder={copy.incidents.filters.searchPlaceholder}
                    value={incidentSearch}
                    onChange={(e) => {
                      setIncidentSearch(e.target.value);
                      setIncidentOffset(0);
                    }}
                  />
                </div>
                <FilterGroup aria-label={copy.incidents.filters.label}>
                  <FilterDropdown
                    label={copy.incidents.filters.connection}
                    anyLabel={copy.incidents.filters.allConnections}
                    value={incidentConnection || null}
                    options={incidentConnectionIds.map((id) => ({
                      value: id,
                      label: connectionNameById.get(id) ?? id,
                      count: failedGroups.filter((g) => g.connectionId === id).length,
                    }))}
                    onChange={(next) => {
                      setIncidentConnection(next ?? '');
                      setIncidentOffset(0);
                    }}
                  />
                  <FilterDropdown
                    label={copy.incidents.filters.jobType}
                    anyLabel={copy.incidents.filters.allJobTypes}
                    value={incidentJobType || null}
                    options={incidentJobTypes.map((t) => ({
                      value: t,
                      label: formatJobType(t),
                      count: failedGroups.filter((g) => g.jobType === t).length,
                    }))}
                    onChange={(next) => {
                      setIncidentJobType(next ?? '');
                      setIncidentOffset(0);
                    }}
                  />
                </FilterGroup>
                {incidentFiltersActive ? (
                  <Button
                    tone="ghost"
                    className="button--sm"
                    onClick={() => {
                      setIncidentSearch('');
                      setIncidentConnection('');
                      setIncidentJobType('');
                      setIncidentOffset(0);
                    }}
                  >
                    {copy.incidents.filters.clear}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <DataTable
              key={`${incidentPageOffset}:${incidentConnection}:${incidentJobType}:${incidentSort[0]?.id ?? ''}${incidentSort[0]?.desc ? '-' : '+'}`}
              className="incidents-table bounded-table"
              rowClassName={() => 'bounded-table__row bounded-table__row--error'}
              caption={copy.incidents.caption}
              columns={incidentColumns}
              rows={pagedGroups}
              rowKey={(group) => groupKey(group)}
              manualSorting
              sort={incidentSort}
              onSortChange={(updater) => {
                setIncidentSort((prev) =>
                  typeof updater === 'function' ? updater(prev) : updater
                );
                setIncidentOffset(0);
              }}
              cardView={{
                title: (group) => <span className="mono-text">{formatJobType(group.jobType)}</span>,
                subtitle: (group) => (
                  <span>
                    {plural(group.count, copy.incidents.cardSubtitle, {
                      connection: connectionNameById.get(group.connectionId) ?? group.connectionId,
                    })}
                  </span>
                ),
                meta: (group) => (
                  <StatusBadge tone="error" compact>
                    {group.count}
                  </StatusBadge>
                ),
              }}
              emptyState={
                <p className="muted-text">
                  {incidentFiltersActive ? copy.incidents.filters.noMatches : copy.incidents.empty}
                </p>
              }
            />
            {sortedGroups.length > INCIDENT_PAGE_SIZE || totalGroups > failedGroups.length ? (
              <div className="incidents-table__footer">
                {sortedGroups.length > INCIDENT_PAGE_SIZE ? (
                  <ListPagination
                    variant="quiet"
                    offset={incidentPageOffset}
                    limit={INCIDENT_PAGE_SIZE}
                    rowCount={pagedGroups.length}
                    total={sortedGroups.length}
                    totalState="known"
                    showTotalLoader={false}
                    onOffsetChange={setIncidentOffset}
                  />
                ) : null}
                {totalGroups > failedGroups.length ? (
                  <p className="incidents-table__capped">
                    {interpolate(copy.incidents.filters.capped, {
                      total: format.number(totalGroups),
                    })}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </article>

      {/* ── Connection + system health ───────────────────────────── */}
      <div className="workspace-grid workspace-grid--primary">
        <article id="insights-connections" className="panel panel--dense insights-anchor">
          <div className="panel__header">
            <div>
              <p className="eyebrow">{copy.connections.eyebrow}</p>
              <h3 className="section-title">{copy.connections.title}</h3>
            </div>
            <span className="panel__meta">
              {connectionsQuery.isLoading
                ? '…'
                : interpolate(copy.connections.configured, {
                    n: format.number(connections.length),
                  })}
            </span>
          </div>

          {connectionsQuery.isLoading && (
            <LoadingState
              title={copy.connections.loadingTitle}
              message={copy.connections.loadingMessage}
              liveRegion="off"
            />
          )}
          {connectionsQuery.error && (
            <ErrorState
              title={copy.connections.errorTitle}
              message={describeApiError(connectionsQuery.error, 'analytics')}
              action={<Button onClick={() => void connectionsQuery.refetch()}>{copy.retry}</Button>}
            />
          )}
          {!connectionsQuery.isLoading && !connectionsQuery.error && (
            <ConnectionHealthList rows={rolledUpConnections} />
          )}
        </article>

        <article id="insights-infrastructure" className="panel panel--dense insights-anchor">
          <div className="panel__header">
            <div>
              <p className="eyebrow">{copy.infrastructure.eyebrow}</p>
              <h3 className="section-title">{copy.infrastructure.title}</h3>
            </div>
            {healthQuery.data && (
              <span className="sys-health__head">
                <StatusBadge tone={mapHealthTone(healthQuery.data.status, false)} withDot>
                  {toHealthLabel(healthQuery.data.status)}
                </StatusBadge>
                <span className="sys-health__checked">
                  {copy.infrastructure.checked}{' '}
                  <TimeDisplay iso={healthQuery.data.timestamp} format="relative" />
                </span>
              </span>
            )}
          </div>

          {healthQuery.isLoading && (
            <LoadingState
              title={copy.infrastructure.loadingTitle}
              message={copy.infrastructure.loadingMessage}
              liveRegion="off"
            />
          )}
          {healthQuery.error && (
            <ErrorState
              title={copy.infrastructure.errorTitle}
              message={describeApiError(healthQuery.error, 'analytics')}
              action={<Button onClick={() => void healthQuery.refetch()}>{copy.retry}</Button>}
            />
          )}
          {healthQuery.data && (
            <SystemHealthList data={healthQuery.data} connectionById={connectionById} />
          )}
        </article>
      </div>

      {/* ── Recent activity (secondary) ──────────────────────────── */}
      <article className="panel panel--dense">
        <div className="panel__header">
          <div>
            <p className="eyebrow">{copy.activity.eyebrow}</p>
            <h3 className="section-title">{copy.activity.title}</h3>
          </div>
          <span className="panel__meta">
            {recentJobsQuery.isLoading
              ? '…'
              : interpolate(copy.activity.total, {
                  n: format.number(recentJobsQuery.data?.total ?? 0),
                })}
          </span>
        </div>

        {recentJobsQuery.isLoading && (
          <LoadingState
            title={copy.activity.loadingTitle}
            message={copy.activity.loadingMessage}
            liveRegion="off"
          />
        )}
        {recentJobsQuery.error && (
          <ErrorState
            title={copy.activity.errorTitle}
            message={describeApiError(recentJobsQuery.error, 'analytics')}
            action={<Button onClick={() => void recentJobsQuery.refetch()}>{copy.retry}</Button>}
          />
        )}
        {!recentJobsQuery.isLoading && !recentJobsQuery.error && (
          <DataTable
            caption={copy.activity.caption}
            columns={recentJobColumns}
            rows={recentJobsQuery.data?.items ?? []}
            rowKey={(row) => row.id}
            emptyState={<p className="muted-text">{copy.activity.empty}</p>}
          />
        )}
      </article>
    </PageLayout>
  );
}
