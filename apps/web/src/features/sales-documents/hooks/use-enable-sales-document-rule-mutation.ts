/**
 * useEnableSalesDocumentRuleMutation (#4437 S3)
 *
 * Switches a draft on. The server answers 409 `SALES_DOCUMENT_RULE_OVERLAP` with `overlapsWith` when an active rule
 * could match the same order; that arrives here as an `ApiError` the caller reads.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useEnableSalesDocumentRuleMutation(): UseMutationResult<SalesDocumentChannelRule, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id) => apiClient.salesDocumentRules.enableRule(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: salesDocumentRulesQueryKeys.all });
    },
  });
}
