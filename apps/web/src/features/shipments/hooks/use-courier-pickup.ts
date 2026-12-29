/**
 * Courier pickup hooks (#831)
 *
 * "Zamów kuriera" on the courier handover screen: what the carrier allows, the
 * slots it proposes for a day, a connection's pickups today, booking one, and
 * the follow-up actions (ask again, send again, cancel). Every write refetches
 * the pickups list, which is what the card's pickup line reads.
 *
 * @module apps/web/src/features/shipments/hooks
 */
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { shipmentsQueryKeys } from '../api/shipments.query-keys';
import type {
  BookCourierPickupInput,
  CourierPickup,
  CourierPickupAction,
  CourierPickupCapabilities,
  PickupWindowsAnswer,
} from '../api/shipments.types';

const PICKUPS_PREFIX = ['shipments', 'courier-pickups'] as const;

export function useCourierPickupCapabilitiesQuery(
  connectionId: string,
  carrier: string | null = null
): UseQueryResult<CourierPickupCapabilities> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: shipmentsQueryKeys.courierPickupCapabilities(connectionId, carrier),
    queryFn: () => apiClient.shipments.pickupCapabilities(connectionId, carrier),
    staleTime: 5 * 60_000,
  });
}

export function useCourierPickupsQuery(connectionId: string, since: string): UseQueryResult<CourierPickup[]> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: shipmentsQueryKeys.courierPickups(connectionId, since),
    queryFn: () => apiClient.shipments.listPickups(connectionId, since),
  });
}

/**
 * The pickups of several connections at once, for the page's day summary. Same
 * keys as `useCourierPickupsQuery`, so the cards and the summary share one cache.
 */
export function useCourierPickupsQueries(
  connectionIds: readonly string[],
  since: string
): UseQueryResult<CourierPickup[]>[] {
  const apiClient = useApiClient();
  return useQueries({
    queries: connectionIds.map((id) => ({
      queryKey: shipmentsQueryKeys.courierPickups(id, since),
      queryFn: () => apiClient.shipments.listPickups(id, since),
    })),
  });
}

/** Capabilities of several cards at once; same keys as `useCourierPickupCapabilitiesQuery`. */
export function useCourierPickupCapabilitiesQueries(
  cards: readonly { connectionId: string; carrier: string | null }[]
): UseQueryResult<CourierPickupCapabilities>[] {
  const apiClient = useApiClient();
  return useQueries({
    queries: cards.map((c) => ({
      queryKey: shipmentsQueryKeys.courierPickupCapabilities(c.connectionId, c.carrier),
      queryFn: () => apiClient.shipments.pickupCapabilities(c.connectionId, c.carrier),
      staleTime: 5 * 60_000,
    })),
  });
}

export function usePickupWindowsQuery(
  input: { connectionId: string; shipmentIds: readonly string[]; readyDate: string },
  enabled: boolean,
): UseQueryResult<PickupWindowsAnswer> {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: shipmentsQueryKeys.courierPickupWindows(input.connectionId, input.shipmentIds, input.readyDate),
    queryFn: () =>
      apiClient.shipments.listPickupWindows({
        connectionId: input.connectionId,
        shipmentIds: [...input.shipmentIds],
        readyDate: input.readyDate,
      }),
    enabled: enabled && input.shipmentIds.length > 0,
  });
}

export function useBookCourierPickupMutation(): UseMutationResult<CourierPickup, Error, BookCourierPickupInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => apiClient.shipments.bookPickup(input),
    // A refusal because a parcel already has a courier means the desk is stale: show what is booked.
    onSettled: () => queryClient.invalidateQueries({ queryKey: PICKUPS_PREFIX }),
  });
}

export function useCourierPickupActionMutation(): UseMutationResult<
  CourierPickup,
  Error,
  { pickupId: string; action: CourierPickupAction }
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ pickupId, action }) => apiClient.shipments.pickupAction(pickupId, action),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PICKUPS_PREFIX }),
  });
}
