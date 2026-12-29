/**
 * Match an unmatched line's offer to a catalogue product (#4461)
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { UnmatchedLinesWriteResult } from '../api/orders.types';

export interface MatchUnmatchedOfferInput {
  internalOrderId: string;
  lineId: string;
  variantId: string;
}

export function useMatchUnmatchedOfferMutation(): UseMutationResult<
  UnmatchedLinesWriteResult,
  Error,
  MatchUnmatchedOfferInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ internalOrderId, lineId, variantId }) =>
      apiClient.orders.matchUnmatchedOffer(internalOrderId, { lineId, variantId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ordersQueryKeys.all });
    },
  });
}
