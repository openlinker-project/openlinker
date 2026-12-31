import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '../../../shared/auth/session.types';
import { getMessages } from '../../../shared/i18n';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { OrderHold } from '../api/orders.types';
import { BuyerBlocklistCard } from './buyer-blocklist-card';

const copy = getMessages('buyer-blocklist').card;

const HOLD: OrderHold = {
  id: 'hold_1',
  internalOrderId: 'ol_order_1',
  reason: 'fraud-review',
  note: null,
  placedByUserId: null,
  placedByService: 'buyer-blocklist',
  placedAt: '2026-12-20T10:00:00.000Z',
  releasedAt: null,
  releasedByUserId: null,
  releaseNote: null,
  blocklistHits: [
    {
      entryId: 'e1',
      type: 'email',
      value: null,
      valueHash: '8f2a1c9e04b7aaaa',
      connectionId: null,
      reason: 'Two unpaid parcels',
      addedByUsername: 'anna',
      addedAt: '2026-12-12T10:00:00.000Z',
    },
  ],
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

function renderCard(ui: ReactElement, role: 'admin' | 'operator' | 'viewer', releaseHold = vi.fn(), demoMode = false) {
  renderWithProviders(ui, {
    apiClient: createMockApiClient({
      orders: { releaseHold },
      system: { getConfig: vi.fn().mockResolvedValue({ demoMode }) },
    }),
    sessionAdapter: createAuthenticatedSessionAdapter({
      id: 'u1',
      username: role,
      email: null,
      role,
      permissions: role === 'viewer' ? ['orders:read'] : ['orders:read', 'orders:write'],
    } as SessionUser),
  });
}

afterEach(cleanup);

describe('BuyerBlocklistCard (#3599)', () => {
  it('should say what matched and why, without the release for a non-admin', async () => {
    renderCard(<BuyerBlocklistCard activeHold={HOLD} />, 'operator');
    expect(await screen.findByText('Two unpaid parcels')).toBeInTheDocument();
    expect(screen.getByText('hash 8f2a1c9e04b7')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.release })).toBeNull();
  });

  it('should keep the message out of the heading and link an admin to the list', async () => {
    renderCard(<BuyerBlocklistCard activeHold={HOLD} />, 'admin');
    expect(await screen.findByRole('link', { name: copy.openList })).toHaveAttribute(
      'href',
      '/settings/buyer-blocklist',
    );
    expect(screen.getByRole('heading', { name: copy.title })).toBeInTheDocument();
    expect(screen.getByText(copy.message)).toBeInTheDocument();
  });

  it('should show a demo viewer the release, disabled', async () => {
    renderCard(<BuyerBlocklistCard activeHold={HOLD} />, 'viewer', vi.fn(), true);
    expect(await screen.findByRole('button', { name: copy.release })).toBeDisabled();
    expect(screen.queryByRole('link', { name: copy.openList })).toBeNull();
  });

  it('should show a match on a hold of another reason, with its value and reason gone', async () => {
    const hits = HOLD.blocklistHits?.map((hit) => ({ ...hit, reason: null }));
    renderCard(
      <BuyerBlocklistCard
        activeHold={{
          ...HOLD,
          reason: 'address-invalid',
          placedByUserId: 'u2',
          placedByService: null,
          blocklistHits: hits,
        }}
      />,
      'operator',
    );
    expect(await screen.findByText(getMessages('buyer-blocklist').noReason)).toBeInTheDocument();
    expect(screen.getByText('hash 8f2a1c9e04b7')).toBeInTheDocument();
  });

  it('should render nothing for a hold the blocklist did not place', () => {
    renderCard(<BuyerBlocklistCard activeHold={{ ...HOLD, blocklistHits: [] }} />, 'admin');
    expect(screen.queryByTestId('buyer-blocklist-card')).toBeNull();
  });

  it('should report a failed resume although the hold is already gone', async () => {
    let clearHold = (): void => undefined;
    function Host(): ReactElement {
      const [hold, setHold] = useState<OrderHold | null>(HOLD);
      clearHold = () => {
        setHold(null);
      };
      return <BuyerBlocklistCard activeHold={hold} />;
    }
    // The refetched order loses its hold before the release settles.
    const releaseHold = vi.fn().mockImplementation(() => {
      clearHold();
      return Promise.resolve({
        hold: { ...HOLD, releasedAt: '2026-12-21T10:00:00.000Z' },
        provisioningResume: { status: 'failed', jobId: null, reason: 'enqueue-failed' },
      });
    });
    renderCard(<Host />, 'admin', releaseHold);

    await userEvent.click(await screen.findByRole('button', { name: copy.release }));
    const dialogCopy = getMessages('orders').holds.releaseDialog;
    await userEvent.type(screen.getByLabelText(dialogCopy.noteLabel), 'Called the buyer');
    await userEvent.click(screen.getByRole('button', { name: dialogCopy.submit }));

    expect(await screen.findByText(/did not start moving again/)).toBeInTheDocument();
    expect(screen.queryByTestId('buyer-blocklist-card')).toBeNull();
  });
});
