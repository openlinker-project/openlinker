/**
 * Connection Diagnostics Response DTO
 *
 * Aggregated operational summary for a single connection. Combines connection
 * status with recent sync job activity to give the FE a single read endpoint
 * for per-connection diagnostics.
 *
 * **`lastSucceededAt` / `lastFailedAt` are NOT `sync_jobs`-only (#3179).** A
 * document registration IS activity on the connection whether or not the
 * `sync_jobs` row that dispatched it still sits inside this read's own
 * 10-row recency window, and a connection that has genuinely registered
 * documents must never read "Never" - the unqualified claim this DTO makes,
 * unlike `ConnectionSyncStatusPanel`'s honestly-windowed "None in the last
 * week". `fromDomain` therefore folds in the connection's own
 * `FiscalRegistrationRecord` / `InvoiceRecord` history alongside the sync-job
 * one and reports whichever source observed the most recent success/failure.
 * The `recentJobs` table stays `sync_jobs`-only - it is a job-orchestration
 * view, not a document ledger.
 *
 * **The three reads are independently fallible, and a failure must never
 * read as a confirmed zero.** `ConnectionDiagnosticsService` reads sync jobs,
 * fiscal registrations and invoices via `Promise.allSettled` rather than
 * `Promise.all` (#3179) — a fiscalization- or invoicing-table outage must
 * not take down the whole diagnostics panel the way it would if any one of
 * the three `Promise.all` legs rejected. A rejected read is folded in as `[]`
 * (no observations lost from it, because there were none to lose) and its
 * source is named in `unreadableSources` — the `analytics-trust` /
 * `catalog-trust` / `sync-status` precedent of a distinct `unknown` rather
 * than a silently healthy-looking zero.
 *
 * That field is RENDERED, not merely modelled: `ConnectionDiagnosticsPanel`
 * shows "Unknown" rather than "Never" behind a `null` timestamp while any
 * source is unreadable, and states which ones it could not read. A field
 * nothing reads would be a guarantee nobody has, and the panel printing a
 * flat "Never" for a source it failed to read is the same false claim #3179
 * exists to remove, from a different cause.
 *
 * **`recentErrors` is newest-first across all three sources**, not
 * source-ordered: the panel renders the array verbatim, so a concatenated
 * order would sit a month-old job error above today's invoice failure with
 * nothing to indicate it.
 *
 * **A failure a later run fixed is not a failure any more (#4530).** A job
 * failure counts toward `lastFailedAt` / `recentErrors` until it is fixed:
 * by its own run ending in success, or - only for a recurring,
 * connection-wide job type (`isConnectionWideJobType`) - by a newer success
 * of the same type on this connection. A fixed failure is reported through
 * `lastSupersededFailureAt` and each row's `supersededAt`. A per-entity job
 * (one order, offer, product) stays open, because a success for another
 * entity says nothing about the one that failed. Invoice and fiscal failures
 * have no "next run of the same job" and keep counting as before.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { isConnectionWideJobType, type SyncJobEntity as SyncJob } from '@openlinker/core/sync';
import type { FiscalRegistrationRecord } from '@openlinker/core/fiscalization';
import type { InvoiceRecord } from '@openlinker/core/invoicing';
import {
  ConnectionDiagnosticsSourceValues,
  isRecurringBusinessFailure,
  type ConnectionDiagnosticsSource,
} from '../../application/types/connection-diagnostics.types';

export class RecentJobSummaryDto {
  @ApiProperty({ description: 'Job UUID' })
  id!: string;

  @ApiProperty({ description: 'Job type identifier' })
  jobType!: string;

  @ApiProperty({ description: 'Job status', example: 'succeeded' })
  status!: string;

  @ApiProperty({ description: 'Number of execution attempts' })
  attempts!: number;

  @ApiProperty({ description: 'Creation timestamp (ISO 8601)' })
  createdAt!: string;

  @ApiProperty({ description: 'Last update timestamp (ISO 8601)' })
  updatedAt!: string;

  @ApiProperty({ description: 'Last error message, if any', nullable: true })
  lastError!: string | null;

  @ApiProperty({
    description:
      "Business result of a succeeded run: 'ok' or 'business_failure' (the run ended without " +
      'doing its work); null while the job has not finished or for a row that predates the field.',
    nullable: true,
  })
  outcome!: string | null;

  @ApiProperty({
    description:
      "When this job's failure stopped being current (ISO 8601); null while it is still open " +
      '(#4530). A succeeded job that recorded an error carries its own updatedAt. A failed job of a ' +
      'recurring, connection-wide type carries the time a newer run of the same type succeeded; a ' +
      'failed per-entity job (one order, offer, product) stays null until its own run succeeds.',
    nullable: true,
  })
  supersededAt!: string | null;

  /**
   * Maps one job, marking it superseded when its own run ended in success or a
   * newer success of the same job type exists in `latestSuccessByJobType`.
   */
  static fromJob(
    job: JobFields,
    latestSuccessByJobType: ReadonlyMap<string, Date>
  ): RecentJobSummaryDto {
    const dto = new RecentJobSummaryDto();
    dto.id = job.id;
    dto.jobType = job.jobType;
    dto.status = job.status;
    dto.attempts = job.attempts;
    dto.createdAt = new Date(job.createdAt).toISOString();
    dto.updatedAt = new Date(job.updatedAt).toISOString();
    dto.lastError = job.lastError ?? null;
    dto.outcome = job.outcome ?? null;
    dto.supersededAt = supersededAt(job, latestSuccessByJobType)?.toISOString() ?? null;
    return dto;
  }
}

