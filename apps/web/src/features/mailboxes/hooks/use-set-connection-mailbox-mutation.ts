/**
 * Set Connection Default Mailbox Mutation (#4472)
 *
 * `PATCH /connections/:id` replaces `config` wholesale, so the config is
 * RE-READ immediately before the write, as the buyer-email writes do (#2016).
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { connectionsQueryKeys, type Connection } from '../../connections';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';
import {
  withConnectionAddresses,
  withConnectionMailbox,
  type ConnectionAddress,
} from '../lib/connection-mailbox';

export interface SetConnectionMailboxInput {
  connectionId: string;
  /** Null clears the default. */
  mailboxId: string | null;
  /** The connection's extra addresses; absent leaves them as they are. */
  addresses?: readonly ConnectionAddress[];
}

export function useSetConnectionMailboxMutation(): UseMutationResult<
  Connection,
  Error,
  SetConnectionMailboxInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ connectionId, mailboxId, addresses }) => {
      const { config } = await apiClient.connections.getById(connectionId);
      const next =
        addresses === undefined
          ? withConnectionMailbox(config, mailboxId)
          : withConnectionAddresses(config, mailboxId, addresses);
      return apiClient.connections.update(connectionId, { config: next });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}
