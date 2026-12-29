/**
 * Delete Mailbox Mutation (#4472)
 *
 * A mailbox still in use is refused with a 409 naming what uses it; the
 * caller reads it with {@link readMailboxUsageConflict}. OpenLinker never
 * picks a replacement.
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { ApiError } from '../../../shared/api/api-error';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';
import type { MailboxUsage } from '../api/mailboxes.types';

export function useDeleteMailboxMutation(): UseMutationResult<void, Error, string> {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id) => apiClient.mailboxes.remove(id),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: mailboxesQueryKeys.all });
    },
  });
}

/** The usage a 409 delete refusal carries, or null for any other error. */
export function readMailboxUsageConflict(error: unknown): MailboxUsage | null {
  if (!(error instanceof ApiError) || !error.isConflict()) return null;
  const details = error.details as { usage?: Partial<MailboxUsage> } | null;
  const usage = details?.usage;
  if (!usage) return null;
  return {
    account: usage.account === true,
    connections: Array.isArray(usage.connections) ? usage.connections : [],
    rules: Array.isArray(usage.rules) ? usage.rules : [],
  };
}
