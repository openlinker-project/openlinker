/**
 * useSalesDocumentRulesQuery (#2170)
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';

export function useSalesDocumentRulesQuery(country: string): UseQueryResult<SalesDocumentChannelRule[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: salesDocumentRulesQueryKeys.rules(country),
    queryFn: () => apiClient.salesDocumentRules.listRules(country),
  });
}
