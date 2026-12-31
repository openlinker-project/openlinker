import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { priceChangesQueryKeys } from '../api/price-changes.query-keys';

/**
 * Keeps the current price of several rows, one call each (there is no bulk
 * endpoint), and reads the queue again once at the end. Resolves with the ids
 * that failed.
 */
export function useIgnorePriceChangesMutation(): UseMutationResult<string[], Error, readonly string[]> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (ids: readonly string[]) => {
      const failed: string[] = [];
      for (const id of ids) {
        try {
          await apiClient.priceChanges.ignore(id);
        } catch {
          failed.push(id);
        }
      }
      return failed;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: priceChangesQueryKeys.all });
    },
  });
}

export function useIgnorePriceChangeMutation(): UseMutationResult<void, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => apiClient.priceChanges.ignore(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: priceChangesQueryKeys.all });
    },
  });
}
