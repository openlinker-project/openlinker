/**
 * useSalesDocumentIssueModesQuery (#4437)
 *
 * Thin `useQuery` wrapper over `GET /sales-documents/settings/issue-modes`: when each provider
 * issues each kind. The connection config is redacted for read roles, so this read, not the
 * config, is where every role learns the mode.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentIssueModesResponse } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useSalesDocumentIssueModesQuery(): UseQueryResult<SalesDocumentIssueModesResponse> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: salesDocumentRulesQueryKeys.issueModes(),
    queryFn: () => apiClient.salesDocumentRules.listIssueModes(),
  });
}
