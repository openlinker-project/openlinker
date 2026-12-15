/**
 * Test Mailbox Mutation (#4472)
 *
 * Sends a test email to the signed-in operator; the server records the
 * outcome on the mailbox, so the list refetches either way.
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';
import type { MailboxTestResult } from '../api/mailboxes.types';

export function useTestMailboxMutation(): UseMutationResult<MailboxTestResult, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.mailboxes.test(id),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}
