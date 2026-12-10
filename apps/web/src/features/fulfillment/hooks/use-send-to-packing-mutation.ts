/**
 * Send one order to packing (#4463)
 *
 * Calls the single-order action, then invalidates the order and the fulfilment
 * reads so the tasks card and the routing panel show what routing decided.
 *
 * @module apps/web/src/features/fulfillment/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys, type SendOrderToPackingResult } from '../../orders';
import { fulfillmentQueryKeys } from '../api/fulfillment.query-keys';

export interface SendToPackingVariables {
  internalOrderId: string;
  /** The operator takes over an order the shop already has. */
  takeOverFromShop?: boolean;
}

export function useSendToPackingMutation(): UseMutationResult<
  SendOrderToPackingResult,
  Error,
  SendToPackingVariables
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ internalOrderId, takeOverFromShop }) =>
      apiClient.orders.sendToPacking(internalOrderId, takeOverFromShop ? { takeOverFromShop } : {}),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ordersQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: fulfillmentQueryKeys.all }),
      ]);
    },
  });
}
