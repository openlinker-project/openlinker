/**
 * Process unmatched lines without a catalogue product (#4461)
 *
 * @module apps/web/src/features/orders/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ordersQueryKeys } from '../api/orders.query-keys';
import type { UnmatchedLinesWriteResult } from '../api/orders.types';

export interface AcceptUnmatchedLinesInput {
  internalOrderId: string;
  lines: { lineId: string; taxRate: string | null }[];
}

export function useAcceptUnmatchedLinesMutation(): UseMutationResult<
  UnmatchedLinesWriteResult,
  Error,
  AcceptUnmatchedLinesInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ internalOrderId, lines }) =>
      apiClient.orders.acceptUnmatchedLines(internalOrderId, lines),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ordersQueryKeys.all });
    },
  });
}
