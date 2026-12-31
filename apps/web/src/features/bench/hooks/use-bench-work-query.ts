/**
 * Bench work query (#2416, `W3b-3`)
 *
 * ## It polls, because the copy promises it does
 *
 * The surface says *"New work turns up here on its own — you do not need to
 * refresh"*. A query without an interval makes that a promise nothing keeps,
 * and a bench screen left open through a shift would show a frozen list beside
 * a sentence claiming otherwise. Thirty seconds: work arrives at the pace a
 * marketplace poll ingests it, and a packer glancing up mid-parcel should not
 * see the list move under them more often than that.
 *
 * ## It stops while the bench is locked
 *
 * `enabled` follows the session. The idle lock CLEARS the session (#2413), so
 * without this the poll would keep firing unauthenticated requests at a bench
 * nobody is standing at — and would repopulate a cache the lock deliberately
 * emptied.
 *
 * ## Two reads, one of them narrowed (#4667)
 *
 * `useBenchWorkQuery` is the whole bench: a scan has to find a parcel of a sales
 * space that is filtered out. `useBenchQueueQuery` is what the queue lists, and
 * the SERVER narrows it, because the list is capped and a filter over a capped
 * list misses parcels. With no sales space chosen the two are one cache entry.
 *
 * @module apps/web/src/features/bench/hooks
 */
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { useSession } from '../../../shared/auth/use-session';
import { benchQueryKeys } from '../api/bench-work.query-keys';
import type { BenchWorkList } from '../api/bench-work.types';
import { inBenchSalesSpace } from '../lib/bench-work-presentation';
import { useBenchSalesSpace } from './bench-sales-space-context';

/** How often the bench re-reads its work. See the module docblock. */
export const BENCH_WORK_REFETCH_INTERVAL_MS = 30_000;

export const useBenchWorkQuery = (): UseQueryResult<BenchWorkList> => useWorkList(null);

export const useBenchQueueQuery = (): UseQueryResult<BenchWorkList> =>
  useWorkList(useBenchSalesSpace().salesSpaceId);

function useWorkList(salesSpaceId: string | null): UseQueryResult<BenchWorkList> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { session } = useSession();
  // The same predicate `useBenchIdentity` uses, and for the same reason: an
  // anonymous session is what the idle lock leaves behind, and polling through
  // it would fire unauthenticated reads at a bench nobody is standing at.
  const signedIn = session.user !== null && session.user !== undefined;

  return useQuery({
    queryKey: benchQueryKeys.work(salesSpaceId),
    queryFn: () => apiClient.bench.listWork(salesSpaceId),
    // Until the narrowed list answers: its rows out of the whole bench, so the column does not blink.
    placeholderData: () => {
      const all = queryClient.getQueryData<BenchWorkList>(benchQueryKeys.work());
      if (all === undefined) return undefined;
      const works = [...inBenchSalesSpace(all.works, salesSpaceId)];
      return { ...all, works, total: works.length };
    },
    enabled: signedIn,
    refetchInterval: signedIn ? BENCH_WORK_REFETCH_INTERVAL_MS : false,
    // A packer returning to the terminal should see the truth immediately,
    // not up to half a minute of a stale queue.
    refetchOnWindowFocus: true,
  });
}
