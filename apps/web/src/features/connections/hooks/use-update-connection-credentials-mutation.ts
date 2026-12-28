import { createContext, useContext } from 'react';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import { useApiClient } from '../../../app/api/api-client-provider';

/**
 * Asked after new login data is saved and before it is reported as saved. It
 * throws when the platform refuses the data, so the form shows that instead of
 * a success. Absent on the connection's own page, which only saves.
 */
export const VerifyCredentialsContext = createContext<
  ((connectionId: string) => Promise<void>) | null
>(null);

/** Opened to replace refused login data, so the fields are there without a click. */
export const useIsCredentialsRepair = (): boolean => useContext(VerifyCredentialsContext) !== null;

interface UpdateCredentialsVariables {
  connectionId: string;
  credentials: Record<string, unknown>;
}

export function useUpdateConnectionCredentialsMutation(): UseMutationResult<
  void,
  Error,
  UpdateCredentialsVariables
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const verify = useContext(VerifyCredentialsContext);

  return useMutation({
    mutationFn: async ({ connectionId, credentials }: UpdateCredentialsVariables) => {
      await apiClient.connections.updateCredentials(connectionId, credentials);
      await verify?.(connectionId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all });
    },
  });
}
