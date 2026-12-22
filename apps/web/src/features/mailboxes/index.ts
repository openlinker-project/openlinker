/**
 * Mailboxes feature barrel (#4472)
 *
 * @module apps/web/src/features/mailboxes
 */
export { NO_MAILBOX } from './api/mailboxes.types';
export type { MailboxUsage, MailboxView, MailboxesList, MailboxTestResult } from './api/mailboxes.types';
export { createMailboxesApi, type MailboxesApi } from './api/mailboxes.api';
export { mailboxesQueryKeys } from './api/mailboxes.query-keys';
export { useMailboxesQuery } from './hooks/use-mailboxes-query';
export { useTestMailboxMutation } from './hooks/use-test-mailbox-mutation';
export { useDeleteMailboxMutation, readMailboxUsageConflict } from './hooks/use-delete-mailbox-mutation';
export { useSetConnectionMailboxMutation } from './hooks/use-set-connection-mailbox-mutation';
export {
  ADDRESS_LABELS,
  readConnectionAddresses,
  readConnectionMailboxId,
  takesOrders,
  type AddressLabelKey,
  type ConnectionAddress,
} from './lib/connection-mailbox';
export { addressLabelText } from './lib/address-label';
export { ConnectionAddressesEditor } from './components/connection-addresses-editor';
export { MailboxesTile } from './components/mailboxes-tile';
export { MailboxAccountSelect } from './components/mailbox-account-select';
export { MailboxRow, MailboxListSkeleton, useMailboxErrorText } from './components/mailbox-row';
export { MailboxPanel } from './components/mailbox-panel';
export { MailboxDeleteBlockedDialog, MailboxDeleteConfirmDialog } from './components/mailbox-delete-dialog';
