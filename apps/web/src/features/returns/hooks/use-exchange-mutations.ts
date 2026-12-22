/**
 * Settling a return as an exchange (#4624 E5), and resolving one that ended
 * in doubt.
 *
 * Both refresh the return, the returns list and the orders: an exchange makes
 * a new order and changes what the return page may offer next. Without the
 * refresh an even swap (nothing left to refund, so no refund follows) left the
 * page offering "Wymiana" again, and a second click made a second order.
 * `onSettled`, not `onSuccess`: an in-doubt answer has still claimed the
 * exchange, and the page must show it.
 *
 * @module apps/web/src/features/returns/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { returnsQueryKeys } from '../api/returns.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

export interface CreateExchangeInput {
  connectionId: string;
  items: Array<{ variantId: string; quantity: number }>;
  acknowledgeTopUp?: boolean;
}

export interface CreatedExchange {
  connectionId: string;
  externalOrderId: string;
  value: number;
  currency: string;
  topUp: number;
}

export type ResolveExchangeInput = { externalOrderId: string } | { notCreated: true };

function useRefresh(returnId: string): () => Promise<void> {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: returnsQueryKeys.detail(returnId) }),
      queryClient.invalidateQueries({ queryKey: returnsQueryKeys.all }),
      queryClient.invalidateQueries({ queryKey: ['orders'] }),
    ]);
  };
}

export function useCreateExchangeMutation(
  returnId: string
): UseMutationResult<CreatedExchange, Error, CreateExchangeInput> {
  const apiClient = useApiClient();
  const refresh = useRefresh(returnId);
  return useMutation({
    mutationFn: (input) => apiClient.returns.createExchange(returnId, input),
    onSettled: refresh,
  });
}

export function useResolveExchangeMutation(
  returnId: string
): UseMutationResult<{ externalOrderId: string | null }, Error, ResolveExchangeInput> {
  const apiClient = useApiClient();
  const refresh = useRefresh(returnId);
  return useMutation({
    mutationFn: (input) => apiClient.returns.resolveExchange(returnId, input),
    onSettled: refresh,
  });
}
