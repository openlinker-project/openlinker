import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { salesSpaceTarget, rememberSetupReturn, useEmbeddedSetup } from '../../connections';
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
  const setup = useEmbeddedSetup();
  return useMutation({
    mutationFn: (input: StartFurgonetkaOAuthInput) =>
      apiClient.furgonetka.startOAuth({ ...input, ...salesSpaceTarget(setup) }),
    onSuccess: ({ state }) => rememberSetupReturn(setup, state),
  });
}
