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

function handed(
  ids: string[],
  hasProtocol: boolean,
  protocolIssue: 'later' | 'failed' | null = null
): CourierHandoverResult {
  return {
    handover: {
      id: 'ho-1',
      connectionId: 'conn-allegro',
      shipmentIds: ids,
      hasProtocol,
      protocolContentType: hasProtocol ? 'application/pdf' : null,
      protocolIssue,
      protocolIssueMessage: protocolIssue ? 'DHL has no parcels to report yet' : null,
      createdAt: new Date().toISOString(),
    },
    shipments: ids.map((shipmentId) => ({
      shipmentId,
      outcome: 'handed-over' as const,
      relayQueued: true,
    })),
  };
}

/** The card's handover button; its label ends with the count of waiting parcels. */
const HAND_OVER = /^Hand over to the courier \(\d+\)$/;

/** Opens the card's handover panel, ticks the given parcels and hands them over. */
async function handOverFrom(card: HTMLElement, orders: string[], submit: string): Promise<void> {
  fireEvent.click(within(card).getByRole('button', { name: HAND_OVER }));
  const panel = await screen.findByRole('dialog');
  for (const order of orders) {
    fireEvent.click(within(panel).getByRole('checkbox', { name: `Parcel ${order}` }));
  }
  fireEvent.click(within(panel).getByRole('button', { name: submit }));
}

function stubDownload(): ReturnType<typeof vi.fn> {
  URL.createObjectURL = vi.fn(() => 'blob:protocol');
  URL.revokeObjectURL = vi.fn();
  return vi.fn().mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
}

/** The rail's rows, in the order the page lists the carrier accounts. */
function railRows(): HTMLElement[] {
  return within(screen.getByRole('navigation', { name: 'Carrier accounts' })).getAllByRole('button');
}

/** Opens a carrier account from the rail, as the operator clicks its row. */
async function openAccount(carrier: string, name: string): Promise<HTMLElement> {
  await screen.findByRole('navigation', { name: 'Carrier accounts' });
  const row = railRows().find((r) => r.textContent?.includes(carrier));
  if (!row) throw new Error(`No rail row for ${carrier}`);
  fireEvent.click(row);
  return screen.findByRole('region', { name });
}

