import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuyerBlocklistEntry } from '../../features/customers';
import { ApiError } from '../../shared/api/api-error';
import type { SessionUser } from '../../shared/auth/session.types';
import { getMessages } from '../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../test/test-utils';
import { BuyerBlocklistPage } from './buyer-blocklist-page';

const copy = getMessages('buyer-blocklist');

const user = (role: 'admin' | 'operator'): SessionUser => ({
  id: 'user_1',
  username: role,
  email: null,
  role,
  permissions: ['orders:read', 'orders:write'],
  analyticsConsent: true,
}) as SessionUser;

const ENTRY: BuyerBlocklistEntry = {
  id: 'e1',
  type: 'phone',
  value: '600 100 222',
  valueHash: '2b7f40aa91d3ffff',
  connectionId: null,
  reason: 'Unpaid parcels',
  addedByUsername: 'anna',
  createdAt: '2026-12-03T10:00:00.000Z',
};

function renderPage(blocklist: Record<string, unknown> = {}, role: 'admin' | 'operator' = 'admin') {
  const api = createMockApiClient({
    buyerBlocklist: { list: vi.fn().mockResolvedValue([ENTRY]), ...blocklist },
  });
  renderWithProviders(<BuyerBlocklistPage />, {
    apiClient: api,
    sessionAdapter: createAuthenticatedSessionAdapter(user(role)),
  });
  return api;
}

afterEach(cleanup);

describe('BuyerBlocklistPage (#3599)', () => {
  it('should not read the list for a role that may not see it', async () => {
    const api = renderPage({}, 'operator');
    expect(await screen.findByText(copy.page.adminOnly)).toBeInTheDocument();
    expect(api.buyerBlocklist.list).not.toHaveBeenCalled();
  });

  it('should show a hash when the value is not stored, and say so when the reason is gone', async () => {
    renderPage({ list: vi.fn().mockResolvedValue([{ ...ENTRY, value: null, reason: null }]) });
    expect(await screen.findByText('hash 2b7f40aa91d3')).toBeInTheDocument();
    expect(screen.getByText(copy.noReason)).toBeInTheDocument();
  });

  it('should add an entry', async () => {
    const add = vi.fn().mockResolvedValue(ENTRY);
    renderPage({ add });
    await userEvent.click(await screen.findByRole('button', { name: copy.page.add }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(copy.add.valueLabels.email), 'jan@example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: copy.add.submit }));

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith({ type: 'email', value: 'jan@example.com' });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('should send an address in its own shape', async () => {
    const add = vi.fn().mockResolvedValue(ENTRY);
    renderPage({ add });
    await userEvent.click(await screen.findByRole('button', { name: copy.page.add }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText(copy.add.typeLabel), 'address');
    await userEvent.type(within(dialog).getByLabelText(copy.add.streetLabel), 'Polna 4');
    await userEvent.type(within(dialog).getByLabelText(copy.add.postcodeLabel), '00-625');
    await userEvent.click(within(dialog).getByRole('button', { name: copy.add.submit }));

    await waitFor(() => {
      expect(add).toHaveBeenCalledWith({
        type: 'address',
        address: { address1: 'Polna 4', postcode: '00-625', countryIso2: 'PL' },
      });
    });
  });

  it('should keep the dialog open and say why when the value is already listed', async () => {
    const add = vi
      .fn()
      .mockRejectedValue(new ApiError('dup', 409, { code: 'BUYER_BLOCKLIST_ENTRY_DUPLICATE' }));
    renderPage({ add });
    await userEvent.click(await screen.findByRole('button', { name: copy.page.add }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(copy.add.valueLabels.email), 'jan@example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: copy.add.submit }));

    expect(
      await within(dialog).findByText(getMessages('errors').codes.BUYER_BLOCKLIST_ENTRY_DUPLICATE)
    ).toBeInTheDocument();
  });

  it('should remove an entry only after it is confirmed', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    renderPage({ remove });
    await userEvent.click(await screen.findByRole('button', { name: /Remove entry: Phone/ }));
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: copy.page.confirm.submit }));
    await waitFor(() => {
      expect(remove).toHaveBeenCalledWith('e1');
    });
  });
});
