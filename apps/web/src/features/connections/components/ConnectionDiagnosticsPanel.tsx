/**
 * Connection Diagnostics Panel
 *
 * Connection detail health-tab panel rendering recent activity for one
 * connection. Presentation only — the read lives in
 * `use-connection-diagnostics-query`.
 *
 * **A source the API could not read is rendered as unknown, never as "Never"**
 * (#3179). The response names any unreadable source in `unreadableSources`, and
 * a null timestamp means two different things on either side of that: genuinely
 * no activity, or a check that did not complete. Printing "Never" for the
 * second tells an operator their working connection has never done anything —
 * the same false claim #3179 exists to remove, from a different cause. It
 * follows `docs/frontend-architecture.md` § Paginated Totals As A Second Stage:
 * idle and unavailable are different, and a surface must render them
 * differently, in visible text rather than a `title`.
 *
 * A timestamp that IS present stays rendered while a source is unreadable — it
 * is a real observation — but the notice above it says the answer may be
 * incomplete, because a more recent success could be sitting in the source that
 * failed to read.
 *
 * @module features/connections/components
 */
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { useMemo, type ReactElement } from 'react';
import { useConnectionDiagnosticsQuery } from '../hooks/use-connection-diagnostics-query';
import { useConnectionSyncStatusQuery } from '../hooks/use-connection-sync-status-query';
import { errorRemedyOf } from '../lib/error-remedy';
import type { ConnectionDiagnosticsSource, RecentJobSummary } from '../api/connections.types';
import { DataTable, type DataTableColumn } from '../../../shared/ui/data-table';
import { Alert } from '../../../shared/ui/alert';
import { MetricCard } from '../../../shared/ui/metric-card';
import { LoadingState, ErrorState } from '../../../shared/ui/feedback-state';
import { StatusBadge, type StatusBadgeTone } from '../../../shared/ui/status-badge';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { jobTypeLabel } from '../../sync-jobs';

interface ConnectionDiagnosticsPanelProps {
  connectionId: string;
}

function toJobStatusTone(status: string): StatusBadgeTone {
  switch (status) {
    case 'succeeded':
      return 'success';
    case 'failed':
      return 'error';
    case 'running':
      return 'info';
    case 'queued':
      return 'neutral';
    default:
      return 'neutral';
  }
}

/** Each distinct message once, in first-seen order, with how often it occurred. */
function groupErrors(errors: string[]): { message: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const error of errors) counts.set(error, (counts.get(error) ?? 0) + 1);
  return [...counts].map(([message, count]) => ({ message, count }));
}

