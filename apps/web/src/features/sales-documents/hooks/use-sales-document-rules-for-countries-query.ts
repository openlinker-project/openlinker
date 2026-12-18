/**
 * useSalesDocumentRulesForCountriesQuery (#4437)
 *
 * The rules of several countries at once, keyed by country: the connections screen counts where
 * each connection is used across every market, the countries screen counts each market's active
 * rules. A country is absent until its rules load, so "not loaded" never reads as "no rules". Each
 * country keeps its own cache entry, shared with the market page's single-country read.
 *
 * @module apps/web/src/features/sales-documents/hooks
 */
import { useQueries } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { SalesDocumentChannelRule } from '../api/sales-document-channel.types';
import { salesDocumentRulesQueryKeys } from '../api/sales-document-rules.query-keys';

export function useSalesDocumentRulesForCountriesQuery(
  countries: readonly string[]
): ReadonlyMap<string, SalesDocumentChannelRule[]> {
  const apiClient = useApiClient();
  const results = useQueries({
    queries: countries.map((country) => ({
      queryKey: salesDocumentRulesQueryKeys.rules(country),
      queryFn: () => apiClient.salesDocumentRules.listRules(country),
    })),
  });
  const out = new Map<string, SalesDocumentChannelRule[]>();
  results.forEach((q, i) => {
    if (q.data) out.set(countries[i], q.data);
  });
  return out;
}
