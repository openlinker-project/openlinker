/**
 * The permission a connection's latest refused job named (#4459)
 *
 * Feeds the missing-permission badge, banner and Health dot on the connection
 * page. It must clear once the operator has granted the permission, so a
 * refusal only counts while it is still the latest news for its own job type.
 *
 * @module apps/web/src/features/connections/hooks
 */
import type { ConnectionDiagnostics } from '../api/connections.types';
import { missingPermissionOf } from '../lib/error-remedy';
import { useConnectionDiagnosticsQuery } from './use-connection-diagnostics-query';

export interface RecentMissingPermission {
  label: string;
  code: string;
}

/**
 * A permission usually blocks one area only, while the rest of the connection
 * keeps working. So the rule is per job type: a type whose newest job was
 * refused for a missing permission flags the connection, and only a later job
 * of that same type succeeding clears it. A success of another type, or a newer
 * unrelated error, says nothing about this permission.
 */
export function recentMissingPermissionOf(
  diagnostics: ConnectionDiagnostics | undefined,
): RecentMissingPermission | null {
  if (diagnostics === undefined) return null;
  const newestByType = new Map<string, ConnectionDiagnostics['recentJobs'][number]>();
  for (const job of diagnostics.recentJobs) {
    const seen = newestByType.get(job.jobType);
    if (seen === undefined || Date.parse(job.updatedAt) > Date.parse(seen.updatedAt)) {
      newestByType.set(job.jobType, job);
    }
  }
  const refused = [...newestByType.values()]
    .filter((job) => job.status !== 'succeeded' && job.lastError !== null)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .map((job) => missingPermissionOf(job.lastError ?? ''))
    .find((permission) => permission !== null);
  return refused ?? null;
}

/** Pass `undefined` to skip the read, e.g. while the connection is loading. */
export function useRecentMissingPermission(connectionId: string | undefined): RecentMissingPermission | null {
  const diagnostics = useConnectionDiagnosticsQuery(connectionId);
  return recentMissingPermissionOf(diagnostics.data);
}
