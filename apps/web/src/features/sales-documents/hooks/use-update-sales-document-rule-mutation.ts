/**
 * useUpdateSalesDocumentRuleMutation (#4437 S3)
 *
 * PATCH a saved rule in place, so it keeps its id and its history. Invalidates the whole
 * `sales-document-rules` domain, as the create and delete mutations do: an edit can move a rule's
 * overlaps, the market rows and the order check at once.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  SalesDocumentChannelRule,
  UpdateSalesDocumentRuleInput,
} from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export interface UpdateSalesDocumentRuleVariables {
  id: string;
  input: UpdateSalesDocumentRuleInput;
}

export function useUpdateSalesDocumentRuleMutation(): UseMutationResult<
  SalesDocumentChannelRule,
  Error,
  UpdateSalesDocumentRuleVariables
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, input }) => apiClient.salesDocumentRules.updateRule(id, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: salesDocumentRulesQueryKeys.all });
    },
  });
}
