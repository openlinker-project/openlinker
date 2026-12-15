/**
 * Customers count query hook
 *
 * A standalone `GET /customers/count` for a surface with no customer list
 * beside it - the Start page's "new customers this week" (#4552), with
 * `firstOrderFrom`. `useCustomersTotal` serves the list and waits for its page;
 * both share one cache key, so a count fetched here is reused there.
 *
 * @module features/customers/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { customersQueryKeys } from '../api/customers.query-keys';
import type { CustomerFilters } from '../api/customers.types';
import type { PaginatedTotal } from '../../../shared/api/paginated-total.types';
import { useApiClient } from '../../../app/api/api-client-provider';

export function useCustomersCountQuery(filters: CustomerFilters): UseQueryResult<PaginatedTotal> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: customersQueryKeys.count(filters),
    queryFn: ({ signal }) => apiClient.customers.count(filters, { signal }),
  });
}
