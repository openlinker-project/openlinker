import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { BaselinkerCatalogue } from '../api/baselinker.api';
import { baselinkerQueryKeys } from '../api/baselinker.query-keys';

/**
 * The catalogues behind a saved connection, read live from Base. No retry: when
 * Base cannot be read the pickers fall back to typed ids, not to a loop.
 */
export function useBaselinkerCataloguesQuery(
  connectionId: string,
  options?: { enabled?: boolean }
): UseQueryResult<BaselinkerCatalogue[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: baselinkerQueryKeys.catalogues(connectionId),
    queryFn: () => apiClient.baselinker.listCatalogues(connectionId),
    enabled: (options?.enabled ?? true) && connectionId.length > 0,
    retry: false,
  });
}
