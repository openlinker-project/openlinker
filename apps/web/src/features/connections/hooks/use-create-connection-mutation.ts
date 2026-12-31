import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { connectionsQueryKeys } from '../api/connections.query-keys';
import type { Connection, CreateConnectionInput } from '../api/connections.types';
import { salesSpaceTarget, useEmbeddedSetup } from '../lib/embedded-setup';
import { useApiClient } from '../../../app/api/api-client-provider';

export function useCreateConnectionMutation(): UseMutationResult<Connection, Error, CreateConnectionInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const setup = useEmbeddedSetup();

  return useMutation({
    mutationFn: (input: CreateConnectionInput) => 
      apiClient.connections.create({ ...input, ...salesSpaceTarget(setup) }),
    onSuccess: async (connection) => {
      setup?.onCreated(connection);
      await queryClient.invalidateQueries({
        queryKey: connectionsQueryKeys.all,
      });
    },
  });
}
