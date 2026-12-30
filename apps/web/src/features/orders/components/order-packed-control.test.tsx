/**
 * `OrderPackedControl` unit tests (#2288).
 *
 * The four states the acceptance criteria name are all reachable here without
 * mounting the whole detail page: unpacked → mark, packed → attribution + undo,
 * viewer → no affordance at all, demo viewer → visible but locked.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderPackedControl } from './order-packed-control';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import type { SessionUser } from '../../../shared/auth/session.types';

const ORDER_ID = 'ol_order_1';
const PACKED_AT = '2026-04-20T10:00:00.000Z';

/** A viewer: authenticated, but without `orders:write`. */
const VIEWER: SessionUser = {
  id: 'user_2',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: ['orders:read'],
  analyticsConsent: true,
};

function renderControl(
  props: Partial<React.ComponentProps<typeof OrderPackedControl>> = {},
  opts: { user?: SessionUser; demoMode?: boolean } = {},
) {
  const orders = {
    markPacked: vi.fn().mockResolvedValue({ internalOrderId: ORDER_ID, packedAt: PACKED_AT }),
    unmarkPacked: vi.fn().mockResolvedValue({ internalOrderId: ORDER_ID, packedAt: null }),
  };
  const api = createMockApiClient({
    orders,
    system: { getConfig: vi.fn().mockResolvedValue({ demoMode: opts.demoMode ?? false }) },
    users: { listPackers: vi.fn().mockResolvedValue({ packers: [{ id: 'user_7', username: 'anna' }] }) },
  });

  renderWithProviders(
    <OrderPackedControl
      internalOrderId={ORDER_ID}
      packedAt={null}
      packedByUserId={null}
      {...props}
    />,
    {
      apiClient: api,
      sessionAdapter: createAuthenticatedSessionAdapter(opts.user),
    },
  );

  return orders;
}

afterEach(cleanup);

describe('OrderPackedControl (#2288)', () => {
  it('offers "Mark packed" for an unpacked order and calls the write', async () => {
    const orders = renderControl();
    const user = userEvent.setup();

    expect(screen.getByText(/OpenLinker does not pack this order/)).toBeInTheDocument();
    const button = await screen.findByRole('button', { name: 'Mark packed' });
    await user.click(button);

    await waitFor(() => {
      expect(orders.markPacked).toHaveBeenCalledWith(ORDER_ID);
    });
    expect(orders.unmarkPacked).not.toHaveBeenCalled();
  });

  it('shows the attribution and an Undo for a packed order', async () => {
    const orders = renderControl({ packedAt: PACKED_AT, packedByUserId: 'user_7' });
    const user = userEvent.setup();

    expect(await screen.findByText('anna')).toBeInTheDocument();
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await user.click(undo);

    await waitFor(() => {
      expect(orders.unmarkPacked).toHaveBeenCalledWith(ORDER_ID);
    });
    expect(orders.markPacked).not.toHaveBeenCalled();
  });

  it('should offer nothing to pack on a cancelled order (#4286)', () => {
    renderControl({ cancelled: true });
    expect(screen.queryByRole('heading', { name: 'Packing' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('should report the bench stage of a cancelled order without a way to pack it (#4286)', () => {
    renderControl({ cancelled: true, handled: { stage: 'packing', workCount: 1, assignment: 'single', assignedToUserId: null } });
    expect(document.querySelector('.order-packed-control__stage--packing')).toHaveTextContent('Packing');
    expect(screen.queryByRole('link', { name: 'Open packing tasks' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('should still show and undo the packed mark on an order cancelled after packing (#4286)', async () => {
    renderControl({ cancelled: true, packedAt: PACKED_AT });
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('hides the affordance from a viewer but still states the fact', async () => {
    renderControl({ packedAt: PACKED_AT, packedByUserId: 'user_7' }, { user: VIEWER });

    // The packed FACT is read-only information — a viewer sees it.
    expect(await screen.findByText('anna')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  it('renders the affordance visible-but-disabled for a demo viewer', async () => {
    renderControl({}, { user: VIEWER, demoMode: true });

    // A demo visitor should SEE that the action exists — the #1615 treatment
    // the orders list already applies to its per-row Retry.
    const button = await screen.findByRole('button', { name: 'Mark packed' });
    expect(button).toBeDisabled();
  });

  it('says the order is packed in the shop, links to the answer and demotes the button (#4452)', async () => {
    renderControl({
      packedInShop: { connectionName: 'My Shoper', changeHref: '/connections/conn-1#own-shop-packing' },
    });

    expect(screen.getByTestId('packed-in-shop')).toHaveTextContent(
      'You pack this order in the My Shoper panel.'
    );
    expect(screen.getByRole('link', { name: 'Change where you pack' })).toHaveAttribute(
      'href',
      '/connections/conn-1#own-shop-packing'
    );
    expect(screen.queryByText(/OpenLinker does not pack this order/)).not.toBeInTheDocument();
    const button = await screen.findByRole('button', { name: 'Mark packed' });
    expect(button).toHaveClass('button--secondary');
  });

  it('reports the pack bench and keeps marking by hand secondary when OpenLinker packs the order', async () => {
    renderControl({ handled: { stage: 'packing', workCount: 2, assignment: 'single', assignedToUserId: 'user_7' } });

    expect(document.querySelector('.order-packed-control__stage--packing')).toHaveTextContent('Packing');
    expect(await screen.findByText('anna')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open packing tasks' })).toHaveAttribute('href', '/fulfillment');
    expect(await screen.findByRole('button', { name: 'Mark packed manually' })).toHaveClass('button--ghost');
  });
});
