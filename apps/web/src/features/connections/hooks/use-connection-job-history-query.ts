/**
 * Connection job history query (#4530)
 *
 * Pages through a connection's last-7-days job history, ten jobs at a time,
 * for the Health tab's history accordion. Disabled until the accordion opens,
 * so a closed section costs no request.
 *
 * @module features/connections/hooks
 */
import {
  keepPreviousData,
  useInfiniteQuery,
  type InfiniteData,
  type UseInfiniteQueryResult,
} from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import type { ConnectionJobHistory, ConnectionJobHistoryResult } from '../api/connections.types';

export const CONNECTION_JOB_HISTORY_PAGE_SIZE = 10;

export function useConnectionJobHistoryQuery(
  connectionId: string,
  result: ConnectionJobHistoryResult,
  jobType: string,
  enabled: boolean,
): UseInfiniteQueryResult<InfiniteData<ConnectionJobHistory, number>> {
  const apiClient = useApiClient();
  return useInfiniteQuery({
    queryKey: connectionsQueryKeys.jobHistory(connectionId, result, jobType),
    queryFn: ({ pageParam }) =>
      apiClient.connections.getJobHistory(connectionId, {
        result,
        jobType: jobType || undefined,
        limit: CONNECTION_JOB_HISTORY_PAGE_SIZE,
        offset: pageParam,
      }),
    initialPageParam: 0,
    // Only the first page carries the total; later pages report null.
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.items.length, 0);
      return loaded < (pages[0]?.total ?? 0) ? loaded : undefined;
    },
    // A filter change keeps the old rows on screen until the new ones arrive,
    // so the accordion does not collapse to a loader and jump.
    placeholderData: keepPreviousData,
    enabled,
  });
}
