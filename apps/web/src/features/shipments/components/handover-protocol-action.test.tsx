import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Shipment } from '../api/shipments.types';
import { HandoverProtocolAction } from './handover-protocol-action';

afterEach(cleanup);

function parcel(id: string, status: Shipment['status'], trackingNumber: string): Shipment {
  return {
    id,
    orderId: 'ol_order_1',
    customerId: null,
    connectionId: 'conn-fg',
    shippingMethod: 'kurier',
    status,
    providerShipmentId: `pkg-${id}`,
    paczkomatId: null,
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber,
    carrier: 'dpd',
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: '2026-12-07T09:11:00.000Z',
    updatedAt: '2026-12-07T09:12:00.000Z',
    orderSummary: null,
    waybillRelay: null,
  };
}

describe('HandoverProtocolAction', () => {
  it('should list the labelled parcels of the connection and download a protocol for the ticked ones', async () => {
    const downloadProtocol = vi.fn().mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    const list = vi.fn().mockResolvedValue({
      items: [parcel('a', 'generated', 'WB-A'), parcel('b', 'dispatched', 'WB-B'), parcel('c', 'cancelled', 'WB-C')],
      total: 3,
      limit: 100,
      offset: 0,
    });
    const apiClient = createMockApiClient({ shipments: { list, downloadProtocol } });
    URL.createObjectURL = vi.fn(() => 'blob:protocol');
    URL.revokeObjectURL = vi.fn();

    renderWithProviders(<HandoverProtocolAction connectionId="conn-fg" carrierLabel="Furgonetka" />, { apiClient });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare protocol' }));

    const rows = await screen.findByTestId('handover-protocol-list');
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-fg', hasProviderShipmentId: true }),
      // The list endpoint refuses a page larger than 100 with a 400.
      expect.objectContaining({ limit: 100 }),
    );
    expect(within(rows).getByText('WB-A')).toBeInTheDocument();
    expect(within(rows).queryByText('WB-C')).not.toBeInTheDocument();

    fireEvent.click(within(rows).getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Download protocol (1)' }));

    await waitFor(() => expect(downloadProtocol).toHaveBeenCalledWith(['a']));
  });
});
