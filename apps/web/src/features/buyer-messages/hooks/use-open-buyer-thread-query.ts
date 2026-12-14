/**
 * Open one thread (#3609). Opening fetches the messages from the channel and
 * marks the thread read, so the inbox and the orders list are refreshed after.
 *
 * @module apps/web/src/features/buyer-messages/hooks
 */
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import { buyerMessagesQueryKeys } from '../api/buyer-messages.query-keys';
import type { OpenedBuyerThread } from '../api/buyer-messages.types';

export function useOpenBuyerThreadQuery(
  threadId: string | null
): UseQueryResult<OpenedBuyerThread> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: buyerMessagesQueryKeys.thread(threadId ?? ''),
    queryFn: () => api.buyerMessages.openThread(threadId ?? ''),
    enabled: Boolean(threadId),
    retry: false,
  });
  const openedAt = query.dataUpdatedAt;
  useEffect(() => {
    if (!openedAt) return;
    void queryClient.invalidateQueries({ queryKey: ['buyer-messages', 'inbox'] });
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
  }, [openedAt, queryClient]);
  return query;
}
