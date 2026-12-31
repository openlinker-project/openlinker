/**
 * Links one marketplace offer to a product by hand (#4749).
 *
 * @module apps/web/src/features/listings/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { listingsQueryKeys } from '../api/listings.query-keys';
import type { LinkOfferInput, LinkOfferResponse } from '../api/unlinked-offers.types';

export function useLinkOfferMutation(): UseMutationResult<LinkOfferResponse, Error, LinkOfferInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LinkOfferInput) => apiClient.listings.linkOffer(input),
    // The offer moves from this list to the listings themselves.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listingsQueryKeys.all }),
  });
}
