/**
 * Unmatched order lines query (#4461)
 *
 * The lines of an order that match no catalogue product, and the lines an
 * operator processed without one. Read only when it can answer something: the
 * order waits for a match, or a line already carries the synthetic product id.
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { UnmatchedLinesResult } from '../api/orders.types';

export function useUnmatchedLinesQuery(
  internalOrderId: string | undefined,
  enabled: boolean,
  pollMs: number | false = false,
): UseQueryResult<UnmatchedLinesResult> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: ordersQueryKeys.unmatchedLines(internalOrderId ?? ''),
    queryFn: () => apiClient.orders.getUnmatchedLines(internalOrderId as string),
    enabled: Boolean(internalOrderId) && enabled,
    refetchInterval: pollMs,
  });
}
