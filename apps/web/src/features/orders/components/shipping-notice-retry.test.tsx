/**
 * `ShippingNoticeRetry` unit tests (#4464).
 *
 * The cause is offered as the most common one, the retry goes to the order's
 * endpoint, and a read-only role sees no button.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { getMessages, interpolate } from '../../../shared/i18n';
import type { SessionUser } from '../../../shared/auth/session.types';
import type { RetryShippingNoticeTrackingResult } from '../api/orders.types';
import { ShippingNoticeRetry } from './shipping-notice-retry';
import type { ShippingNoticeRow } from './shipping-notice-list.types';

const copy = getMessages('orders').shippingNotice.retry;

type RetryFn = (internalOrderId: string) => Promise<RetryShippingNoticeTrackingResult>;
const ORDER_ID = 'ol_order_56';

const OPERATOR: SessionUser = {
  id: 'user_2',
  username: 'operator',
  email: 'operator@example.com',
  role: 'operator',
  permissions: ['orders:read', 'orders:write', 'shipments:read', 'shipments:write'],
};

const VIEWER: SessionUser = {
  id: 'user_3',
  username: 'viewer',
  email: 'viewer@example.com',
  role: 'viewer',
  permissions: ['orders:read', 'shipments:read'],
};

const refused = (extra: Partial<ShippingNoticeRow> = {}): ShippingNoticeRow => ({
  connectionId: 'conn-shoper',
  role: 'source',
  state: 'rejected',
  at: '2026-12-08T09:22:18.977Z',
  ...extra,
});

function show(
  row: ShippingNoticeRow,
  opts: { user?: SessionUser; retry?: Mock<RetryFn>; showErrorDetail?: boolean } = {}
): Mock<RetryFn> {
  const retry =
    opts.retry ??
    vi
      .fn<RetryFn>()
      .mockResolvedValue({ retried: [{ shipmentId: 'ol_shipment_1', path: 'waybill' }] });
  renderWithProviders(
    <ShippingNoticeRetry
      internalOrderId={ORDER_ID}
      row={row}
      showErrorDetail={opts.showErrorDetail ?? false}
    />,
    {
      apiClient: createMockApiClient({ orders: { retryShippingNoticeTracking: retry } }),
      sessionAdapter: createAuthenticatedSessionAdapter(opts.user ?? OPERATOR),
    }
  );
  return retry;
}

describe('ShippingNoticeRetry', () => {
  afterEach(cleanup);

  it('should name an access refusal and offer its most common cause, not a certain one', async () => {
    show(refused({ accessDeniedStatus: 403 }));
    expect(
      await screen.findByText(interpolate(copy.headAccess, { status: '403' }))
    ).toBeInTheDocument();
    expect(screen.getByText(copy.bodyAccess)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.checkConnection })).toHaveAttribute(
      'href',
      '/connections/conn-shoper'
    );
  });

  it('should fall back to a plain refusal when the channel gave another answer', async () => {
    show(refused());
    expect(await screen.findByText(copy.head)).toBeInTheDocument();
    expect(screen.getByText(copy.body)).toBeInTheDocument();
  });

  it('should send the retry for the order and then say the same answer came back', async () => {
    const retry = show(refused({ accessDeniedStatus: 403 }));
    await userEvent.click(await screen.findByRole('button', { name: copy.send }));
    await waitFor(() => expect(retry).toHaveBeenCalledWith(ORDER_ID));
    expect(
      await screen.findByText(interpolate(copy.headAccessStill, { status: '403' }))
    ).toBeInTheDocument();
  });

  it('should say when there was nothing to send again', async () => {
    show(refused(), { retry: vi.fn<RetryFn>().mockResolvedValue({ retried: [] }) });
    await userEvent.click(await screen.findByRole('button', { name: copy.send }));
    expect(await screen.findByText(copy.nothingOwed)).toBeInTheDocument();
  });

  it('should show a request error the operator can act on', async () => {
    show(refused(), { retry: vi.fn<RetryFn>().mockRejectedValue(new Error('network')) });
    await userEvent.click(await screen.findByRole('button', { name: copy.send }));
    expect(await screen.findByText(copy.requestError)).toBeInTheDocument();
  });

  it('should show no button to a read-only role, and say who can send it', async () => {
    show(refused(), { user: VIEWER });
    expect(await screen.findByText(copy.viewer)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.send })).toBeNull();
  });

  it('should show the raw channel answer only when allowed', async () => {
    show(refused({ errorDetail: 'Shoper API returned HTTP 403' }), { showErrorDetail: true });
    expect(await screen.findByText('Shoper API returned HTTP 403')).toBeInTheDocument();
    cleanup();
    show(refused({ errorDetail: 'Shoper API returned HTTP 403' }), { showErrorDetail: false });
    expect(screen.queryByText('Shoper API returned HTTP 403')).toBeNull();
  });
});
