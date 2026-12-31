/**
 * Offers without a product (#4749): the list, and the count the listings page shows.
 *
 * @module apps/web/src/features/listings/hooks
 */
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { PaginatedUnlinkedOffers, UnlinkedOffersFilters } from '../api/unlinked-offers.types';

export function useUnlinkedOffersQuery(
  filters: UnlinkedOffersFilters,
  pagination: { limit: number; offset: number },
): UseQueryResult<PaginatedUnlinkedOffers> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: listingsQueryKeys.unlinkedOffersList(filters, pagination),
    queryFn: ({ signal }) => apiClient.listings.listUnlinkedOffers(filters, pagination, { signal }),
    placeholderData: keepPreviousData,
  });
}

export function useUnlinkedOffersCountQuery(): UseQueryResult<{ total: number }> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: listingsQueryKeys.unlinkedOffersCount(),
    queryFn: ({ signal }) => apiClient.listings.countUnlinkedOffers({ signal }),
    staleTime: 60_000,
  });
}
