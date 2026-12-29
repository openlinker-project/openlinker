import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createAuthenticatedSessionAdapter, createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { OrderRecord } from '../../orders';
import { AutomationOrderPicker } from './automation-order-picker';

const ORDER = {
  internalOrderId: 'ol_order_1',
  sourceConnectionId: 'c1',
  createdAt: '2026-11-27T13:32:00.000Z',
  sourceDeliveryMethodName: 'InPost Paczkomat',
  orderSnapshot: {
    orderNumber: 'SHOP-4821',
    items: [
      { id: 'i1', quantity: 2, price: 50, name: 'Bukiet róż' },
      { id: 'i2', quantity: 1, price: 20, name: 'Kartka' },
    ],
    totals: { subtotal: 120, tax: 0, shipping: 0, total: 120, currency: 'PLN' },
    shippingAddress: { firstName: 'Anna', lastName: 'Kowalska', address1: 'Kwiatowa 1', city: 'Gdańsk', postalCode: '80-001', country: 'PL' },
  },
} as unknown as OrderRecord;

describe('AutomationOrderPicker (#4472)', () => {
  it('should show what is in the order, who bought it and how it ships, not just an id', async () => {
    const onSelect = vi.fn();
    renderWithProviders(
      <AutomationOrderPicker orders={[ORDER]} selected="" onSelect={onSelect} sourceName={() => 'Allegro'} />,
      { apiClient: createMockApiClient(), sessionAdapter: createAuthenticatedSessionAdapter() },
    );
    const row = screen.getByTestId('automation-order-ol_order_1');
    expect(row).toHaveTextContent('2× Bukiet róż');
    expect(row).toHaveTextContent('+1 more');
    expect(row).toHaveTextContent('SHOP-4821');
    expect(row).toHaveTextContent('Anna Kowalska');
    expect(row).toHaveTextContent('InPost Paczkomat');
    expect(row).toHaveTextContent('Allegro');
    await userEvent.setup().click(row);
    expect(onSelect).toHaveBeenCalledWith('ol_order_1');
  });
});
