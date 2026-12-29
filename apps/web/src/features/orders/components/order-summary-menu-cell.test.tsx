import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderSummaryMenuCell } from './order-summary-menu-cell';
import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { OrderRecord } from '../api/orders.types';

const ORDER_ID = 'ol_order_a4f3b9c1d8e2f0a9b6c3d4e5f6a7b8c9';

describe('OrderSummaryMenuCell', () => {
  afterEach(() => cleanup());

  it('should show the first product from the summary and load the order only when the menu opens', async () => {
    const getById = vi.fn().mockResolvedValue({
      internalOrderId: ORDER_ID,
      orderSnapshot: {
        items: [
          { id: 'i1', quantity: 1, price: 34.5, name: 'Kubek Rainbow', sku: 'KUB-RB' },
          { id: 'i2', quantity: 2, price: 10, name: 'Talerz', sku: 'TAL-27' },
        ],
        totals: { currency: 'PLN' },
      },
    } as unknown as OrderRecord);
    const apiClient = createMockApiClient({ orders: { getById } });
    const user = userEvent.setup();
    renderWithProviders(
      <OrderSummaryMenuCell orderId={ORDER_ID} orderNumber="ALG-1" firstItemName="Kubek Rainbow" itemCount={2} buyer="Anna Kowalska" />,
      { apiClient },
    );

    const trigger = screen.getByRole('button', { name: 'Products and order ID ALG-1' });
    expect(within(trigger).getByText('Kubek Rainbow')).toBeInTheDocument();
    expect(within(trigger).getByText('and 1 other product')).toBeInTheDocument();
    expect(getById).not.toHaveBeenCalled();

    await user.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(await within(menu).findByText('TAL-27')).toBeInTheDocument();
    expect(within(menu).getByText('Products · 3 pcs')).toBeInTheDocument();
    expect(getById).toHaveBeenCalledWith(ORDER_ID);
  });
});
