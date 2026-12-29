import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import type {
  PaymentMethodMapEntryResult,
  SetPaymentMethodMapEntryInput,
} from '../api/connections.types';
import { useApiClient } from '../../../app/api/api-client-provider';

interface SetPaymentMethodMapEntryVariables {
  connectionId: string;
  input: SetPaymentMethodMapEntryInput;
}

/**
 * Say what one payment identifier means (#3775). The write also fills the
 * orders already waiting on it, so orders are invalidated with connections.
 */
export function useSetPaymentMethodMapEntryMutation(): UseMutationResult<
  PaymentMethodMapEntryResult,
  Error,
  SetPaymentMethodMapEntryVariables
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ connectionId, input }: SetPaymentMethodMapEntryVariables) =>
      apiClient.connections.setPaymentMethodMapEntry(connectionId, input),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
      ]);
    },
  });
}
