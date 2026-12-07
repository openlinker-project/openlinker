/**
 * useSalesDocumentRulesForCountriesQuery (#4437)
 *
 * The rules of several countries at once, flattened: the connections screen counts where each
 * connection is used across every market that carries rules. Each country keeps its own cache
 * entry, shared with the market page's single-country read.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQueries } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useSalesDocumentRulesForCountriesQuery(
  countries: readonly string[]
): SalesDocumentChannelRule[] {
  const apiClient = useApiClient();
  const results = useQueries({
    queries: countries.map((country) => ({
      queryKey: salesDocumentRulesQueryKeys.rules(country),
      queryFn: () => apiClient.salesDocumentRules.listRules(country),
    })),
  });
  return results.flatMap((q) => q.data ?? []);
}
