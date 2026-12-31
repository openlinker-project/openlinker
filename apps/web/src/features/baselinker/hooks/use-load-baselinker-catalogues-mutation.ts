import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { BaselinkerCatalogue } from '../api/baselinker.api';

/**
 * Reads the catalogues of the account a pasted token belongs to. A mutation, not
 * a query, so the token never becomes part of a cache key; `gcTime: 0` drops it
 * from the mutation cache as soon as the wizard is left.
 */
export function useLoadBaselinkerCataloguesMutation(): UseMutationResult<
  BaselinkerCatalogue[],
  Error,
  string
> {
  const apiClient = useApiClient();
  return useMutation({
    mutationFn: (token: string) => apiClient.baselinker.listCataloguesForToken(token),
    gcTime: 0,
  });
}
