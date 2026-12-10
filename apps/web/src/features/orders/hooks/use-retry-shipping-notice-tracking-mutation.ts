/**
 * useRetryShippingNoticeTrackingMutation (#4464)
 *
 * "Wyślij numer ponownie" in the order's shipping notice. The channels' answers
 * are written to the order's `shippingNotice`, so success invalidates the
 * orders domain and the section re-reads them.
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { RetryShippingNoticeTrackingResult } from '../api/orders.types';

export function useRetryShippingNoticeTrackingMutation(): UseMutationResult<
  RetryShippingNoticeTrackingResult,
  Error,
  string
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (internalOrderId) => apiClient.orders.retryShippingNoticeTracking(internalOrderId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ordersQueryKeys.all });
    },
  });
}
