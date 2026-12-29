import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ReceiveUnknown } from './receive-unknown';

const copy = getMessages('return-receive').unknown;

afterEach(cleanup);

const order = {
  internalOrderId: 'ol_order_1',
  sourceConnectionId: 'c1',
  createdAt: '2026-12-12T10:00:00.000Z',
  orderSnapshot: {
    orderNumber: '1090',
    placedAt: '2026-12-12T10:00:00.000Z',
    shippingAddress: { firstName: 'Jan', lastName: 'Mazur', address1: 'Długa 1', city: 'Kraków', postalCode: '31-147', country: 'PL' },
    items: [
      { id: 'i1', sku: 'TEE-M', name: 'Koszulka', quantity: 2, price: 49 },
      { id: 'i2', sku: 'SOAP', name: 'Mydło', quantity: 1, price: 19 },
    ],
  },
};

describe('ReceiveUnknown (#4624 E5)', () => {
  it('should find the order and record a return of every line it sold', async () => {
    const listRows = vi.fn().mockResolvedValue({ items: [order], hasMore: false });
    const record = vi.fn().mockResolvedValue({ returnId: 'ol_return_9', internalOrderId: 'ol_order_1', origin: 'operator_authored', openedAt: '' });
    const onRecorded = vi.fn();
    const apiClient = createMockApiClient({
      orders: { listRows },
      returns: { record },
      connections: { list: vi.fn().mockResolvedValue([{ id: 'c1', name: 'Shoper', enabledCapabilities: [] }]) },
    });
    renderWithProviders(<ReceiveUnknown onRecorded={onRecorded} onBack={vi.fn()} />, { apiClient });

    await userEvent.type(screen.getByRole('textbox', { name: copy.label }), 'Mazur');
    expect(await screen.findByText('Jan Mazur')).toBeInTheDocument();
    expect(await screen.findByText(/Shoper, 3 /)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.pick }));

    await waitFor(() => expect(onRecorded).toHaveBeenCalledWith('ol_return_9'));
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        internalOrderId: 'ol_order_1',
        sourceConnectionId: 'c1',
        lines: [
          expect.objectContaining({ sku: 'TEE-M', quantityAdvised: 2 }),
          expect.objectContaining({ sku: 'SOAP', quantityAdvised: 1 }),
        ],
      }),
    );
  });

  it('should not search on a single character', async () => {
    const listRows = vi.fn().mockResolvedValue({ items: [], hasMore: false });
    renderWithProviders(<ReceiveUnknown onRecorded={vi.fn()} onBack={vi.fn()} />, {
      apiClient: createMockApiClient({ orders: { listRows } }),
    });
    await userEvent.type(screen.getByRole('textbox', { name: copy.label }), 'M');
    expect(listRows).not.toHaveBeenCalled();
  });
});
