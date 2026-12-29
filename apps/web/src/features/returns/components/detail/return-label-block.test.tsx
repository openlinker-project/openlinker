import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiClient, renderWithProviders } from '../../../../test/test-utils';
import { getMessages } from '../../../../shared/i18n';
import { ReturnLabelBlock } from './return-label-block';

const copy = getMessages('returns').returnLabel;

afterEach(cleanup);

describe('ReturnLabelBlock (#4624 E5)', () => {
  it('should buy a label to the shop locker with the chosen carrier and size', async () => {
    const issueReturnLabel = vi.fn().mockResolvedValue({ shipmentId: 's1', status: 'generated', trackingNumber: null });
    const apiClient = createMockApiClient({
      returns: { issueReturnLabel },
      shipments: { list: vi.fn().mockResolvedValue({ items: [], total: 0 }) },
      connections: {
        list: vi.fn().mockResolvedValue([{ id: 'inpost-1', name: 'InPost', enabledCapabilities: ['ShippingProviderManager'] }]),
      },
    });
    renderWithProviders(<ReturnLabelBlock returnId="r1" orderId="o1" canWrite />, { apiClient });
    await userEvent.click(screen.getByRole('button', { name: copy.create }));
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: copy.carrier }), 'inpost-1');
    await userEvent.type(screen.getByRole('textbox'), 'WAW01M');
    await userEvent.click(screen.getByRole('button', { name: copy.submit }));
    await waitFor(() =>
      expect(issueReturnLabel).toHaveBeenCalledWith('r1', { connectionId: 'inpost-1', receivingPointId: 'WAW01M', template: 'small' }),
    );
  });

  it('should show the bought label with its PDF', async () => {
    const apiClient = createMockApiClient({
      shipments: {
        list: vi.fn().mockResolvedValue({
          items: [{ id: 's1', direction: 'return', status: 'generated', trackingNumber: '6022', providerShipmentId: '149', paczkomatId: 'BAL01G' }],
          total: 1,
        }),
      },
    });
    renderWithProviders(<ReturnLabelBlock returnId="r1" orderId="o1" canWrite />, { apiClient });
    expect(await screen.findByText(copy.readyTitle)).toBeInTheDocument();
    expect(screen.getByText(/6022/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.download })).toBeInTheDocument();
  });
});