describe('CourierHandoverPage', () => {
  it('should show one card per connection and carrier with its three steps', async () => {
    renderPage({});

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    expect(railRows().some((r) => r.textContent?.includes('InPost'))).toBe(true);
    const steps = within(card).getByRole('list', { name: 'Pickup progress' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(4);
    expect(within(steps).getByText('Handed over 0/2')).toBeInTheDocument();
    expect(within(steps).getByText('Protocol')).toBeInTheDocument();
  });

  it('should start with nothing ticked and hand over only what the operator ticks', async () => {
    const handOver = vi.fn().mockResolvedValue(handed(['a'], true));
    renderPage({ handOver, downloadHandoverProtocol: stubDownload() });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    fireEvent.click(within(card).getByRole('button', { name: 'Hand over to the courier (2)' }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByRole('button', { name: 'Tick the parcels' })).toBeDisabled();
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Parcel #a' }));
    expect(within(panel).getByRole('checkbox', { name: 'Parcel #b' })).not.toBeChecked();
    fireEvent.click(within(panel).getByRole('button', { name: 'Hand over 1 parcel' }));

    await waitFor(() =>
      expect(handOver).toHaveBeenCalledWith({ connectionId: 'conn-allegro', shipmentIds: ['a'] })
    );
  });

  it('should tick a parcel by its scanned waybill and say when the code is not on the card', async () => {
    renderPage({});

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    fireEvent.click(within(card).getByRole('button', { name: 'Hand over to the courier (2)' }));
    const panel = await screen.findByRole('dialog');
    const scan = within(panel).getByRole('textbox', { name: 'Waybill or order number' });
    fireEvent.change(scan, { target: { value: 'WB-b' } });
    fireEvent.submit(scan);
    expect(within(panel).getByRole('checkbox', { name: 'Parcel #b' })).toBeChecked();

    fireEvent.change(scan, { target: { value: 'WB-zzz' } });
    fireEvent.submit(scan);
    expect(
      await within(panel).findByText('This parcel is not on the pickup list: WB-zzz')
    ).toBeInTheDocument();
  });

  it('should download the protocol on its own after the handover and tell the channels', async () => {
    const downloadHandoverProtocol = stubDownload();
    renderPage({
      handOver: vi.fn().mockResolvedValue(handed(['a'], true)),
      downloadHandoverProtocol,
    });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    await handOverFrom(card, ['#a'], 'Hand over 1 parcel');

    const done = await within(card).findByTestId('courier-handover-done');
    expect(done).toHaveTextContent('1 parcel');
    expect(done).toHaveTextContent('We will tell the sales channel that 1 parcel was sent.');
    await waitFor(() => expect(downloadHandoverProtocol).toHaveBeenCalledWith('ho-1'));
    fireEvent.click(await within(done).findByRole('button', { name: 'Download protocol' }));
    await waitFor(() => expect(downloadHandoverProtocol).toHaveBeenCalledTimes(2));
  });

  it('should keep the handover when the carrier gives the protocol only later, and fetch it again', async () => {
    const downloadHandoverProtocol = stubDownload();
    const retryHandoverProtocol = vi.fn().mockResolvedValue(handed(['a'], true).handover);
    renderPage({
      handOver: vi.fn().mockResolvedValue(handed(['a'], false, 'later')),
      downloadHandoverProtocol,
      retryHandoverProtocol,
    });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    await handOverFrom(card, ['#a'], 'Hand over 1 parcel');

    const done = await within(card).findByTestId('courier-handover-done');
    expect(done).toHaveTextContent('Handed over');
    expect(done).toHaveTextContent('The carrier issues the protocol on the shipment day.');
    expect(downloadHandoverProtocol).not.toHaveBeenCalled();
    fireEvent.click(await within(done).findByRole('button', { name: 'Download protocol again' }));
    await waitFor(() => expect(retryHandoverProtocol).toHaveBeenCalledWith('ho-1'));
    fireEvent.click(await within(done).findByRole('button', { name: 'Download protocol' }));
    await waitFor(() => expect(downloadHandoverProtocol).toHaveBeenCalledWith('ho-1'));
  });

  it('should list locker drop-offs apart, with no courier and no protocol, and mark them as sent', async () => {
    const locker = { ...parcel('d', 'conn-allegro', 'inpost'), shippingMethod: 'paczkomat' as const };
    const items = [ITEMS[0], locker];
    const handOver = vi.fn().mockResolvedValue(handed(['d'], false));
    renderPage({
      list: vi.fn().mockResolvedValue({ items, total: items.length, limit: 100, offset: 0 }),
      pickupCapabilities: vi.fn().mockResolvedValue({
        canBook: true,
        proposesWindows: false,
        canCancel: true,
        canCancelConfirmed: true,
        issuesProtocol: true,
        dropOffMethods: ['paczkomat'],
      }),
      handOver,
    });

    const card = await openAccount('InPost', 'InPost, Allegro shop');
    const dropOff = await within(card).findByTestId('handover-dropoff');
    expect(dropOff).toHaveTextContent('You put 1 parcel in a locker yourself. No courier comes for it.');
    expect(
      within(card).queryByRole('list', { name: 'Pickup progress' }),
      'no courier steps for a locker-only card'
    ).toBeNull();

    fireEvent.click(within(dropOff).getByRole('button', { name: 'Mark as sent (1)' }));
    const panel = await screen.findByRole('dialog', { name: 'Dropped off at the locker' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Parcel #d' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Mark 1 parcel as sent' }));
    await waitFor(() =>
      expect(handOver).toHaveBeenCalledWith({ connectionId: 'conn-allegro', shipmentIds: ['d'] })
    );
  });

  it('should say a protocol comes later in the handed-over list, and ask the carrier again from there', async () => {
    const retryHandoverProtocol = vi.fn().mockResolvedValue(handed(['a'], true).handover);
    renderPage({
      listHandovers: vi.fn().mockResolvedValue([handed(['a'], false, 'later').handover]),
      retryHandoverProtocol,
    });

    fireEvent.click(await screen.findByRole('tab', { name: /^Handed over/ }));
    const today = await screen.findByRole('region', { name: 'Handed over today' });
    expect(await within(today).findByText('Protocol not ready yet')).toBeInTheDocument();
    fireEvent.click(within(today).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(retryHandoverProtocol).toHaveBeenCalledWith('ho-1'));
  });

  it('should show the result before the list finishes reloading', async () => {
    // The reload after a handover drops the handed-over parcels. If the result
    // waited for it, a card whose parcels all left would unmount first and its
    // result and protocol would be lost.
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 })
      .mockReturnValue(new Promise(() => undefined));
    renderPage({
      list,
      handOver: vi.fn().mockResolvedValue(handed(['a', 'b'], true)),
      downloadHandoverProtocol: stubDownload(),
    });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    await handOverFrom(card, ['#a', '#b'], 'Hand over 2 parcels');

    expect(await within(card).findByTestId('courier-handover-done')).toHaveTextContent('2 parcels');
  });

  it('should keep a finished card in its place when its parcels leave the list', async () => {
    const remaining = [ITEMS[2]];
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 })
      .mockResolvedValue({ items: remaining, total: remaining.length, limit: 100, offset: 0 });
    renderPage({
      list,
      handOver: vi.fn().mockResolvedValue(handed(['a', 'b'], true)),
      downloadHandoverProtocol: stubDownload(),
    });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    await handOverFrom(card, ['#a', '#b'], 'Hand over 2 parcels');
    await within(card).findByTestId('courier-handover-done');
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));

    expect(
      await within(card).findByText('Every parcel from this card is handed over.')
    ).toBeInTheDocument();
    // The account stays open, and the board moves it to what already left.
    const dpd = railRows().find((r) => r.textContent?.includes('DPD'));
    expect(dpd).toHaveAttribute('aria-current', 'true');
    expect(dpd?.closest('.courier-rail__group')).toHaveTextContent('Handed over today');
  });

  it('should say when the carrier issues no protocol and name the skipped parcels', async () => {
    const result = handed(['c'], false);
    result.shipments.push({ shipmentId: 'x', outcome: 'already-handed-over', relayQueued: false });
    renderPage({ handOver: vi.fn().mockResolvedValue(result) });

    const card = await openAccount('InPost', 'InPost, Allegro shop');
    await handOverFrom(card, ['#c'], 'Hand over 1 parcel');

    const done = await within(card).findByTestId('courier-handover-done');
    expect(done).toHaveTextContent('This carrier issues no protocol for these parcels.');
    expect(done).toHaveTextContent('already handed over: 1');
    expect(
      within(done).queryByRole('button', { name: 'Download protocol' })
    ).not.toBeInTheDocument();
  });

  it('should lock the handover for a role that can only view shipments', async () => {
    renderPage({}, { readOnly: true });

    const card = await screen.findByRole('region', { name: 'DPD, Allegro shop' });
    expect(within(card).getByRole('button', { name: 'Hand over to the courier (2)' })).toBeDisabled();
  });

  it('should say there is nothing to hand over when no parcel waits', async () => {
    renderPage({ list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 }) });

    expect(await screen.findByText('Nothing waits for the courier')).toBeInTheDocument();
  });
});