export function ConnectionDiagnosticsPanel({ connectionId }: ConnectionDiagnosticsPanelProps): ReactElement {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const format = useFormat();
  const diagnosticsQuery = useConnectionDiagnosticsQuery(connectionId);
  // Same query as the summary and the tab dot, so the tile costs no request.
  const syncStatus = useConnectionSyncStatusQuery(connectionId);
  const plural = usePlural();
  const waiting = syncStatus.data
    ? syncStatus.data.queuedCount + syncStatus.data.runningCount + syncStatus.data.deferredCount
    : null;

  // A missing timestamp says "Never" - unless a source could not be read, in
  // which case absence is not evidence and the honest answer is "Unknown".
  const formatActivityDate = (value: string | null, sourcesUnreadable: boolean): string => {
    if (value !== null) return format.dateTime(value);
    return sourcesUnreadable ? copy.unknown : copy.never;
  };

  const describeUnreadable = (sources: ConnectionDiagnosticsSource[]): string =>
    format.list(sources.map((source) => copy.sourceLabels[source] ?? source));

  const jobColumns = useMemo<DataTableColumn<RecentJobSummary>[]>(
    () => [
      {
        id: 'jobType',
        header: copy.columns.jobType,
        // The readable name, with the code kept as a tooltip for support tickets (#4451).
        cell: (row) => <span title={row.jobType}>{jobTypeLabel(row.jobType)}</span>,
      },
      {
        id: 'status',
        header: copy.columns.status,
        cell: (row) => (
          <StatusBadge tone={toJobStatusTone(row.status)}>
            {(copy.jobStatuses as Record<string, string>)[row.status] ?? row.status}
          </StatusBadge>
        ),
      },
      { id: 'attempts', header: copy.columns.attempts, align: 'right', cell: (row) => row.attempts },
      { id: 'lastError', header: copy.columns.lastError, cell: (row) => row.lastError ?? '-' },
      {
        id: 'updatedAt',
        header: copy.columns.updated,
        // Today's jobs need only the hour; the date is noise until it differs (#4451).
        cell: (row) =>
          row.updatedAt === null
            ? copy.never
            : new Date(row.updatedAt).toDateString() === new Date().toDateString()
              ? format.time(row.updatedAt)
              : format.dateTime(row.updatedAt),
      },
    ],
    [copy, format],
  );

  // Absent means the API reported nothing to degrade, which is how every
  // response looked before #3179 — not an unknown of its own.
  const unreadableSources = diagnosticsQuery.data?.unreadableSources ?? [];
  const hasUnreadableSources = unreadableSources.length > 0;

  return (
    <div className="panel panel--dense">
      <div className="panel__header">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h3 className="section-title">{copy.title}</h3>
        </div>
        <span className="panel__meta">{copy.meta}</span>
      </div>

      {diagnosticsQuery.isLoading ? (
        <LoadingState title={copy.loadingTitle} message={copy.loadingMessage} />
      ) : null}

      {diagnosticsQuery.error ? (
        <ErrorState
          title={copy.errorTitle}
          message={describeApiError(diagnosticsQuery.error, 'connections')}
          action={
            <button type="button" className="button button--secondary" onClick={() => void diagnosticsQuery.refetch()}>
              {copy.retry}
            </button>
          }
        />
      ) : null}

      {diagnosticsQuery.data ? (
        <>
          {hasUnreadableSources ? (
            <Alert tone="warning" title={copy.unreadableTitle}>
              {interpolate(copy.unreadableMessage, {
                sources: describeUnreadable(unreadableSources),
              })}
            </Alert>
          ) : null}

          <div className="diagnostics-tiles">
            <MetricCard
              label={copy.lastSucceeded}
              value={formatActivityDate(diagnosticsQuery.data.lastSucceededAt, hasUnreadableSources)}
              tone={diagnosticsQuery.data.lastSucceededAt ? 'success' : 'neutral'}
            />
            <MetricCard
              label={copy.lastFailed}
              value={formatActivityDate(diagnosticsQuery.data.lastFailedAt, hasUnreadableSources)}
              tone={diagnosticsQuery.data.lastFailedAt ? 'error' : 'neutral'}
            />
            {/* Only once the queue is read: a missing read must not look like an empty queue. */}
            {waiting !== null ? (
              <MetricCard
                label={copy.queue}
                value={waiting === 0 ? copy.queueEmpty : plural(waiting, copy.queueWaiting, { n: waiting })}
                tone={syncStatus.data?.alerting ? 'warning' : 'neutral'}
              />
            ) : null}
          </div>

          {diagnosticsQuery.data.recentErrors.length > 0 ? (
            <div className="diagnostics-errors">
              <p className="diagnostics-errors__title">{copy.recentErrors}</p>
              {/* The same failure usually repeats; show each message once with a
                  count, and keep the full list one click away (#4451). */}
              <ul className="error-list">
                {groupErrors(diagnosticsQuery.data.recentErrors).map(({ message, count }) => (
                  <li key={message}>
                    <span className="diagnostics-errors__message">{message}</span>
                    {count > 1 ? (
                      <span className="diagnostics-errors__count">
                        {interpolate(copy.repeated, { count })}
                      </span>
                    ) : null}
                    {errorRemedyOf(message) ? (
                      <span className="diagnostics-errors__remedy">
                        {copy.remedy[errorRemedyOf(message) ?? 'auth']}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              <details className="diagnostics-errors__raw">
                <summary>{copy.showRaw}</summary>
                <ul className="error-list">
                  {diagnosticsQuery.data.recentErrors.map((error, index) => (
                    <li key={`${index}-${error.slice(0, 20)}`} className="mono-text">{error}</li>
                  ))}
                </ul>
              </details>
            </div>
          ) : null}

          <DataTable
            caption={copy.recentJobs}
            columns={jobColumns}
            rows={diagnosticsQuery.data.recentJobs}
            rowKey={(job) => job.id}
          />
        </>
      ) : null}
    </div>
  );
}
