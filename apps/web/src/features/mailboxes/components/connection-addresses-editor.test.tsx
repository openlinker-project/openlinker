/**
 * Connection addresses editor (#4472)
 *
 * Pins: adding offers the first mailbox not already used (the default never
 * appears twice); removing drops only that address; when every mailbox is
 * used, the editor says so instead of offering to add.
 */
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, interpolate } from '../../../shared/i18n';
import { renderWithProviders } from '../../../test/test-utils';
import { ConnectionAddressesEditor } from './connection-addresses-editor';

const MAILBOXES = [
  { id: 'mb-1', fromAddress: 'shop@a.example' },
  { id: 'mb-2', fromAddress: 'ship@a.example' },
  { id: 'mb-3', fromAddress: 'books@a.example' },
];
const COPY = getMessages('mailboxes').card;

afterEach(cleanup);

describe('ConnectionAddressesEditor (#4472)', () => {
  it('should add the first mailbox that is neither the default nor already listed', async () => {
    const onChange = vi.fn();
    renderWithProviders(
      <ConnectionAddressesEditor
        addresses={[{ mailboxId: 'mb-2', label: 'shipping' }]}
        onChange={onChange}
        mailboxes={MAILBOXES}
        defaultMailboxId="mb-1"
      />,
    );

    await userEvent.click(screen.getByTestId('connection-address-add'));

    expect(onChange).toHaveBeenCalledWith([
      { mailboxId: 'mb-2', label: 'shipping' },
      { mailboxId: 'mb-3', label: '' },
    ]);
  });

  it('should remove only the chosen address', async () => {
    const onChange = vi.fn();
    renderWithProviders(
      <ConnectionAddressesEditor
        addresses={[
          { mailboxId: 'mb-2', label: 'shipping' },
          { mailboxId: 'mb-3', label: 'accounting' },
        ]}
        onChange={onChange}
        mailboxes={MAILBOXES}
        defaultMailboxId="mb-1"
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: interpolate(COPY.remove, { name: COPY.labels.shipping }) }));

    expect(onChange).toHaveBeenCalledWith([{ mailboxId: 'mb-3', label: 'accounting' }]);
  });

  it('should say every mailbox is used instead of offering to add', () => {
    renderWithProviders(
      <ConnectionAddressesEditor
        addresses={[
          { mailboxId: 'mb-2', label: 'shipping' },
          { mailboxId: 'mb-3', label: 'accounting' },
        ]}
        onChange={vi.fn()}
        mailboxes={MAILBOXES}
        defaultMailboxId="mb-1"
      />,
    );

    expect(screen.queryByTestId('connection-address-add')).not.toBeInTheDocument();
    expect(screen.getByText(COPY.noFreeMailbox)).toBeInTheDocument();
  });
});
