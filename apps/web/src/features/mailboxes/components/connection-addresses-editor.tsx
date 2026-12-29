/**
 * Connection addresses editor (#4472)
 *
 * A connection's extra sender addresses: each one a mailbox and what it is for
 * ("Shipping", "Accounting", or the operator's own name). A rule then picks,
 * per channel, which of these sends. The names on offer are suggestions only;
 * typing any other name keeps it, since nobody can guess every shop's needs.
 *
 * Controlled: the panel owns the draft and saves it with the default mailbox.
 *
 * @module apps/web/src/features/mailboxes/components
 */
import type { ReactElement } from 'react';
import { BareIconButton, Button, Combobox, Select, type ComboboxValue } from '@openlinker/ui';
import { interpolate, useMessages } from '../../../shared/i18n';
import { ADDRESS_LABELS, type ConnectionAddress } from '../lib/connection-mailbox';
import { addressLabelText } from '../lib/address-label';

interface MailboxOption {
  id: string;
  fromAddress: string;
}

export interface ConnectionAddressesEditorProps {
  addresses: readonly ConnectionAddress[];
  onChange: (next: ConnectionAddress[]) => void;
  mailboxes: readonly MailboxOption[];
  /** The default mailbox, which never appears twice. */
  defaultMailboxId: string | null;
}

export function ConnectionAddressesEditor({
  addresses,
  onChange,
  mailboxes,
  defaultMailboxId,
}: ConnectionAddressesEditorProps): ReactElement {
  const copy = useMessages('mailboxes').card;
  const labelOptions = ADDRESS_LABELS.map((key) => ({ id: key, label: copy.labels[key] }));
  const taken = new Set([defaultMailboxId, ...addresses.map((a) => a.mailboxId)]);
  const free = mailboxes.filter((m) => !taken.has(m.id));

  const update = (index: number, patch: Partial<ConnectionAddress>): void =>
    onChange(addresses.map((a, i) => (i === index ? { ...a, ...patch } : a)));

  const labelValue = (label: string): ComboboxValue | null => {
    if (label === '') return null;
    return (ADDRESS_LABELS as readonly string[]).includes(label)
      ? { kind: 'dictionary', ids: [label] }
      : { kind: 'custom', text: label };
  };

  return (
    <div className="connection-addresses" data-testid="connection-addresses">
      <div className="connection-addresses__head">
        <span className="connection-addresses__title">{copy.otherAddresses}</span>
        <small>{copy.otherHint}</small>
      </div>
      {addresses.length > 0 ? (
        <ul className="connection-addresses__list">
          {addresses.map((address, index) => {
            const name = addressLabelText(address.label, copy.labels) || copy.unnamed;
            return (
              <li key={`${address.mailboxId}-${String(index)}`} data-testid={`connection-address-${String(index)}`}>
                <Combobox
                  ariaLabel={copy.labelField}
                  placeholder={copy.labelPlaceholder}
                  options={labelOptions}
                  allowCustomValues
                  invalid={address.label.trim() === ''}
                  value={labelValue(address.label)}
                  onChange={(next) =>
                    update(index, {
                      label: next === null ? '' : next.kind === 'custom' ? next.text.trim() : (next.ids[0] ?? ''),
                    })
                  }
                />
                <Select
                  aria-label={interpolate(copy.mailboxFor, { name })}
                  value={address.mailboxId}
                  onChange={(event) => update(index, { mailboxId: event.target.value })}
                >
                  {mailboxes
                    .filter((m) => m.id === address.mailboxId || !taken.has(m.id))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fromAddress}
                      </option>
                    ))}
                </Select>
                <BareIconButton
                  size="sm"
                  label={interpolate(copy.remove, { name })}
                  onClick={() => onChange(addresses.filter((_, i) => i !== index))}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {free.length > 0 ? (
        <Button
          tone="ghost"
          className="button--sm connection-addresses__add"
          onClick={() => onChange([...addresses, { mailboxId: free[0].id, label: '' }])}
          data-testid="connection-address-add"
        >
          {copy.addAddress}
        </Button>
      ) : (
        <small className="muted-text">{copy.noFreeMailbox}</small>
      )}
    </div>
  );
}
