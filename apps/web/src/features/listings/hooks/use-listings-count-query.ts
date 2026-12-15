/**
 * Listings count query hook
 *
 * A standalone `GET /listings/count` for a surface with no listings table
 * beside it - the Start page's catalogue tile (#4553), which reads the total
 * and the lifecycle buckets. Shares the cache key `useListingsTotal` uses.
 *
 * @module features/listings/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { ListingsFilters, OfferMappingCount } from '../api/listings.types';
import { useApiClient } from '../../../app/api/api-client-provider';

export function useListingsCountQuery(filters: ListingsFilters): UseQueryResult<OfferMappingCount> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: listingsQueryKeys.count(filters),
    queryFn: ({ signal }) => apiClient.listings.count(filters, { signal }),
  });
}
