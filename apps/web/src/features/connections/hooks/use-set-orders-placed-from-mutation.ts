import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import type { OrdersPlacedFromResult } from '../api/connections.types';

interface SetOrdersPlacedFromInput {
  connectionId: string;
  /** ISO date-time, or null to remove the floor. */
  placedFrom: string | null;
}

/**
 * Set or remove a connection's floor "orders placed from" (#4776). The
 * sync-status read is invalidated so the Order sync panel shows the new floor.
 */
export function useSetOrdersPlacedFromMutation(): UseMutationResult<
  OrdersPlacedFromResult,
  Error,
  SetOrdersPlacedFromInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ connectionId, placedFrom }: SetOrdersPlacedFromInput) =>
      apiClient.connections.setOrdersPlacedFrom(connectionId, placedFrom),
    onSuccess: async (_result, { connectionId }) => {
      await queryClient.invalidateQueries({
        queryKey: connectionsQueryKeys.syncStatus(connectionId),
      });
    },
  });
}
