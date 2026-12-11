/**
 * The permission a connection's latest refused job named (#4459)
 *
 * Feeds the missing-permission badge, banner and Health dot on the connection
 * page. It must clear once the operator has granted the permission, so a
 * refusal only counts while it is still the connection's latest news.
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
 * Errors carry no timestamp, so a success newer than the last failure means
 * every listed error predates it; otherwise only the newest error is read,
 * because an older one may be from before a fix.
 */
export function recentMissingPermissionOf(
  diagnostics: ConnectionDiagnostics | undefined,
): RecentMissingPermission | null {
  if (diagnostics === undefined) return null;
  const { lastSucceededAt, lastFailedAt, recentErrors } = diagnostics;
  if (lastSucceededAt !== null && (lastFailedAt === null || Date.parse(lastSucceededAt) >= Date.parse(lastFailedAt))) {
    return null;
  }
  const newest = recentErrors[0];
  return newest === undefined ? null : missingPermissionOf(newest);
}

/** Pass `undefined` to skip the read, e.g. while the connection is loading. */
export function useRecentMissingPermission(connectionId: string | undefined): RecentMissingPermission | null {
  const diagnostics = useConnectionDiagnosticsQuery(connectionId);
  return recentMissingPermissionOf(diagnostics.data);
}
