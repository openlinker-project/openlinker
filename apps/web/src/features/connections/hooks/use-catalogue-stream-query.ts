import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { CatalogueStreamAttention, CatalogueStreamOverview } from '../api/connections.types';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

const PROGRESS_REFRESH_MS = 30_000;
const ATTENTION_REFRESH_MS = 5 * 60_000;

/** Automatic publishing of one shop (#4710). Refreshes by itself while products wait. */
export function useCatalogueStreamQuery(
  connectionId: string,
): UseQueryResult<CatalogueStreamOverview, Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.catalogueStream(connectionId),
    queryFn: () => apiClient.connections.getCatalogueStream(connectionId),
    refetchInterval: ({ state: { data } }) =>
      data?.enabled === true && data.counts.waiting > 0 ? PROGRESS_REFRESH_MS : false,
  });
}

/** Shops that refused products sent to them automatically (#4710). */
export function useCatalogueStreamAttentionQuery(options: {
  enabled: boolean;
}): UseQueryResult<CatalogueStreamAttention[], Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.catalogueStreamAttention(),
    queryFn: () => apiClient.connections.listCatalogueStreamAttention(),
    enabled: options.enabled,
    refetchInterval: ATTENTION_REFRESH_MS,
  });
}
