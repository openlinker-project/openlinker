/**
 * Connection Diagnostics Types
 *
 * The composed per-connection activity read behind `GET
 * /connections/:id/diagnostics` (#3179): the connection itself plus the three
 * independently-fallible activity sources the response folds together, and
 * the closed vocabulary naming any of them that could not be read.
 *
 * Declared here rather than beside the response DTO because the app-layer
 * `ConnectionDiagnosticsService` produces this shape and the interface layer
 * consumes it — an application type imported from `http/dto` would invert the
 * layer direction `docs/engineering-standards.md` § Layer Dependencies fixes.
 *
 * @module apps/api/src/integrations/application/types
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import { isConnectionWideJobType } from '@openlinker/core/sync';
import type {
  ConnectionJobHistoryPage,
  ConnectionJobHistoryResult,
  JobType,
  SyncJobEntity as SyncJob,
} from '@openlinker/core/sync';
import type { FiscalRegistrationRecord } from '@openlinker/core/fiscalization';
import type { InvoiceRecord } from '@openlinker/core/invoicing';

/**
 * The three independently-read activity sources the diagnostics response
 * folds together. Named here (rather than left as ad hoc strings) so
 * `unreadableSources` carries a closed, FE-narrowable vocabulary.
 */
export const ConnectionDiagnosticsSourceValues = [
  'syncJobs',
  'fiscalRegistrations',
  'invoices',
] as const;
export type ConnectionDiagnosticsSource = (typeof ConnectionDiagnosticsSourceValues)[number];

/**
 * One connection's diagnostics reads, already degraded.
 *
 * A source that could not be read contributes an EMPTY list and is named in
 * `unreadableSources` — never a rejection, and never a silently healthy-looking
 * zero. Every consumer must therefore treat a `null` timestamp derived from
 * these lists as a confirmed absence ONLY while `unreadableSources` is empty.
 */
export interface ConnectionDiagnosticsReads {
  connection: Connection;
  recentJobs: SyncJob[];
  recentFiscalRegistrations: FiscalRegistrationRecord[];
  recentInvoices: InvoiceRecord[];
  unreadableSources: ConnectionDiagnosticsSource[];
  /**
   * When each job type last succeeded on the connection (#4530), read together
   * with `recentJobs` so a failure a later run fixed is not reported as open.
   */
  latestSuccessByJobType: ReadonlyMap<string, Date>;
}

/** How far back the Health tab's job history reaches (#4530). */
export const CONNECTION_JOB_HISTORY_WINDOW_DAYS = 7;

/** One request for a page of a connection's job history (#4530). */
export interface ConnectionJobHistoryRequest {
  result: ConnectionJobHistoryResult;
  jobType?: JobType;
  limit: number;
  offset: number;
}

/** One page of a connection's job history plus what it takes to mark fixed failures (#4530). */
export interface ConnectionJobHistory {
  since: Date;
  page: ConnectionJobHistoryPage;
  latestSuccessByJobType: ReadonlyMap<string, Date>;
}

/**
 * A recurring job that finished without doing its work: the row reads
 * `succeeded`, but the connection is not working until a later run succeeds.
 */
export function isRecurringBusinessFailure(
  job: Pick<SyncJob, 'jobType' | 'status' | 'outcome'>
): boolean {
  return (
    job.status === 'succeeded' &&
    job.outcome === 'business_failure' &&
    isConnectionWideJobType(job.jobType)
  );
}
