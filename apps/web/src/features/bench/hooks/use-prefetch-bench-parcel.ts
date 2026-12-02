/**
 * Reading a parcel ahead (#4361)
 *
 * The parcel switch decides between a quick swap and a skeleton by how long the read takes, so the
 * page starts the read itself, into the same cache entry the parcel pane then mounts onto. A fast
 * read therefore finds its data already there and never shows a skeleton.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { benchQueryKeys } from '../api/bench-work.query-keys';

/** Resolves when the read has settled, whichever way it went: the pane shows a failure itself. */
export function usePrefetchBenchParcel(): (workId: string) => Promise<void> {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();
  return (workId: string) =>
    queryClient.prefetchQuery({
      queryKey: benchQueryKeys.parcel(workId),
      queryFn: () => apiClient.bench.getParcel(workId),
      staleTime: 5_000,
    });
}
