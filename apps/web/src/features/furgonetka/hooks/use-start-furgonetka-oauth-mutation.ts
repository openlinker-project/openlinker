import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import type {
  StartFurgonetkaOAuthInput,
  StartFurgonetkaOAuthResponse,
} from '../api/furgonetka.api';

export function useStartFurgonetkaOAuthMutation(): UseMutationResult<
  StartFurgonetkaOAuthResponse,
  Error,
  StartFurgonetkaOAuthInput
> {
  const apiClient = useApiClient();
  return useMutation({
    mutationFn: (input: StartFurgonetkaOAuthInput) => apiClient.furgonetka.startOAuth(input),
  });
}
