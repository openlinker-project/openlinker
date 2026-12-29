/**
 * Open one thread (#3609). The read has no side effects: marking it read is a
 * separate write (`useMarkBuyerThreadReadMutation`), so a viewer can open it.
 *
 * @module apps/web/src/features/buyer-messages/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { buyerMessagesQueryKeys } from '../api/buyer-messages.query-keys';
import type { OpenedBuyerThread } from '../api/buyer-messages.types';

export function useOpenBuyerThreadQuery(
  threadId: string | null
): UseQueryResult<OpenedBuyerThread> {
  const api = useApiClient();
  return useQuery({
    queryKey: buyerMessagesQueryKeys.thread(threadId ?? ''),
    queryFn: () => api.buyerMessages.openThread(threadId ?? ''),
    enabled: Boolean(threadId),
    retry: false,
  });
}
