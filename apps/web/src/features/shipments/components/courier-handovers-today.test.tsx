import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMockApiClient, renderWithProviders, sampleConnection } from '../../../test/test-utils';
import { mockMobileViewport } from '../../../test/viewport';
import type { Connection } from '../../connections';
import type { CourierHandover } from '../api/shipments.types';
import { CourierHandoversToday, handoverRangeWindow } from './courier-handovers-today';

afterEach(cleanup);

const dhl: Connection = { ...sampleConnection, id: 'conn-dhl', name: 'DHL firma', platformType: 'dhl-parcel' };
const inpost: Connection = { ...sampleConnection, id: 'conn-inpost', name: 'InPost paczkomaty', platformType: 'inpost' };

function handover(id: string, connectionId: string, overrides: Partial<CourierHandover> = {}): CourierHandover {
  return {
    id,
    connectionId,
    shipmentIds: [`s-${id}`],
    hasProtocol: true,
    protocolContentType: 'application/pdf',
    protocolIssue: null,
    protocolIssueMessage: null,
    createdAt: new Date().toISOString(),
    parcels: [{ shipmentId: `s-${id}`, trackingNumber: `WB-${id}`, orderId: `ol_order_${id}` }],
    ...overrides,
  };
}

function render(
  byConnection: Record<string, CourierHandover[]>,
  connections = [dhl, inpost]
): ReturnType<typeof vi.fn> {
  const listHandovers = vi.fn((connectionId: string) => Promise.resolve(byConnection[connectionId] ?? []));
  renderWithProviders(<CourierHandoversToday connections={connections} />, {
    apiClient: createMockApiClient({ shipments: { listHandovers } }),
  });
  return listHandovers;
}

describe('CourierHandoversToday', () => {
  it('should stay on screen with the empty copy when nothing was handed over', async () => {
    render({});

    expect(await screen.findByText('Nothing handed over yet today.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Handed over today' })).toBeInTheDocument();
  });

  it('should group handovers per carrier account with totals and say once that a carrier issues no protocol', async () => {
    render({
      'conn-dhl': [handover('a', 'conn-dhl'), handover('b', 'conn-dhl')],
      'conn-inpost': [handover('c', 'conn-inpost', { hasProtocol: false, protocolContentType: null })],
    });

    expect(await screen.findByText('Today: 3 parcels, 3 handovers')).toBeInTheDocument();
    const dhlGroup = screen.getByRole('region', { name: /DHL firma/ });
    expect(within(dhlGroup).getByText('2 handovers, 2 parcels')).toBeInTheDocument();
    expect(within(dhlGroup).getAllByRole('button', { name: 'Download protocol' })).toHaveLength(2);
    const inpostGroup = screen.getByRole('region', { name: /InPost paczkomaty/ });
    expect(within(inpostGroup).getByText('This carrier issues no protocol')).toBeInTheDocument();
    expect(within(inpostGroup).queryByText('no protocol')).not.toBeInTheDocument();
  });

  it('should show the parcels a carrier reported collected as one row, with no protocol to fetch', async () => {
    const byCarrier = { source: 'carrier' as const, hasProtocol: false, protocolContentType: null };
    render({
      'conn-inpost': [
        handover('a', 'conn-inpost', byCarrier),
        handover('b', 'conn-inpost', byCarrier),
        handover('c', 'conn-inpost', byCarrier),
      ],
    });

    const group = await screen.findByRole('region', { name: /InPost paczkomaty/ });
    expect(within(group).getByText('1 handover, 3 parcels')).toBeInTheDocument();
    expect(within(group).getByText('Confirmed by the carrier')).toBeInTheDocument();
    expect(within(group).queryByText('This carrier issues no protocol')).not.toBeInTheDocument();
    expect(within(group).queryByRole('button', { name: 'Download protocol' })).not.toBeInTheDocument();
  });

  it('should offer a check again for a protocol that is not ready yet', async () => {
    render({ 'conn-dhl': [handover('a', 'conn-dhl', { hasProtocol: false, protocolContentType: null, protocolIssue: 'later' })] });

    expect(await screen.findByText('Protocol not ready yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
  });

  it('should expand a handover to its tracking numbers without another request', async () => {
    const listHandovers = render({
      'conn-dhl': [
        handover('a', 'conn-dhl', {
          shipmentIds: ['s1', 's2'],
          parcels: [
            { shipmentId: 's1', trackingNumber: 'WB-1', orderId: 'ol_order_1' },
            { shipmentId: 's2', trackingNumber: 'WB-2', orderId: 'ol_order_2' },
          ],
        }),
      ],
    });
    const toggle = await screen.findByRole('button', { expanded: false, name: /2 parcels/ });
    const calls = listHandovers.mock.calls.length;

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(within(panel).getByText('WB-1')).toBeInTheDocument();
    expect(within(panel).getByText('WB-2')).toBeInTheDocument();
    expect(within(panel).getAllByRole('link', { name: 'Order' })[0]).toHaveAttribute('href', '/orders/ol_order_1');
    expect(listHandovers.mock.calls.length).toBe(calls);
  });

  it('should ask for yesterday with an exclusive upper bound when the day picker changes', async () => {
    const listHandovers = render({});
    await screen.findByText('Nothing handed over yet today.');

    fireEvent.click(screen.getByRole('radio', { name: 'Yesterday' }));

    expect(await screen.findByText('Nothing was handed over that day.')).toBeInTheDocument();
    const last = listHandovers.mock.calls.at(-1) as unknown as [string, string, string];
    expect(new Date(last[2]).getTime() - new Date(last[1]).getTime()).toBeGreaterThan(0);
  });

  it('should start groups closed on a phone and open them on tap', async () => {
    const viewport = mockMobileViewport();
    try {
      render({ 'conn-dhl': [handover('a', 'conn-dhl')] });
      const head = await screen.findByRole('button', { name: /DHL firma/, expanded: false });
      expect(screen.queryByRole('button', { name: 'Download protocol' })).not.toBeInTheDocument();

      fireEvent.click(head);

      expect(screen.getByRole('button', { name: 'Download protocol' })).toBeInTheDocument();
    } finally {
      viewport.restore();
    }
  });
});

describe('handoverRangeWindow', () => {
  const midnight = new Date(2026, 11, 15);

  it('should keep today open-ended and close yesterday at midnight', () => {
    expect(handoverRangeWindow('today', midnight)).toEqual({ since: midnight.toISOString() });
    expect(handoverRangeWindow('yesterday', midnight)).toEqual({
      since: new Date(2026, 11, 14).toISOString(),
      until: midnight.toISOString(),
    });
    expect(handoverRangeWindow('week', midnight)).toEqual({ since: new Date(2026, 11, 9).toISOString() });
  });
});