/**
 * When a job's failure stopped being current (#4530): its own success, or -
 * for a recurring, connection-wide job type only - the newest success of the
 * same type when that ended after this job did. `null` for a job that never
 * failed or whose failure is still open.
 */
export function supersededAt(
  job: JobFields,
  latestSuccessByJobType: ReadonlyMap<string, Date>
): Date | null {
  if (!jobFailed(job)) return null;
  const endedAt = new Date(job.updatedAt);
  if (job.status === 'succeeded' && !isRecurringBusinessFailure(job)) return endedAt;
  // A per-entity job is fixed only by its own run: another order's success fixes nothing here.
  if (!isConnectionWideJobType(job.jobType)) return null;
  const latest = latestSuccessByJobType.get(job.jobType);
  return latest && latest.getTime() > endedAt.getTime() ? latest : null;
}

function jobFailed(job: JobFields): boolean {
  return (
    job.status === 'dead' || (job.lastError ?? null) !== null || isRecurringBusinessFailure(job)
  );
}

/** The fields of a job the summary reads; both the entity and the persisted shape satisfy it. */
type JobFields = Pick<
  SyncJob,
  'id' | 'jobType' | 'status' | 'attempts' | 'createdAt' | 'updatedAt' | 'lastError' | 'outcome'
>;

/** One (timestamp, message) observation, from whichever source produced it. */
interface Observation {
  at: Date;
  message: string | null;
}

export class ConnectionDiagnosticsResponseDto {
  @ApiProperty({ description: 'Connection UUID' })
  connectionId!: string;

  @ApiProperty({ description: 'Human-readable connection name' })
  connectionName!: string;

  @ApiProperty({ description: 'Connection status', example: 'active' })
  connectionStatus!: string;

  @ApiProperty({
    description:
      'Timestamp of the last succeeded activity on this connection (ISO 8601), or null if none. ' +
      'Considers sync jobs AND any document (invoice / fiscal receipt) this connection has ' +
      'registered, whichever is more recent.',
    nullable: true,
  })
  lastSucceededAt!: string | null;

  @ApiProperty({
    description:
      'Timestamp of the last failed activity on this connection (ISO 8601), or null if none. ' +
      'Considers sync jobs AND any document (invoice / fiscal receipt) this connection has ' +
      'failed to register, whichever is more recent.',
    nullable: true,
  })
  lastFailedAt!: string | null;

  @ApiProperty({
    description:
      'Timestamp of the newest failure that has since been fixed by a later run ' +
      '(ISO 8601), or null. Lets the client say "nothing open, last error was X" (#4530).',
    nullable: true,
  })
  lastSupersededFailureAt!: string | null;

  @ApiProperty({
    description:
      'Error messages from recent failures that are still open (not fixed by a later run)',
    type: [String],
  })
  recentErrors!: string[];

