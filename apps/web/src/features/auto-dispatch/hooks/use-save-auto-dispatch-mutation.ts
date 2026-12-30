/**
 * Save the automatic-label settings (#2729)
 *
 * The write is a `configPatch` of the one `autoDispatch` key, merged by the server
 * under a row lock, so a concurrent save of another key is never reverted. The
 * connection is still read fresh, to carry the keys inside `autoDispatch` this
 * screen does not own.
 *
 * @module apps/web/src/features/auto-dispatch/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys, type Connection } from '../../connections';
import { autoDispatchQueryKeys } from '../api/auto-dispatch.query-keys';
import {
  AUTO_DISPATCH_CONFIG_KEY,
  autoDispatchValue,
  type AutoDispatchSettings,
} from '../lib/auto-dispatch-config';

export interface SaveAutoDispatchInput {
  readonly connectionId: string;
  readonly settings: AutoDispatchSettings;
}

export function useSaveAutoDispatchMutation(): UseMutationResult<
  Connection,
  Error,
  SaveAutoDispatchInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ connectionId, settings }) => {
      const fresh = await apiClient.connections.getById(connectionId);
      return apiClient.connections.update(connectionId, {
        configPatch: { [AUTO_DISPATCH_CONFIG_KEY]: autoDispatchValue(fresh.config, settings) },
      });
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: autoDispatchQueryKeys.all }),
      ]);
    },
  });
}
