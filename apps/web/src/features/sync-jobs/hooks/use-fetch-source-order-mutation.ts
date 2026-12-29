/**
 * useFetchSourceOrderMutation
 *
 * Queues a fetch of one order from its source (#4458). Invalidates the job
 * list so the new job shows up, and the preview so a reopened dialog sees the
 * job as in progress.
 *
 * @module apps/web/src/features/sync-jobs/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { syncJobsQueryKeys } from '../api/sync.query-keys';
import type { SourceOrderSyncResult } from '../api/sync.api';

export interface FetchSourceOrderInput {
  connectionId: string;
  reference: string;
}

export function useFetchSourceOrderMutation(): UseMutationResult<
  SourceOrderSyncResult,
  Error,
  FetchSourceOrderInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ connectionId, reference }: FetchSourceOrderInput) =>
      apiClient.syncJobs.fetchSourceOrder(connectionId, reference),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: syncJobsQueryKeys.all });
    },
  });
}
