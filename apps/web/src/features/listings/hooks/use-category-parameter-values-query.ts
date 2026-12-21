/**
 * use-category-parameter-values-query (#4616)
 *
 * Searches the value list of a parameter marked `valueSearch` (a list too
 * long to send with the schema, such as Empik's producers). Runs from two
 * characters on; the caller debounces the text it passes.
 *
 * @module apps/web/src/features/listings/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { CategoryParameterDictionaryEntry } from '../api/listings.types';

/** Mirrors the API's minimum query length. */
export const PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH = 2;
/** A value list changes rarely. */
export const PARAMETER_VALUE_SEARCH_STALE_TIME_MS = 30 * 60 * 1000;

export function useCategoryParameterValuesQuery(
  connectionId: string | undefined,
  categoryId: string | undefined,
  parameterId: string,
  query: string,
): UseQueryResult<CategoryParameterDictionaryEntry[]> {
  const apiClient = useApiClient();
  const trimmed = query.trim();

  return useQuery<CategoryParameterDictionaryEntry[]>({
    queryKey: listingsQueryKeys.categoryParameterValues(
      connectionId ?? '',
      categoryId ?? '',
      parameterId,
      trimmed,
    ),
    queryFn: async () => {
      const response = await apiClient.listings.searchCategoryParameterValues(
        connectionId as string,
        categoryId as string,
        parameterId,
        trimmed,
      );
      return response.values;
    },
    enabled: Boolean(
      connectionId && categoryId && trimmed.length >= PARAMETER_VALUE_SEARCH_MIN_QUERY_LENGTH,
    ),
    staleTime: PARAMETER_VALUE_SEARCH_STALE_TIME_MS,
    retry: false,
  });
}
