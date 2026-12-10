import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { OrderRecord } from '../api/orders.types';
import { hasPendingShippingNotice } from '../lib/shipping-notice-rows';
import { useApiClient } from '../../../app/api/api-client-provider';

/** `pollMs` lets a caller keep the order fresh while it waits for a job to land (#4461). */
export function useOrderQuery(
  internalOrderId: string,
  pollMs: number | false = false
): UseQueryResult<OrderRecord> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: ordersQueryKeys.detail(internalOrderId),
    queryFn: () => apiClient.orders.getById(internalOrderId),
    enabled: Boolean(internalOrderId),
    // While a shipping notice is still being sent the page keeps asking, and stops by itself once none is pending (#4382).
    refetchInterval: (query) => (hasPendingShippingNotice(query.state.data?.shippingNotice) ? 5000 : pollMs),
  });
}
