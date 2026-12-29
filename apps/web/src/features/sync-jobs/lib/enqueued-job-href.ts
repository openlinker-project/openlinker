/**
 * Enqueued job href
 *
 * Where "View job" points after a manual enqueue (#4516). The enqueue
 * response carries a stream entry id, not the job UUID, so the job is
 * resolved by the idempotency key it was enqueued under. Until the worker has
 * created the row (or if the lookup fails) the link falls back to the jobs
 * list filtered to this connection and job type - the #1366 webhook pattern -
 * so it is never a dead page.
 *
 * @module apps/web/src/features/sync-jobs/lib
 */
import type { SyncJobsApi } from '../api/sync.api';

export interface EnqueuedJobRef {
  idempotencyKey: string;
  connectionId: string;
  jobType: string;
}

export async function resolveEnqueuedJobHref(
  api: Pick<SyncJobsApi, 'lookupJobByIdempotencyKey'>,
  ref: EnqueuedJobRef
): Promise<string> {
  try {
    const job = await api.lookupJobByIdempotencyKey(ref.idempotencyKey);
    return `/jobs-logs/${job.id}`;
  } catch {
    const params = new URLSearchParams({ connectionId: ref.connectionId, jobType: ref.jobType });
    return `/jobs-logs?${params.toString()}`;
  }
}
