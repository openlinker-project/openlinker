/**
 * OrdersPlacedFromRow tests (#4776)
 *
 * @module features/connections/components
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../shared/api/api-error';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { OrdersPlacedFromRow } from './orders-placed-from-row';

function renderRow(
  props: Partial<Parameters<typeof OrdersPlacedFromRow>[0]> = {},
  setOrdersPlacedFrom = vi.fn().mockResolvedValue({ placedFrom: null }),
): { setOrdersPlacedFrom: typeof setOrdersPlacedFrom } {
  const apiClient = createMockApiClient({ connections: { setOrdersPlacedFrom } });
  renderWithProviders(
    <OrdersPlacedFromRow
      connectionId="conn_1"
      placedFrom={null}
      skippedLast7d={0}
      canSeeChange
      changeDisabled={false}
      {...props}
    />,
    { apiClient, sessionAdapter: createAuthenticatedSessionAdapter() },
  );
  return { setOrdersPlacedFrom };
}

afterEach(cleanup);

describe('OrdersPlacedFromRow', () => {
  it('says every order is imported when the connection has no floor', () => {
    renderRow();

    expect(screen.getByText(/No limit: every order the shop reports is imported/)).toBeInTheDocument();
    expect(screen.queryByTestId('orders-placed-from-skipped')).not.toBeInTheDocument();
  });

  it('states the floor and how many older orders were skipped', () => {
    renderRow({ placedFrom: '2026-12-31T09:00:00.000Z', skippedLast7d: 3 });

    expect(screen.getByText(/are not imported, even when they change later/)).toBeInTheDocument();
    expect(screen.getByTestId('orders-placed-from-skipped')).toHaveTextContent(
      '3 older orders skipped in the last 7 days.',
    );
  });

  it('saves a new floor as an ISO instant', async () => {
    const user = userEvent.setup();
    const { setOrdersPlacedFrom } = renderRow(
      { placedFrom: '2026-12-31T09:00:00.000Z' },
      vi.fn().mockResolvedValue({ placedFrom: '2026-12-01T08:00:00.000Z' }),
    );

    await user.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Import orders placed from'), {
      target: { value: '2026-12-01T09:00' },
    });
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(setOrdersPlacedFrom).toHaveBeenCalledWith(
        'conn_1',
        new Date('2026-12-01T09:00').toISOString(),
      ),
    );
    expect(await screen.findByText('Limit saved')).toBeInTheDocument();
  });

  it('removes the floor', async () => {
    const user = userEvent.setup();
    const { setOrdersPlacedFrom } = renderRow({ placedFrom: '2026-12-31T09:00:00.000Z' });

    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Remove the limit' }));

    await waitFor(() => expect(setOrdersPlacedFrom).toHaveBeenCalledWith('conn_1', null));
    expect(await screen.findByText('Limit removed')).toBeInTheDocument();
  });

  it('refuses a future floor before asking the server', async () => {
    const user = userEvent.setup();
    const { setOrdersPlacedFrom } = renderRow();

    await user.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Import orders placed from'), {
      target: { value: '2999-01-01T09:00' },
    });
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText('Enter a date and time that is not in the future.')).toBeInTheDocument();
    expect(setOrdersPlacedFrom).not.toHaveBeenCalled();
  });

  it('shows the server refusal by its code', async () => {
    const user = userEvent.setup();
    renderRow(
      {},
      vi
        .fn()
        .mockRejectedValue(new ApiError('bad', 400, { code: 'ORDER_SOURCE_NOT_ENABLED' })),
    );

    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('shows the change control disabled in demo mode, and not at all without write access', () => {
    renderRow({ changeDisabled: true });
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled();
    cleanup();

    renderRow({ canSeeChange: false });
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });
});
