/**
 * useSourceOrderPreviewQuery
 *
 * Asks the order source about one pasted order (#4458). Self-disables until a
 * reference is given. A 404 (no such order) and a 502 (source unreachable) are
 * the query's error state and are not retried: the dialog tells them apart and
 * offers "Check again" itself.
 *
 * @module apps/web/src/features/sync-jobs/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { syncJobsQueryKeys } from '../api/sync.query-keys';
import type { SourceOrderPreview } from '../api/sync.api';

export function useSourceOrderPreviewQuery(
  connectionId: string,
  reference: string | null
): UseQueryResult<SourceOrderPreview> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: syncJobsQueryKeys.sourceOrderPreview(connectionId, reference ?? ''),
    // Guarded by `enabled`: the reference is non-empty whenever this runs.
    queryFn: () => apiClient.syncJobs.previewSourceOrder(connectionId, reference as string),
    enabled: Boolean(reference),
    retry: false,
    staleTime: 0,
  });
}
