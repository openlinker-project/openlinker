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
import { useState, type ReactElement } from 'react';
import { useConnectionDiagnosticsQuery } from '../hooks/use-connection-diagnostics-query';
import { useConnectionSyncStatusQuery } from '../hooks/use-connection-sync-status-query';
import { errorRemedyOf, missingPermissionOf } from '../lib/error-remedy';
import type { ConnectionDiagnosticsSource, RecentJobSummary } from '../api/connections.types';
import {
  Alert,
  ChevronRightIcon,
  DataTable,
  ErrorState,
  KpiCard,
  KpiGrid,
  LoadingState,
  StatusBadge,
  WarningIcon,
} from '@openlinker/ui';
import type { DataTableColumn, StatusBadgeTone } from '@openlinker/ui';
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
    case 'dead':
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
/**
 * One group per distinct failure. Errors naming the same missing permission
 * are one group whatever else they say (#4459): each names a different
 * product, but the fix is the same grant.
 */
function groupErrors(errors: string[]): { message: string; count: number }[] {
  const groups = new Map<string, { message: string; count: number }>();
  for (const error of errors) {
    const key = missingPermissionOf(error)?.code ?? error;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { message: error, count: 1 });
  }
  return [...groups.values()];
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

  // Today's jobs need only the hour; the date is noise until it differs (#4451).
  const formatJobTime = (job: RecentJobSummary): string =>
    job.updatedAt === null
      ? copy.never
      : new Date(job.updatedAt).toDateString() === new Date().toDateString()
        ? format.time(job.updatedAt)
        : format.dateTime(job.updatedAt);

  // Absent means the API reported nothing to degrade, which is how every
  // response looked before #3179 — not an unknown of its own.
  const unreadableSources = diagnosticsQuery.data?.unreadableSources ?? [];
  const hasUnreadableSources = unreadableSources.length > 0;

  const data = diagnosticsQuery.data;
  const errorGroups = data ? groupErrors(data.recentErrors) : [];

  const jobColumns: DataTableColumn<RecentJobSummary>[] = [
    {
      id: 'jobType',
      header: copy.columns.jobType,
      // The readable name, with the code kept as a tooltip for support tickets (#4451).
      cell: (job) => <span title={job.jobType}>{jobTypeLabel(job.jobType)}</span>,
    },
    {
      id: 'status',
      header: copy.columns.status,
      cell: (job) => (
        <StatusBadge tone={toJobStatusTone(job.status)} compact>
          {(copy.jobStatuses as Record<string, string>)[job.status] ?? job.status}
        </StatusBadge>
      ),
    },
    {
      id: 'attempts',
      header: copy.columns.attempts,
      align: 'right',
      cell: (job) => <span className="connection-table__num">{job.attempts}</span>,
    },
    {
      id: 'lastError',
      header: copy.columns.lastError,
      cell: (job) =>
        job.lastError ?? <span className="connection-table__quiet">-</span>,
    },
    {
      id: 'updated',
      header: copy.columns.updated,
      align: 'right',
      cell: (job) => <span className="connection-table__num">{formatJobTime(job)}</span>,
    },
  ];

  return (
    <div className="connection-health">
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

      {data ? (
        <>
          {hasUnreadableSources ? (
            <Alert tone="warning" title={copy.unreadableTitle}>
              {interpolate(copy.unreadableMessage, {
                sources: describeUnreadable(unreadableSources),
              })}
            </Alert>
          ) : null}

          <KpiGrid className="connection-tiles">
            <KpiCard
              density="compact"
              label={copy.lastSucceeded}
              value={formatActivityDate(data.lastSucceededAt, hasUnreadableSources)}
            />
            <KpiCard
              density="compact"
              tone={data.lastFailedAt ? 'error' : 'neutral'}
              label={copy.lastFailed}
              value={formatActivityDate(data.lastFailedAt, hasUnreadableSources)}
            />
            {/* Only once the queue is read: a missing read must not look like an empty queue. */}
            {waiting !== null ? (
              <KpiCard
                density="compact"
                tone={syncStatus.data?.alerting ? 'warning' : 'neutral'}
                label={copy.queue}
                value={waiting === 0 ? copy.queueEmpty : plural(waiting, copy.queueWaiting, { n: waiting })}
              />
            ) : null}
          </KpiGrid>

          {errorGroups.length > 0 ? (
            <section className="connection-card connection-card--error">
              <header className="connection-card__head">
                <h3>{errorGroups.length === 1 ? copy.recurringError : copy.recentErrors}</h3>
              </header>
              {/* The same failure usually repeats; each message once, with a count,
                  what it means and what to do, and the platform's words one click away (#4451). */}
              <ul className="connection-errors">
                {errorGroups.map(({ message, count }) => (
                  <ErrorGroup key={message} message={message} count={count} />
                ))}
              </ul>
            </section>
          ) : null}

          <section className="connection-card">
            <header className="connection-card__head">
              <h3>{copy.recentJobs}</h3>
            </header>
            {data.recentJobs.length === 0 ? (
              <p className="connection-card__hint">{copy.noJobs}</p>
            ) : (
              <DataTable
                className="connection-table"
                caption={copy.recentJobs}
                columns={jobColumns}
                rows={data.recentJobs}
                rowKey={(job) => job.id}
              />
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

/** One recurring failure: what it means, what to do, how often, and the platform's own words on demand. */
function ErrorGroup({ message, count }: { message: string; count: number }): ReactElement {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const [raw, setRaw] = useState(false);
  const missing = missingPermissionOf(message);
  // A named permission is a permission problem whatever else the text says (#4459).
  const remedy = missing ? 'permission' : errorRemedyOf(message);
  return (
    <li className="connection-error">
      <span className="connection-error__ico">
        <WarningIcon size={18} />
      </span>
      <div>
        <b>
          {missing
            ? interpolate(copy.missingPermissionTitle, { label: missing.label })
            : remedy
              ? copy.remedyTitle[remedy]
              : copy.unknownErrorTitle}
        </b>
        <p>
          {missing
            ? interpolate(copy.missingPermission, { label: missing.label })
            : remedy
              ? copy.remedy[remedy]
              : message}
        </p>
        {count > 1 ? <small>{interpolate(copy.repeated, { count })}</small> : null}
        {remedy ? (
          <>
            <button
              type="button"
              className="connection-error__disclose"
              aria-expanded={raw}
              onClick={() => setRaw((value) => !value)}
            >
              <ChevronRightIcon size={13} />
              {copy.rawLabel}
            </button>
            {/* Collapsed by grid rows alone, so keep the raw text out of the accessibility tree. */}
            <div className="connection-error__raw" data-open={raw} inert={!raw} aria-hidden={!raw || undefined}>
              <code>{message}</code>
            </div>
          </>
        ) : null}
      </div>
    </li>
  );
}
