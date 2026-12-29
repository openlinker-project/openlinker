/**
 * useDisableSalesDocumentRuleMutation (#4437 S3)
 *
 * Turns an active rule back into a draft; it stops deciding orders but keeps its settings.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useDisableSalesDocumentRuleMutation(): UseMutationResult<SalesDocumentChannelRule, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id) => apiClient.salesDocumentRules.disableRule(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: salesDocumentRulesQueryKeys.all });
    },
  });
}
