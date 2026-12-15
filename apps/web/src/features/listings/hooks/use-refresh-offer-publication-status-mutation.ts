/**
 * useRefreshOfferPublicationStatusMutation (#4560)
 *
 * Force-reads one offer's live marketplace status and refreshes the product's
 * offer-status list. Shared by the offer-status panel and the product peek, so
 * both refresh the same way.
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type {
  OfferPublicationStatusResponse,
  RefreshOfferPublicationStatusResponse,
} from '../api/listings.types';

export function useRefreshOfferPublicationStatusMutation(
  productId: string
): UseMutationResult<RefreshOfferPublicationStatusResponse, Error, OfferPublicationStatusResponse> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (offer: OfferPublicationStatusResponse) =>
      apiClient.listings.refreshOfferPublicationStatus(
        offer.connectionId,
        offer.externalOfferId,
        offer.internalVariantId,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: listingsQueryKeys.offerPublicationStatus(productId),
      });
    },
  });
}
