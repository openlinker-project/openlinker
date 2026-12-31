/**
 * Parcel link query (#4739)
 *
 * For an order source that finds parcels by itself (InPost Buy), whether the
 * labels of each shipping connection link to its orders. The backend decides,
 * so the routing-rule editor, the label form and the routing API give one
 * answer. A source that sends tracking numbers answers an empty result.
 *
 * @module apps/web/src/features/mappings/hooks
 */

import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { mappingsQueryKeys } from '../api/mappings.query-keys';
import type { ParcelLink, ParcelLinkVerdict } from '../api/mappings.types';

export function useParcelLinkQuery(
  sourceConnectionId: string | undefined,
  options?: { enabled?: boolean },
): UseQueryResult<ParcelLink> {
  const apiClient = useApiClient();
  const connectionId = sourceConnectionId ?? '';
  return useQuery({
    enabled: connectionId.length > 0 && (options?.enabled ?? true),
    queryKey: mappingsQueryKeys.parcelLink(connectionId),
    queryFn: () => apiClient.mappings.getParcelLink(connectionId),
  });
}

/**
 * The verdict for one shipping connection, or `null` when no warning applies:
 * the source sends tracking numbers, or the answer is not known yet. A
 * connection that the answer does not list cannot issue labels.
 */
export function parcelLinkVerdictOf(
  parcelLink: ParcelLink | undefined,
  carrierConnectionId: string,
): ParcelLinkVerdict | null {
  if (!parcelLink?.linksParcelsByItself) return null;
  return parcelLink.carriers.find((c) => c.connectionId === carrierConnectionId)?.verdict ?? null;
}
