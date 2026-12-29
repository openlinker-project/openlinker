/**
 * `BulkSendToPackingDialog` unit tests (#4463).
 *
 * Shipped orders are skipped before the request; every other order is sent and
 * answered with its own outcome row.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BulkSendToPackingDialog } from './bulk-send-to-packing-dialog';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { OrderRecord } from '../api/orders.types';

function order(id: string, extra: Partial<OrderRecord> = {}): OrderRecord {
  return {
    internalOrderId: id,
    sourceConnectionId: 'conn-1',
    orderSnapshot: {},
    syncStatus: [],
    recordStatus: 'ready',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  } as unknown as OrderRecord;
}

function renderDialog(
  orders: OrderRecord[],
  bulkSendToPacking = vi.fn(),
): ReturnType<typeof vi.fn> {
  const api = createMockApiClient({ orders: { bulkSendToPacking } });
  renderWithProviders(
    <BulkSendToPackingDialog open onOpenChange={vi.fn()} orders={orders} />,
    { apiClient: api },
  );
  return bulkSendToPacking;
}

afterEach(cleanup);

describe('BulkSendToPackingDialog (#4463)', () => {
  it('should send the unshipped orders and report every order with its outcome', async () => {
    const call = renderDialog(
      [order('a'), order('b'), order('c'), order('shipped', { fulfillmentState: 'dispatched' })],
      vi.fn().mockResolvedValue({
        total: 3,
        routed: 1,
        alreadyRouted: 1,
        held: 1,
        skipped: 0,
        refused: 0,
        notFound: 0,
        failed: 0,
        results: [
          { orderId: 'a', outcome: 'routed', workIds: ['w1'], locationNames: ['Main warehouse'] },
          { orderId: 'b', outcome: 'already-routed' },
          {
            orderId: 'c',
            outcome: 'held',
            reason: 'routing-refused',
            detail: 'plan-carries-unfulfillable: no stock',
          },
        ],
      }),
    );
    const user = userEvent.setup();

    expect(screen.getByText('Send 3 orders to packing?')).toBeInTheDocument();
    expect(screen.getByTestId('orders-bulk-packing-plan')).toHaveTextContent(
      'Skipped because they already shipped: 1.',
    );
    await user.click(screen.getByTestId('orders-bulk-packing-submit'));

    await waitFor(() => { expect(call).toHaveBeenCalledWith(['a', 'b', 'c'], {}); });
    const results = await screen.findByTestId('orders-bulk-packing-results');
    expect(screen.getAllByTestId('orders-bulk-result-row')).toHaveLength(4);
    expect(results).toHaveTextContent('Sent');
    expect(results).toHaveTextContent('Main warehouse');
    expect(results).toHaveTextContent('Already waiting');
    expect(results).toHaveTextContent('Waiting for stock');
    expect(results).toHaveTextContent('Already shipped');
    expect(screen.getByText('Sent 1 of 4 orders')).toBeInTheDocument();
  });

  it('should take over the orders their shop already has only when ticked', async () => {
    const call = renderDialog(
      [order('a')],
      vi.fn().mockResolvedValue({
        total: 1, routed: 1, alreadyRouted: 0, held: 0, skipped: 0, refused: 0, notFound: 0, failed: 0,
        results: [{ orderId: 'a', outcome: 'routed', workIds: ['w1'] }],
      }),
    );
    const user = userEvent.setup();

    await user.click(screen.getByTestId('orders-bulk-packing-takeover'));
    await user.click(screen.getByTestId('orders-bulk-packing-submit'));

    await waitFor(() => { expect(call).toHaveBeenCalledWith(['a'], { takeOverFromShop: true }); });
  });

  it('should show a plain sentence, not the machine code, for a reason it has no copy for', async () => {
    renderDialog(
      [order('a')],
      vi.fn().mockResolvedValue({
        total: 1, routed: 0, alreadyRouted: 0, held: 0, skipped: 1, refused: 0, notFound: 0, failed: 0,
        results: [{ orderId: 'a', outcome: 'skipped', reason: 'some-future-reason' }],
      }),
    );
    const user = userEvent.setup();

    await user.click(screen.getByTestId('orders-bulk-packing-submit'));

    const results = await screen.findByTestId('orders-bulk-packing-results');
    expect(results).toHaveTextContent('Not sent to packing');
    expect(results).not.toHaveTextContent('some-future-reason');
  });

  it('should disable the action when every selected order already shipped', () => {
    renderDialog([order('x', { fulfillmentState: 'delivered' })]);

    expect(screen.getByTestId('orders-bulk-packing-nothing')).toBeInTheDocument();
    expect(screen.getByTestId('orders-bulk-packing-submit')).toBeDisabled();
  });
});
