/**
 * The parcel view of one return (#4624): buyer, channel, display number, and
 * per line the picture and the price paid. Shared with the receive screen
 * through one query key, so receiving and the return page never disagree.
 *
 * @module apps/web/src/features/returns/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { ReturnReceiveView } from '../api/return-receive.api';

export const returnReceiveViewKey = (returnId: string) => ['returns', 'receive-view', returnId] as const;

export function useReturnReceiveViewQuery(returnId: string): UseQueryResult<ReturnReceiveView> {
  const api = useApiClient().returnReceive;
  return useQuery({
    queryKey: returnReceiveViewKey(returnId),
    queryFn: () => api.view(returnId),
    enabled: returnId !== '',
  });
}
