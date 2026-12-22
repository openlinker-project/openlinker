/**
 * Connection page "Buyer emails" card (#4472)
 *
 * Pins: the card shows the default mailbox and the other addresses; saving
 * writes both into `config.buyerEmails` and keeps the rest of the config; an
 * address with no name blocks the save; a mailbox picked as the default leaves
 * the list of other addresses.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type { SessionUser } from '../../shared/auth/session.types';
import type { Connection } from '../../features/connections';
import type { MailboxView } from '../../features/mailboxes';
import { BuyerMailboxCard } from './buyer-mailbox-card';

const ADMIN: SessionUser = {
  id: 'user_1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  permissions: ['connections:read', 'connections:write'],
  analyticsConsent: true,
};

const SHOP: Connection = {
  ...sampleConnection,
  id: 'conn-shop',
  name: 'Shop',
  config: {
    baseUrl: 'x',
    buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-1', addresses: [{ mailboxId: 'mb-2', label: 'shipping' }] },
  },
};

const mailbox = (id: string, fromAddress: string): MailboxView => ({ id, fromAddress, fromName: '' }) as MailboxView;
const COPY = getMessages('mailboxes').card;

function renderCard() {
  const update = vi.fn().mockResolvedValue(SHOP);
  renderWithProviders(<BuyerMailboxCard connection={SHOP} />, {
    sessionAdapter: createAuthenticatedSessionAdapter(ADMIN),
    apiClient: createMockApiClient({
      connections: { getById: vi.fn().mockResolvedValue(SHOP), update },
      mailboxes: {
        list: vi.fn().mockResolvedValue({
          accountMailboxId: null,
          mailboxes: [mailbox('mb-1', 'shop@a.example'), mailbox('mb-2', 'ship@a.example'), mailbox('mb-3', 'books@a.example')],
        }),
      },
      automations: { listAll: vi.fn().mockResolvedValue({ items: [], droppedCount: 0 }) },
    }),
  });
  return { update };
}

async function openPanel(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: COPY.change }));
}

afterEach(cleanup);

describe('BuyerMailboxCard (#4472)', () => {
  it('should show the default mailbox and the other addresses', async () => {
    renderCard();
    expect(await screen.findByText('shop@a.example')).toBeInTheDocument();
    expect(within(screen.getByTestId('buyer-mailbox-addresses')).getByText('ship@a.example')).toBeInTheDocument();
  });

  it('should save the default and the addresses into the connection config, keeping the rest', async () => {
    const { update } = renderCard();
    await openPanel();

    await userEvent.click(screen.getByRole('button', { name: COPY.save }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[1]).toEqual({
      config: {
        baseUrl: 'x',
        buyerEmails: { enabled: false, templates: {}, mailboxId: 'mb-1', addresses: [{ mailboxId: 'mb-2', label: 'shipping' }] },
      },
    });
  });

  it('should block the save while an address has no name', async () => {
    renderCard();
    await openPanel();

    await userEvent.click(screen.getByTestId('connection-address-add'));

    expect(screen.getByText(COPY.labelMissing)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.save })).toBeDisabled();
  });

  it('should drop an address from the list when its mailbox becomes the default', async () => {
    renderCard();
    await openPanel();
    expect(screen.getByTestId('connection-address-0')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: COPY.defaultLabel }));
    await userEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: /ship@a\.example/ }));

    expect(screen.queryByTestId('connection-address-0')).not.toBeInTheDocument();
  });
});
