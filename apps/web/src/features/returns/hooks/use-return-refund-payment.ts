/**
 * Hooks for the refund payment at the channel (#4695).
 *
 * The retry moves money, so it is never repeated by the client: no `retry`
 * option, and the button that starts it is disabled while it runs.
 *
 * @module apps/web/src/features/returns/hooks
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import type { ReturnRefundPayment } from '../api/return-refund-payment.api';
import { returnsQueryKeys } from '../api/returns.query-keys';

export function useReturnRefundPaymentQuery(
  returnId: string,
  enabled: boolean
): UseQueryResult<ReturnRefundPayment, Error> {
  const apiClient = useApiClient();
  return useQuery<ReturnRefundPayment, Error>({
    queryKey: returnsQueryKeys.refundPayment(returnId),
    queryFn: () => apiClient.returnRefundPayment.getRefundPayment(returnId),
    enabled: enabled && returnId !== '',
  });
}

export function useRetryRefundPaymentMutation(
  returnId: string
): UseMutationResult<ReturnRefundPayment, Error, void> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<ReturnRefundPayment, Error, void>({
    mutationFn: () => apiClient.returnRefundPayment.retryRefundPayment(returnId),
    retry: false,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: returnsQueryKeys.refundPayment(returnId) }),
  });
}
