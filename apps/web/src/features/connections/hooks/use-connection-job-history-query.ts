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

/**
 * Offset of the next page, or undefined when every job has been read.
 *
 * Only the first page carries the total; later pages report null. A job that
 * arrives between pages shifts the list down, so a later page repeats rows
 * the table already shows. Each repeat pushes one older job past the offset
 * the total alone would stop at, so the bound grows by the repeats seen.
 */
export function nextJobHistoryOffset(pages: ConnectionJobHistory[]): number | undefined {
  const items = pages.flatMap((page) => page.items);
  const repeats = items.length - new Set(items.map((job) => job.id)).size;
  return items.length < (pages[0]?.total ?? 0) + repeats ? items.length : undefined;
}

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
    getNextPageParam: (_last, pages) => nextJobHistoryOffset(pages),
    // A filter change keeps the old rows on screen until the new ones arrive,
    // so the accordion does not collapse to a loader and jump.
    placeholderData: keepPreviousData,
    enabled,
  });
}