  @ApiProperty({
    description: 'Last 10 sync jobs for this connection, newest first',
    type: [RecentJobSummaryDto],
  })
  recentJobs!: RecentJobSummaryDto[];

  @ApiProperty({
    description:
      'Which of the three activity sources (sync jobs, fiscal registrations, invoices) could ' +
      'NOT be read for this response. A non-empty list means lastSucceededAt / lastFailedAt / ' +
      'recentErrors are computed from the remaining, readable sources only - a null timestamp ' +
      'here is NOT a confirmed absence of activity and must not be rendered as "Never".',
    type: [String],
    enum: ConnectionDiagnosticsSourceValues,
    isArray: true,
  })
  unreadableSources!: ConnectionDiagnosticsSource[];

  static fromDomain(
    connection: Connection,
    recentJobs: SyncJob[],
    recentFiscalRegistrations: FiscalRegistrationRecord[] = [],
    recentInvoices: InvoiceRecord[] = [],
    unreadableSources: ConnectionDiagnosticsSource[] = [],
    latestSuccessByJobType: ReadonlyMap<string, Date> = new Map()
  ): ConnectionDiagnosticsResponseDto {
    const dto = new ConnectionDiagnosticsResponseDto();
    dto.connectionId = connection.id;
    dto.connectionName = connection.name;
    dto.connectionStatus = connection.status;

    const succeededJobs = recentJobs.filter(
      (j) => j.status === 'succeeded' && !isRecurringBusinessFailure(j)
    );
    // 'failed' status is never written — markFailed() re-queues jobs as 'queued'.
    // Capture dead jobs and any retrying job that has a recorded error.
    const failedJobs = recentJobs.filter(jobFailed);

    const succeeded: Observation[] = succeededJobs.map((j) => ({
      at: new Date(j.updatedAt),
      message: null,
    }));
    // A fixed failure is history, not a fault (#4530):
    // it moves to `superseded` and stays out of lastFailedAt / recentErrors.
    const failed: Observation[] = [];
    const superseded: Observation[] = [];
    for (const j of failedJobs) {
      const observation = { at: new Date(j.updatedAt), message: j.lastError ?? null };
      (supersededAt(j, latestSuccessByJobType) ? superseded : failed).push(observation);
    }

    for (const record of recentFiscalRegistrations) {
      if (record.status === 'registered') {
        succeeded.push({ at: record.registeredAt ?? record.updatedAt, message: null });
      } else if (record.status === 'failed') {
        failed.push({ at: record.updatedAt, message: record.failureReason ?? null });
      }
    }

    for (const record of recentInvoices) {
      if (record.status === 'issued') {
        succeeded.push({ at: record.issuedAt ?? record.updatedAt, message: null });
      } else if (record.status === 'failed') {
        failed.push({ at: record.updatedAt, message: record.failureReason ?? null });
      }
    }

    // Newest-first, ACROSS sources. The three lists above are appended in
    // source order, so an unsorted `recentErrors` would put a month-old job
    // error above today's invoice failure with nothing on the panel — which
    // renders the array verbatim — to indicate it. `Array.prototype.sort` is
    // stable, so observations sharing an instant keep their source order.
    const failedNewestFirst = [...failed].sort((a, b) => b.at.getTime() - a.at.getTime());

    dto.lastSucceededAt = mostRecent(succeeded)?.at.toISOString() ?? null;
    dto.lastFailedAt = failedNewestFirst[0]?.at.toISOString() ?? null;
    dto.lastSupersededFailureAt = mostRecent(superseded)?.at.toISOString() ?? null;

    dto.recentErrors = failedNewestFirst
      .map((f) => f.message)
      .filter((message): message is string => message !== null && message !== undefined);

    dto.recentJobs = recentJobs.map((j) => RecentJobSummaryDto.fromJob(j, latestSuccessByJobType));

    dto.unreadableSources = unreadableSources;

    return dto;
  }
}

/** The observation with the latest `at`, or `undefined` for an empty list. */
function mostRecent(observations: Observation[]): Observation | undefined {
  return observations.reduce<Observation | undefined>((latest, current) => {
    if (latest === undefined || current.at.getTime() > latest.at.getTime()) {
      return current;
    }
    return latest;
  }, undefined);
}
