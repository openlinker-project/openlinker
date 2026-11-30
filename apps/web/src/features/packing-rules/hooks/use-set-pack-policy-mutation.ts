/**
 * Save the pack policy, or restore the defaults (#4387, 4.3)
 *
 * Writes `config.packPolicy` on the OMS connection. `PATCH` replaces `config`
 * whole, so the config is read fresh first and only `packPolicy` changes: the
 * same shape as the autoDispatch writer. A restore is ONE request that resets
 * `packPolicy` and switches `autoDispatch` off, keeping its size, weight and
 * box (the epic's decision 4: the choice is to stop buying, not to forget how).
 *
 * @module features/packing-rules/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';

import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys, type Connection } from '../../connections';
import { readAutoDispatch, withAutoDispatch } from '../../oms-onboarding';
import {
  DEFAULT_PACK_POLICY,
  PACK_POLICY_CONFIG_KEY,
  readPackPolicy,
  type PackPolicy,
} from '../lib/pack-policy';

export type SetPackPolicyInput =
  | { readonly kind: 'set'; readonly connectionId: string; readonly patch: Partial<PackPolicy> }
  | { readonly kind: 'restore'; readonly connectionId: string };

export function useSetPackPolicyMutation(): UseMutationResult<Connection, Error, SetPackPolicyInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input) => {
      const fresh = await apiClient.connections.getById(input.connectionId);
      if (input.kind === 'set') {
        const policy: PackPolicy = { ...readPackPolicy(fresh.config), ...input.patch };
        return apiClient.connections.update(input.connectionId, {
          config: { ...fresh.config, [PACK_POLICY_CONFIG_KEY]: policy },
        });
      }
      const saved = readAutoDispatch(fresh.config);
      const withPolicy = { ...fresh.config, [PACK_POLICY_CONFIG_KEY]: DEFAULT_PACK_POLICY };
      return apiClient.connections.update(input.connectionId, {
        // Nothing saved means nothing to switch off, and writing an empty
        // autoDispatch would invent a key the operator never set.
        config: saved === null ? withPolicy : withAutoDispatch(withPolicy, { ...saved, enabled: false }),
      });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all });
    },
  });
}
