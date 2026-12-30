import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type {
  ShopProductLinkAttention,
  ShopProductLinkOverview,
  ShopProductLinkPageInput,
  ShopProductLinkRow,
} from '../api/connections.types';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

const PROGRESS_REFRESH_MS = 3_000;
const ATTENTION_REFRESH_MS = 60_000;

/** The last check of the products a shop already has (#4729). Follows a running one. */
export function useShopProductLinksQuery(
  connectionId: string
): UseQueryResult<ShopProductLinkOverview, Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.shopProductLinks(connectionId),
    queryFn: () => apiClient.connections.getShopProductLinks(connectionId),
    refetchInterval: ({ state: { data } }) =>
      data?.check && data.check.phase !== 'ready' ? PROGRESS_REFRESH_MS : false,
  });
}

/** One page of the products. `version` changes when the overview says the rows did. */
export function useShopProductLinksPageQuery(
  connectionId: string,
  page: ShopProductLinkPageInput,
  version: string
): UseQueryResult<ShopProductLinkRow[], Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.shopProductLinksPage(connectionId, page, version),
    queryFn: () => apiClient.connections.listShopProductLinks(connectionId, page),
    placeholderData: keepPreviousData,
  });
}

/** Shops with pairs that wait for an approval (#4729). */
export function useShopProductLinksAttentionQuery(options: {
  enabled: boolean;
}): UseQueryResult<ShopProductLinkAttention[], Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.shopProductLinksAttention(),
    queryFn: () => apiClient.connections.listShopProductLinksAttention(),
    enabled: options.enabled,
    refetchInterval: ATTENTION_REFRESH_MS,
  });
}
