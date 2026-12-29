import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMockApiClient, renderWithProviders } from '../../../test/test-utils';
import type { Shipment } from '../api/shipments.types';
import { CourierHandoverPanel } from './courier-handover-panel';

afterEach(cleanup);

function parcel(id: string, order: string, waybill: string): Shipment {
  return {
    id,
    orderId: `ol_order_${id}`,
    customerId: null,
    connectionId: 'conn-dhl',
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: `pkg-${id}`,
    paczkomatId: null,
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber: waybill,
    carrier: 'dhl',
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: '2026-12-07T09:11:00.000Z',
    updatedAt: '2026-12-07T09:12:00.000Z',
    orderSummary: { orderNumber: order } as Shipment['orderSummary'],
    waybillRelay: null,
  };
}

function renderPanel(issuesProtocol: boolean | null = true): ReturnType<typeof vi.fn> {
  const handOver = vi.fn().mockResolvedValue({ handover: null, shipments: [] });
  renderWithProviders(
    <CourierHandoverPanel
      open
      onOpenChange={vi.fn()}
      connectionId="conn-dhl"
      kicker="DHL"
      parcels={[parcel('a', '1042', 'WB-1042'), parcel('b', '1043', 'WB-1043')]}
      onResult={vi.fn()}
      issuesProtocol={issuesProtocol}
    />,
    { apiClient: createMockApiClient({ shipments: { handOver } }) }
  );
  return handOver;
}

describe('CourierHandoverPanel', () => {
  it('should start with every parcel ticked and nothing to scan', () => {
    renderPanel();

    expect(screen.getByRole('checkbox', { name: 'Parcel 1042' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Parcel 1043' })).toBeChecked();
    expect(screen.getByText('2 of 2 parcels')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hand over 2 parcels and get the protocol' })).toBeEnabled();
  });

  it('should hand over only what stays ticked', async () => {
    const handOver = renderPanel();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Parcel 1043' }));
    expect(screen.getByText('1 of 2 parcels')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hand over 1 parcel and get the protocol' }));

    await waitFor(() => expect(handOver).toHaveBeenCalledWith({ connectionId: 'conn-dhl', shipmentIds: ['a'] }));
  });

  it('should not promise a protocol from a carrier that gives none', () => {
    renderPanel(false);

    expect(screen.getByRole('button', { name: 'Hand over 2 parcels' })).toBeInTheDocument();
  });

  it('should untick everything at once and refuse an empty handover', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Untick all' }));

    expect(screen.getByText('0 of 2 parcels')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tick the parcels' })).toBeDisabled();
  });
});
