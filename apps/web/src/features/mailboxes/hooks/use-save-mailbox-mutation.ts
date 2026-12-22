/**
 * Save Mailbox Mutation (#4472)
 *
 * "Save and send a test" is one action: create or update the mailbox, then
 * send the test email to the operator's own address. A failed test still keeps
 * the mailbox - the server records the error on it - so the result is returned,
 * never thrown.
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';
import type { CreateMailboxInput, MailboxTestResult, UpdateMailboxInput } from '../api/mailboxes.types';

export type SaveMailboxInput =
  | { id: null; values: CreateMailboxInput }
  | { id: string; values: UpdateMailboxInput };

export function useSaveMailboxMutation(): UseMutationResult<MailboxTestResult, Error, SaveMailboxInput> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => {
      const saved =
        input.id === null
          ? await apiClient.mailboxes.create(input.values)
          : await apiClient.mailboxes.update(input.id, input.values);
      return apiClient.mailboxes.test(saved.id);
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}
