/**
 * useSalesDocumentRuleSetPreviewQuery (#4507)
 *
 * How the waiting orders of a country would split under the active rules plus a candidate set and
 * last row: the Poland template's preview and the count a "hold" last row would stop. A QUERY: the
 * endpoint persists nothing.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  PreviewSalesDocumentRuleSetInput,
  SalesDocumentRuleSetPreview,
} from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useSalesDocumentRuleSetPreviewQuery(
  input: PreviewSalesDocumentRuleSetInput,
  enabled = true
): UseQueryResult<SalesDocumentRuleSetPreview> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: salesDocumentRulesQueryKeys.ruleSetPreview(input),
    queryFn: () => apiClient.salesDocumentRules.previewRuleSet(input),
    enabled,
    staleTime: 0,
  });
}

/** Several previews at once, e.g. one per country; `undefined` until every one has answered. */
export function useSalesDocumentRuleSetPreviewsQuery(
  inputs: readonly PreviewSalesDocumentRuleSetInput[],
  enabled = true
): SalesDocumentRuleSetPreview[] | undefined {
  const apiClient = useApiClient();
  const results = useQueries({
    queries: inputs.map((input) => ({
      queryKey: salesDocumentRulesQueryKeys.ruleSetPreview(input),
      queryFn: () => apiClient.salesDocumentRules.previewRuleSet(input),
      enabled,
      staleTime: 0,
    })),
  });
  return results.every((r) => r.data) ? results.map((r) => r.data as SalesDocumentRuleSetPreview) : undefined;
}

/** Orders the preview reports as held for one reason (e.g. `country-set-to-hold`); all held when no reason. */
export function heldCount(preview: SalesDocumentRuleSetPreview | undefined, reason?: string): number | undefined {
  if (!preview) return undefined;
  return preview.outcomes
    .filter((o) => o.outcome === 'held' && (!reason || o.reason === reason))
    .reduce((n, o) => n + o.count, 0);
}
