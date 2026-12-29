/**
 * Mailboxes Query Hook (#4472)
 *
 * Every mailbox and the account-email choice. Admin-only on the server, so the
 * hook does not ask for anyone else and a read-only role never sees a 403.
 *
 * @module apps/web/src/features/mailboxes/hooks
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useApiClient } from '../../../app/api/api-client-provider';
import { useIsPackerSession } from '../../../shared/auth/use-permission';
import { mailboxesQueryKeys } from '../api/mailboxes.query-keys';
import type { MailboxesList } from '../api/mailboxes.types';

export function useMailboxesQuery(): UseQueryResult<MailboxesList> {
  const apiClient = useApiClient();
  // Every role but the packer may read the list (the API refuses the packer).
  const isPacker = useIsPackerSession();
  return useQuery({
    queryKey: mailboxesQueryKeys.list(),
    queryFn: () => apiClient.mailboxes.list(),
    enabled: !isPacker,
  });
}
