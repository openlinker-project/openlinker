import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import type { ConnectionsApi } from '../api/connections.api';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * One change to the products of a shop (#4729): start a check, link pairs or undo a
 * link. All of them change the same overview and rows, so they share one hook.
 */
export function useShopProductLinkAction<TInput = void, TResult = void>(
  connectionId: string,
  action: (api: ConnectionsApi, input: TInput) => Promise<TResult>
): UseMutationResult<TResult, Error, TInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: TInput) => action(apiClient.connections, input),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: connectionsQueryKeys.shopProductLinks(connectionId),
      }),
  });
}
