/**
 * use-listed-parameter-values (#4616)
 *
 * The Review step checks every value a row sends for a parameter whose value
 * list is too long to send (`valueSearch`): it searches the list for the
 * value and reads whether one entry has exactly that label. A typed producer
 * Empik does not know then blocks the row before submit, not after it.
 *
 * Each value is one query under the same key the field's own search uses, so a
 * value the operator just picked is already answered. A failed search reads as
 * `unknown`, never as "not on the list".
 *
 * @module apps/web/src/features/listings/hooks
 */
import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { CategoryParameterDictionaryEntry } from '../api/listings.types';
import {
  listedValueKey,
  type ListedValueState,
  type SearchedParameterValue,
} from '../components/bulk/bulk-policy';
import { findListedEntry } from '../lib/parameter-value-search';
import {
  PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH,
  PARAMETER_VALUE_SEARCH_STALE_TIME_MS,
} from './use-category-parameter-values-query';

export function useListedParameterValues(
  connectionId: string | null | undefined,
  items: readonly SearchedParameterValue[],
): ReadonlyMap<string, ListedValueState> {
  const apiClient = useApiClient();
  // Keyed by content: callers derive `items` from rows on every render.
  const unique = new Map<string, SearchedParameterValue>();
  for (const item of items) {
    unique.set(listedValueKey(item.categoryId, item.parameterId, item.value), item);
  }
  const keysSignature = [...unique.keys()].sort().join('\n');
  const checks = useMemo(
    () =>
      keysSignature === ''
        ? []
        : keysSignature.split('\n').map((key) => ({ key, item: unique.get(key) as SearchedParameterValue })),
    // `unique` is rebuilt every render; `keysSignature` stands for its content.
    [keysSignature],
  );

  const queries = useQueries({
    queries: checks.map(({ item }) => {
      const value = item.value.trim();
      return {
        queryKey: listingsQueryKeys.categoryParameterValues(
          connectionId ?? '',
          item.categoryId,
          item.parameterId,
          value,
        ),
        queryFn: async (): Promise<CategoryParameterDictionaryEntry[]> => {
          const response = await apiClient.listings.searchCategoryParameterValues(
            connectionId as string,
            item.categoryId,
            item.parameterId,
            value,
          );
          return response.values;
        },
        enabled: Boolean(connectionId) && value.length >= PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH,
        staleTime: PARAMETER_VALUE_SEARCH_STALE_TIME_MS,
        retry: false,
      };
    }),
  });
  const stamp = queries.map((query) => `${query.status}:${query.dataUpdatedAt}`).join('|');

  return useMemo(() => {
    const out = new Map<string, ListedValueState>();
    checks.forEach(({ key, item }, index) => {
      const query = queries[index];
      if (item.value.trim().length < PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH) {
        // Too short to search; a name this short is not on a list of brands.
        out.set(key, 'unlisted');
      } else if (!query || query.isError) {
        out.set(key, 'unknown');
      } else if (!query.data) {
        out.set(key, 'pending');
      } else {
        out.set(key, findListedEntry(query.data, item.value) ? 'listed' : 'unlisted');
      }
    });
    return out;
    // `stamp` stands for `queries`, whose identity changes every render.
  }, [checks, stamp]);
}
