/**
 * Address label text (#4472)
 *
 * A connection address is named by a ready-made key ("shipping") or by the
 * operator's own words. Keys are translated; own words are shown as typed.
 *
 * @module apps/web/src/features/mailboxes/lib
 */
import { ADDRESS_LABELS, type AddressLabelKey } from './connection-mailbox';

export function addressLabelText(label: string, labels: Readonly<Record<AddressLabelKey, string>>): string {
  return (ADDRESS_LABELS as readonly string[]).includes(label) ? labels[label as AddressLabelKey] : label;
}
