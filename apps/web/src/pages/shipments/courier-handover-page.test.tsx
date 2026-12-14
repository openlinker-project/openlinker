import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type { CourierHandoverResult, Shipment } from '../../features/shipments/api/shipments.types';
import { CourierHandoverPage } from './courier-handover-page';

afterEach(cleanup);

function parcel(id: string, connectionId: string, carrier: string | null): Shipment {
  return {
    id,
    orderId: `ol_order_${id}`,
    customerId: null,
    connectionId,
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: `pkg-${id}`,
    paczkomatId: null,
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber: `WB-${id}`,
    carrier,
    labelPdfRef: null,
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    providerCode: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    orderSummary: {
      orderNumber: `#${id}`,
      firstItemName: `Item ${id}`,
      firstItemImageUrl: null,
      itemCount: 1,
    },
    waybillRelay: null,
  };
}

const ITEMS = [
  parcel('a', 'conn-allegro', 'dpd'),
  parcel('b', 'conn-allegro', 'dpd'),
  parcel('c', 'conn-allegro', 'inpost'),
];

function renderPage(
  shipments: Record<string, unknown>,
  options: { readOnly?: boolean } = {}
): void {
  const apiClient = createMockApiClient({
    shipments: {
      list: vi.fn().mockResolvedValue({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 }),
      ...shipments,
    },
    connections: {
      list: vi
        .fn()
        .mockResolvedValue([{ ...sampleConnection, id: 'conn-allegro', name: 'Allegro shop' }]),
    },
  });
  renderWithProviders(<CourierHandoverPage />, {
    apiClient,
    sessionAdapter: options.readOnly
      ? createAuthenticatedSessionAdapter({
          id: 'u2',
          username: 'viewer',
          email: null,
          role: 'viewer',
          permissions: ['shipments:read'],
        })
      : createAuthenticatedSessionAdapter(),
  });
}

function handed(ids: string[], hasProtocol: boolean): CourierHandoverResult {
  return {
    handover: {
      id: 'ho-1',
      connectionId: 'conn-allegro',
      shipmentIds: ids,
      hasProtocol,
      protocolContentType: hasProtocol ? 'application/pdf' : null,
      createdAt: new Date().toISOString(),
    },
    shipments: ids.map((shipmentId) => ({
      shipmentId,
      outcome: 'handed-over' as const,
      relayQueued: true,
    })),
  };
}

describe('CourierHandoverPage', () => {
  it('should show one card per connection and carrier', async () => {
    renderPage({});

    expect(await screen.findByRole('region', { name: 'DPD, Allegro shop' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'InPost, Allegro shop' })).toBeInTheDocument();
  });

  it('should send only the ticked parcels of that card and then offer the protocol', async () => {
    const handOver = vi.fn().mockResolvedValue(handed(['a'], true));
    const downloadHandoverProtocol = vi
      .fn()
      .mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    URL.createObjectURL = vi.fn(() => 'blob:protocol');
    URL.revokeObjectURL = vi.fn();
    renderPage({ handOver, downloadHandoverProtocol });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Parcel #b' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Hand to courier (1)' }));

    await waitFor(() =>
      expect(handOver).toHaveBeenCalledWith({ connectionId: 'conn-allegro', shipmentIds: ['a'] })
    );
    const done = await within(card).findByTestId('courier-handover-done');
    expect(done).toHaveTextContent('1 parcel');
    fireEvent.click(within(done).getByRole('button', { name: 'Download protocol' }));
    await waitFor(() => expect(downloadHandoverProtocol).toHaveBeenCalledWith('ho-1'));
  });

  it('should show the result before the list finishes reloading', async () => {
    // The reload after a handover drops the handed-over parcels. If the result
    // waited for it, a card whose parcels all left would unmount first and its
    // result and protocol would be lost.
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 })
      .mockReturnValue(new Promise(() => undefined));
    renderPage({ list, handOver: vi.fn().mockResolvedValue(handed(['a', 'b'], true)) });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    fireEvent.click(within(card).getByRole('button', { name: 'Hand to courier (2)' }));

    expect(await within(card).findByTestId('courier-handover-done')).toHaveTextContent('2 parcels');
  });

  it('should keep a finished card in its place when its parcels leave the list', async () => {
    const remaining = [ITEMS[2]];
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 })
      .mockResolvedValue({ items: remaining, total: remaining.length, limit: 100, offset: 0 });
    renderPage({ list, handOver: vi.fn().mockResolvedValue(handed(['a', 'b'], true)) });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    fireEvent.click(within(card).getByRole('button', { name: 'Hand to courier (2)' }));
    await within(card).findByTestId('courier-handover-done');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));

    const names = screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(names.indexOf('DPD, Allegro shop')).toBeLessThan(names.indexOf('InPost, Allegro shop'));
  });

  it('should say when the carrier issues no protocol and name the skipped parcels', async () => {
    const result = handed(['c'], false);
    result.shipments.push({ shipmentId: 'x', outcome: 'already-handed-over', relayQueued: false });
    renderPage({ handOver: vi.fn().mockResolvedValue(result) });

    const card = await screen.findByRole('region', { name: 'InPost, Allegro shop' });
    fireEvent.click(within(card).getByRole('button', { name: 'Hand to courier (1)' }));

    const done = await within(card).findByTestId('courier-handover-done');
    expect(done).toHaveTextContent('The carrier issued no protocol for these parcels.');
    expect(done).toHaveTextContent('already handed over: 1');
    expect(
      within(done).queryByRole('button', { name: 'Download protocol' })
    ).not.toBeInTheDocument();
  });

  it('should lock the controls for a role that can only view shipments', async () => {
    renderPage({}, { readOnly: true });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    expect(within(card).getByRole('button', { name: 'Hand to courier (2)' })).toBeDisabled();
    expect(within(card).getByRole('checkbox', { name: 'Parcel #a' })).toBeDisabled();
  });

  it('should say there is nothing to hand over when no parcel waits', async () => {
    renderPage({ list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 }) });

    expect(await screen.findByText('No parcels to hand over')).toBeInTheDocument();
  });
});
