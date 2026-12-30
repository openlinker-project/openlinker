import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import type { ConnectionTestResult } from '../api/connections.types';
import { useApiClient } from '../../../app/api/api-client-provider';

/** Stable key so the release center can see a passed test without this hook importing it (ADR-086). */
export const TEST_CONNECTION_MUTATION_KEY = ['connections', 'test'] as const;

export function useTestConnectionMutation(): UseMutationResult<
  ConnectionTestResult,
  Error,
  string
> {
  const apiClient = useApiClient();

  return useMutation({
    mutationKey: TEST_CONNECTION_MUTATION_KEY,
    mutationFn: (connectionId: string) => apiClient.connections.test(connectionId),
  });
}
