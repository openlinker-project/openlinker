/**
 * Complaint answers (#4624 E4): whether the item comes back, then the decision.
 *
 * `onSettled`, like the decline mutation: a refusal (the channel said no, or
 * another operator decided first) may still have changed the record, so the
 * page re-reads instead of assuming.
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
import { returnsQueryKeys } from '../api/returns.query-keys';
import type {
  ComplaintItemReturn,
  ComplaintRejectChoice,
  DecideComplaintInput,
} from '../api/returns.types';
import { useApiClient } from '../../../app/api/api-client-provider';

function useRefresh(returnId: string): () => Promise<void> {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: returnsQueryKeys.detail(returnId) });
    await queryClient.invalidateQueries({ queryKey: returnsQueryKeys.all });
  };
}

/** The channel's reject reasons, read only when the operator is about to reject. */
export function useComplaintRejectChoicesQuery(
  returnId: string,
  enabled: boolean
): UseQueryResult<ComplaintRejectChoice[], Error> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: returnsQueryKeys.complaintRejectChoices(returnId),
    queryFn: () => apiClient.returns.complaintRejectChoices(returnId),
    enabled,
  });
}

export function useAnswerComplaintItemReturnMutation(
  returnId: string
): UseMutationResult<void, Error, { itemReturn: ComplaintItemReturn; message: string }> {
  const apiClient = useApiClient();
  const refresh = useRefresh(returnId);
  return useMutation({
    mutationFn: (input) => apiClient.returns.answerComplaintItemReturn(returnId, input),
    onSettled: refresh,
  });
}

export function useDecideComplaintMutation(returnId: string): UseMutationResult<void, Error, DecideComplaintInput> {
  const apiClient = useApiClient();
  const refresh = useRefresh(returnId);
  return useMutation({
    mutationFn: (input) => apiClient.returns.decideComplaint(returnId, input),
    onSettled: refresh,
  });
}
