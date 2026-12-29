/**
 * Packing steps queries (#4363)
 *
 * @module features/products/hooks
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { productsQueryKeys } from '../api/products.query-keys';

export function usePackingStepsQuery(productId: string, variantId?: string) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: productsQueryKeys.packingSteps(productId, variantId),
    queryFn: () => apiClient.products.getPackingSteps(productId, variantId),
  });
}

export function useSetPackingStepsMutation(productId: string, variantId?: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (steps: readonly { text: string }[]) =>
      apiClient.products.setPackingSteps(productId, steps, variantId),
    onSuccess: (result) => {
      queryClient.setQueryData(productsQueryKeys.packingSteps(productId, variantId), result);
    },
  });
}
