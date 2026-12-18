/**
 * useSalesDocumentRulePreviewQuery (#4437 S3)
 *
 * "This save also covers N orders without a document": how many waiting orders of the last 30
 * days the draft on screen would re-evaluate. A QUERY: the endpoint persists nothing. The draft is
 * debounced as its serialisation, for the reason `useSalesDocumentRuleOverlapQuery` gives.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useMemo } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useDebouncedValue } from '../../../shared/hooks/use-debounced-value';
import type {
  PreviewSalesDocumentRuleInput,
  SalesDocumentRulePreview,
} from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';
import { OVERLAP_DEBOUNCE_MS } from './use-sales-document-rule-overlap-query';

export function useSalesDocumentRulePreviewQuery(
  input: PreviewSalesDocumentRuleInput,
  /** `true` once the draft is one the server would accept. */
  enabled: boolean
): UseQueryResult<SalesDocumentRulePreview> {
  const apiClient = useApiClient();
  const settledKey = useDebouncedValue(JSON.stringify(input), OVERLAP_DEBOUNCE_MS);
  const settledInput = useMemo(() => JSON.parse(settledKey) as PreviewSalesDocumentRuleInput, [settledKey]);

  return useQuery({
    queryKey: salesDocumentRulesQueryKeys.rulePreview(settledInput),
    queryFn: () => apiClient.salesDocumentRules.previewRule(settledInput),
    enabled,
    staleTime: 0,
  });
}
