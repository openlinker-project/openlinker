/**
 * Order Pipeline Summary Query Hook
 *
 * Fetches the Start page's order pipeline from GET /orders/pipeline-summary
 * (#4552): new, to pack, packed, shipped, delivered, failed and dispatch due
 * in the window. Mirrors the SLA-summary hook.
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { OrderPipelineSummary, OrderPipelineSummaryFilters } from '../api/orders.types';
import { useApiClient } from '../../../app/api/api-client-provider';

export function useOrderPipelineSummaryQuery(
  filters?: OrderPipelineSummaryFilters,
  options?: { refetchInterval?: number | false },
): UseQueryResult<OrderPipelineSummary> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: ordersQueryKeys.pipelineSummary(filters),
    queryFn: () => apiClient.orders.pipelineSummary(filters),
    ...options,
  });
}
