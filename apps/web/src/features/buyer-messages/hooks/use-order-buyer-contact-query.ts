/**
 * The order page's contact card data (#3609).
 *
 * @module apps/web/src/features/buyer-messages/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { buyerMessagesQueryKeys } from '../api/buyer-messages.query-keys';
import type { OrderBuyerContact } from '../api/buyer-messages.types';

export function useOrderBuyerContactQuery(
  internalOrderId: string
): UseQueryResult<OrderBuyerContact> {
  const api = useApiClient();
  return useQuery({
    queryKey: buyerMessagesQueryKeys.orderContact(internalOrderId),
    queryFn: () => api.buyerMessages.orderContact(internalOrderId),
    enabled: Boolean(internalOrderId),
  });
}
