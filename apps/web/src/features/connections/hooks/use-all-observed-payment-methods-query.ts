import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { AllObservedPaymentMethods } from '../api/connections.types';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * Every active order source's payment identifiers (`GET /payment-methods/observed`,
 * #3775), for the Orders > Payment kinds page and its counter. Under the
 * `['connections', ...]` prefix, so a saved map entry refreshes it.
 *
 * `staleTime` because a connection whose orders carry only an id is named
 * from a live list on the shop (Shoper), and the orders list reads this too.
 */
export function useAllObservedPaymentMethodsQuery(): UseQueryResult<AllObservedPaymentMethods, Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.allObservedPaymentMethods(),
    queryFn: () => apiClient.connections.getAllObservedPaymentMethods(),
    staleTime: 5 * 60 * 1000,
  });
}
