/**
 * Products count query hook
 *
 * A standalone `GET /products/count` for a surface with no product list beside
 * it - the Start page's catalogue tile (#4553), for the catalogue and bundle
 * totals. Shares the cache key `useProductsTotal` uses.
 *
 * @module features/products/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { productsQueryKeys } from '../api/products.query-keys';
import type { ProductFilters } from '../api/products.types';
import type { PaginatedTotal } from '../../../shared/api/paginated-total.types';
import { useApiClient } from '../../../app/api/api-client-provider';

export function useProductsCountQuery(filters?: ProductFilters): UseQueryResult<PaginatedTotal> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: productsQueryKeys.count(filters),
    queryFn: ({ signal }) => apiClient.products.count(filters, { signal }),
  });
}
