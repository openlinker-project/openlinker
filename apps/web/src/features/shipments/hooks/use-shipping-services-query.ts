/**
 * useShippingServicesQuery (#4501)
 *
 * A shipping connection's service catalog (`GET /connections/:id/shipping-services`,
 * #4497). Only a broker answers it; any other connection answers 422, which is
 * a normal "no catalog" reading rather than a failure, so the query does not
 * retry and callers read `isShippingServiceCatalogUnsupported` to tell the two apart.
 *
 * @module apps/web/src/features/shipments/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';
import { shipmentsQueryKeys } from '../api/shipments.query-keys';
import type { ShippingServiceOption } from '../api/shipments.types';

const CATALOG_STALE_MS = 5 * 60 * 1000;

export function useShippingServicesQuery(
  connectionId: string | null,
  options: { enabled?: boolean } = {},
): UseQueryResult<ShippingServiceOption[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: shipmentsQueryKeys.shippingServices(connectionId ?? ''),
    queryFn: () => apiClient.shipments.listShippingServices(connectionId ?? ''),
    enabled: connectionId !== null && connectionId !== '' && (options.enabled ?? true),
    staleTime: CATALOG_STALE_MS,
    retry: false,
  });
}

/** The connection has no service catalog (422): not an error worth showing. */
export function isShippingServiceCatalogUnsupported(error: unknown): boolean {
  return error instanceof ApiError && error.status === 422;
}
