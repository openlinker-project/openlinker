/**
 * Set Account Mailbox Mutation (#4472)
 *
 * Which mailbox sends OpenLinker's own account emails. Saved on change.
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';

export function useSetAccountMailboxMutation(): UseMutationResult<
  { accountMailboxId: string | null },
  Error,
  string | null
> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mailboxId) => apiClient.mailboxes.setAccountMailbox(mailboxId),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}
