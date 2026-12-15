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
import { withConnectionMailbox } from '../lib/connection-mailbox';

export interface SetConnectionMailboxInput {
  connectionId: string;
  /** Null clears the default. */
  mailboxId: string | null;
}

export function useSetConnectionMailboxMutation(): UseMutationResult<
  Connection,
  Error,
  SetConnectionMailboxInput
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ connectionId, mailboxId }) => {
      const { config } = await apiClient.connections.getById(connectionId);
      return apiClient.connections.update(connectionId, { config: withConnectionMailbox(config, mailboxId) });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: connectionsQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}
