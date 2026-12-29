import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { PaymentMethodMapSupport } from '../api/connections.types';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * Whether a connection's source uses the payment map
 * (`GET /connections/:id/payment-methods/map-support`, #3775).
 *
 * Order detail asks only once the order shows an unrecognised payment, hence
 * `enabled`. The key sits under the `['connections', ...]` prefix, so a saved
 * connection (which invalidates that prefix) refreshes it.
 */
export function usePaymentMapSupportQuery(
  connectionId: string,
  options: { enabled?: boolean } = {},
): UseQueryResult<{ mapSupport: PaymentMethodMapSupport }, Error> {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: connectionsQueryKeys.paymentMapSupport(connectionId),
    queryFn: () => apiClient.connections.getPaymentMapSupport(connectionId),
    enabled: options.enabled ?? true,
  });
}
