/**
 * Connection job columns
 *
 * The columns of a connection's job tables on the Health tab: the recent-jobs
 * table and the 7-day history beneath it share them, so a job reads the same
 * in both (#4530).
 *
 * **A failure a later run fixed reads as done.** The run itself failed, but a
 * newer run of the same job type succeeded (`supersededAt`), so the row shows a
 * green "Succeeded" with a tooltip saying so, and its error stays reachable
 * behind a muted icon. An open failure keeps a red "Failed". This applies to
 * this screen only; the sync-jobs list still shows each run's own status.
 *
 * **The error is a popover, not a paragraph.** The raw platform message is long
 * and unreadable in a table cell, so the cell shows the remedy title and the
 * popover carries what it means, what to do, the job, when, attempts and the
 * platform's own words.
 *
 * @module features/connections/components
 */
import type { ReactElement } from 'react';
import {
  ErrorIcon,
  IconWithOnHoverPopoverTooltip,
  PopoverCard,
  StatusBadge,
  type DataTableColumn,
  type StatusBadgeTone,
} from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import { jobTypeLabel } from '../../sync-jobs';
import { errorRemedyOf } from '../lib/error-remedy';
import type { RecentJobSummary } from '../api/connections.types';

function toJobStatusTone(status: string): StatusBadgeTone {
  switch (status) {
    case 'succeeded':
      return 'success';
    case 'failed':
    case 'dead':
      return 'error';
    case 'running':
      return 'info';
    default:
      return 'neutral';
  }
}

/** Whether a later run of the same job type fixed this job's failure. */
export const isFixed = (job: RecentJobSummary): boolean => (job.supersededAt ?? null) !== null;

/** Formats a job's time: today's jobs need only the hour (#4451). */
export function useJobTime(): (job: RecentJobSummary) => string {
  const format = useFormat();
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  return (job) =>
    job.updatedAt === null
      ? copy.never
      : new Date(job.updatedAt).toDateString() === new Date().toDateString()
        ? format.time(job.updatedAt)
        : format.dateTime(job.updatedAt);
}

function JobStatus({ job }: { job: RecentJobSummary }): ReactElement {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const statuses = copy.jobStatuses as Record<string, string>;
  if (job.status === 'dead') {
    return isFixed(job) ? (
      <span title={copy.supersededHint}>
        <StatusBadge tone="success" compact>{statuses.succeeded}</StatusBadge>
      </span>
    ) : (
      <span title={copy.deadHint}>
        <StatusBadge tone="error" compact>{statuses.dead}</StatusBadge>
      </span>
    );
  }
  if (job.status === 'succeeded' && job.outcome === 'business_failure' && !isFixed(job)) {
    return (
      <span title={copy.businessFailureHint}>
        <StatusBadge tone="warning" compact>{statuses.businessFailure}</StatusBadge>
      </span>
    );
  }
  return (
    <StatusBadge tone={toJobStatusTone(job.status)} compact>
      {statuses[job.status] ?? job.status}
    </StatusBadge>
  );
}

function JobError({ job, error }: { job: RecentJobSummary; error: string }): ReactElement {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const jobTime = useJobTime();
  const remedy = errorRemedyOf(error);
  const fixed = isFixed(job);
  const tone = fixed ? 'neutral' : 'error';
  const title = remedy ? copy.remedyTitle[remedy] : copy.unknownErrorTitle;
  return (
    <span className="connection-job-error">
      <IconWithOnHoverPopoverTooltip
        icon={<ErrorIcon />}
        tone={tone}
        label={interpolate(copy.errorDetails.label, { job: jobTypeLabel(job.jobType) })}
        width={380}
        align="start"
      >
        <PopoverCard
          icon={<ErrorIcon />}
          tone={tone}
          title={title}
          summary={remedy ? copy.remedy[remedy] : undefined}
          footer={fixed ? copy.errorDetails.fixedFooter : copy.errorDetails.openFooter}
        >
          <dl className="connection-job-error__meta">
            <dt>{copy.errorDetails.job}</dt>
            <dd>
              <code>{job.jobType}</code>
            </dd>
            <dt>{copy.errorDetails.when}</dt>
            <dd>{jobTime(job)}</dd>
            <dt>{copy.errorDetails.attempts}</dt>
            <dd>{job.attempts}</dd>
          </dl>
          <div className="connection-job-error__raw">
            <span>{copy.rawLabel}</span>
            <code>{error}</code>
          </div>
        </PopoverCard>
      </IconWithOnHoverPopoverTooltip>
      <span
        className={
          fixed ? 'connection-job-error__title connection-job-error__title--muted' : 'connection-job-error__title'
        }
      >
        {title}
      </span>
    </span>
  );
}

/** The five job-table columns, shared by the recent-jobs table and the history. */
export function useJobColumns(): DataTableColumn<RecentJobSummary>[] {
  const copy = useMessages('connections').connectionDiagnosticsPanel;
  const jobTime = useJobTime();
  return [
    {
      id: 'jobType',
      header: copy.columns.jobType,
      // The readable name, with the code kept as a tooltip for support tickets (#4451).
      cell: (job) => <span title={job.jobType}>{jobTypeLabel(job.jobType)}</span>,
    },
    { id: 'status', header: copy.columns.status, cell: (job) => <JobStatus job={job} /> },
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
        job.lastError ? (
          <JobError job={job} error={job.lastError} />
        ) : (
          <span className="connection-table__quiet">-</span>
        ),
    },
    {
      id: 'updated',
      header: copy.columns.updated,
      align: 'right',
      cell: (job) => <span className="connection-table__num">{jobTime(job)}</span>,
    },
  ];
}
