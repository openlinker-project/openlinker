/**
 * The buyer-message inbox (#3609).
 *
 * @module apps/web/src/features/buyer-messages/hooks
 */
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { buyerMessagesQueryKeys } from '../api/buyer-messages.query-keys';
import type { BuyerInboxPage, BuyerInboxParams } from '../api/buyer-messages.types';

export function useBuyerInboxQuery(params: BuyerInboxParams): UseQueryResult<BuyerInboxPage> {
  const api = useApiClient();
  return useQuery({
    queryKey: buyerMessagesQueryKeys.inbox(params),
    queryFn: () => api.buyerMessages.inbox(params),
    placeholderData: keepPreviousData,
  });
}
