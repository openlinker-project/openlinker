/**
 * Undo processing without a product, while no sales document exists (#4461)
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { UnmatchedLinesWriteResult } from '../api/orders.types';

export function useUndoUnmatchedAcceptanceMutation(): UseMutationResult<
  UnmatchedLinesWriteResult,
  Error,
  string
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (internalOrderId) => apiClient.orders.undoUnmatchedAcceptance(internalOrderId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ordersQueryKeys.all });
    },
  });
}
