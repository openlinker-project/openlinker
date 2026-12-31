import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/** Send the products a shop refused again on the next run (#4710). */
export function useResendRefusedProductsMutation(
  connectionId: string,
): UseMutationResult<{ marked: number }, Error, void> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiClient.connections.resendRefusedCatalogueProducts(connectionId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.catalogueStream(connectionId) }),
  });
}
