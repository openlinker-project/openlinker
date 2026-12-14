import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../test/test-utils';
import type {
  BookCourierPickupInput,
  CourierPickup,
  CourierPickupCapabilities,
  PickupBatchInput,
  Shipment,
} from '../../features/shipments/api/shipments.types';
import { CourierHandoverPage } from './courier-handover-page';

afterEach(cleanup);

function parcel(id: string): Shipment {
  return {
    id,
    orderId: `ol_order_${id}`,
    customerId: null,
    connectionId: 'conn-allegro',
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: `pkg-${id}`,
    paczkomatId: null,
    sourceDeliveryMethodId: null,
    deliveryIntent: null,
    trackingNumber: `WB-${id}`,
    carrier: 'dpd',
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

const ITEMS = [parcel('a'), parcel('b')];
const CARD = 'DPD, Allegro shop';

function pickup(overrides: Partial<CourierPickup>): CourierPickup {
  return {
    id: 'pk-1',
    connectionId: 'conn-allegro',
    carrier: 'dpd',
    status: 'requested',
    shipmentIds: ['a', 'b'],
    window: { date: '2026-12-16', from: '12:00', to: '16:00' },
    carrierPickupReference: null,
    providerCode: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function renderPage(
  caps: Partial<CourierPickupCapabilities>,
  shipments: Record<string, unknown> = {},
  options: { readOnly?: boolean } = {}
): void {
  const apiClient = createMockApiClient({
    shipments: {
      list: vi.fn().mockResolvedValue({ items: ITEMS, total: ITEMS.length, limit: 100, offset: 0 }),
      pickupCapabilities: vi
        .fn()
        .mockResolvedValue({ canBook: true, proposesWindows: true, canCancel: false, ...caps }),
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

/** The handover section once its "Kurier" line is in: the status sits under the title, its buttons beside the primary one. */
async function pickupLine(): Promise<HTMLElement> {
  const card = await screen.findByRole('region', { name: CARD });
  await within(card).findByTestId('courier-pickup-line');
  return card;
}

describe('CourierHandoverPage courier pickup', () => {
  it('should list the carrier windows and book the ticked parcels with the chosen one', async () => {
    const listPickupWindows = vi.fn((input: PickupBatchInput) =>
      Promise.resolve([
        { date: input.readyDate, from: '10:00', to: '14:00' },
        { date: input.readyDate, from: '14:00', to: '18:00' },
      ])
    );
    const bookPickup = vi
      .fn<(input: BookCourierPickupInput) => Promise<CourierPickup>>()
      .mockResolvedValue(pickup({}));
    renderPage({}, { listPickupWindows, bookPickup });

    const card = await screen.findByRole('region', { name: CARD });
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Parcel #b' }));
    fireEvent.click(await within(card).findByRole('button', { name: 'Book a courier' }));

    const panel = await screen.findByRole('dialog');
    const submit = within(panel).getByRole('button', { name: 'Book a courier' });
    expect(submit).toBeDisabled();
    fireEvent.click(await within(panel).findByRole('radio', { name: /14:00-18:00/ }));
    fireEvent.click(within(panel).getByRole('button', { name: /^Book a courier: / }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    const sent = bookPickup.mock.calls[0][0];
    expect(sent.shipmentIds).toEqual(['a']);
    expect(sent.window).toEqual({ date: sent.readyDate, from: '14:00', to: '18:00' });
    expect(listPickupWindows).toHaveBeenCalledWith(expect.objectContaining({ shipmentIds: ['a'] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('should book without a window when the carrier picks the time itself', async () => {
    const listPickupWindows = vi.fn();
    const bookPickup = vi.fn().mockResolvedValue(pickup({ window: null }));
    renderPage({ proposesWindows: false }, { listPickupWindows, bookPickup });

    fireEvent.click(
      await within(await pickupLine()).findByRole('button', { name: 'Book a courier' })
    );
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveTextContent('The carrier sets the pickup time after the booking.');
    // No day to choose: the carrier takes no date either.
    expect(within(panel).queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(panel).toHaveTextContent('You cannot cancel this booking from OpenLinker.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a courier' }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    expect(bookPickup.mock.calls[0][0]).not.toHaveProperty('window');
    expect(bookPickup.mock.calls[0][0]).not.toHaveProperty('readyDate');
    expect(listPickupWindows).not.toHaveBeenCalled();
  });

  it('should book the day alone when the carrier gave no hours for it', async () => {
    const listPickupWindows = vi.fn().mockResolvedValue([]);
    const bookPickup = vi.fn().mockResolvedValue(pickup({ window: null }));
    renderPage({}, { listPickupWindows, bookPickup });

    fireEvent.click(
      await within(await pickupLine()).findByRole('button', { name: 'Book a courier' })
    );
    const panel = await screen.findByRole('dialog');
    expect(
      await within(panel).findByText(/The carrier gave no hours for this day/)
    ).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a courier' }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    expect(bookPickup.mock.calls[0][0]).not.toHaveProperty('window');
    expect(bookPickup.mock.calls[0][0]).toHaveProperty('readyDate');
  });

  it('should show a waiting booking, ask the carrier again and offer to cancel it', async () => {
    const pickupAction = vi.fn().mockResolvedValue(pickup({ status: 'confirmed' }));
    renderPage(
      { canCancel: true },
      { listPickups: vi.fn().mockResolvedValue([pickup({})]), pickupAction }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('Waiting for the carrier')).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: 'Cancel the courier' })).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'refresh'));
  });

  it('should show a confirmed booking with its reference and no cancel when the carrier cannot cancel', async () => {
    renderPage(
      {},
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([pickup({ status: 'confirmed', carrierPickupReference: '4471882' })]),
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('Booked')).toBeInTheDocument();
    expect(line).toHaveTextContent('12:00-16:00');
    expect(line).toHaveTextContent('booking 4471882');
    expect(
      within(line).queryByRole('button', { name: 'Cancel the courier' })
    ).not.toBeInTheDocument();
  });

  it('should show the carrier refusal and book again from it', async () => {
    renderPage(
      {},
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([
            pickup({ status: 'refused', errorMessage: 'No courier at 12:00-16:00' }),
          ]),
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('No courier at 12:00-16:00')).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Book again' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('should send a failed booking again or abandon it', async () => {
    const pickupAction = vi.fn().mockResolvedValue(pickup({ status: 'requested' }));
    renderPage(
      {},
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'failed' })]), pickupAction }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('No answer')).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'retry'));
    fireEvent.click(within(line).getByRole('button', { name: 'Abandon' }));
    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'cancel'));
  });

  it('should say the carrier cannot be booked from OpenLinker instead of hiding the line', async () => {
    renderPage({ canBook: false });

    const line = await pickupLine();
    expect(within(line).getByTestId('courier-pickup-line')).toHaveTextContent(
      'Book it in the carrier panel.'
    );
    expect(within(line).queryByRole('button', { name: 'Book a courier' })).not.toBeInTheDocument();
  });

  it('should lock the pickup actions for a role that can only view shipments', async () => {
    renderPage(
      {},
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'failed' })]) },
      { readOnly: true }
    );

    const line = await pickupLine();
    expect(await within(line).findByRole('button', { name: 'Send again' })).toBeDisabled();
    expect(within(line).getByRole('button', { name: 'Abandon' })).toBeDisabled();
  });

  it('should lock booking for a role that can only view shipments', async () => {
    renderPage({}, {}, { readOnly: true });

    expect(
      await within(await pickupLine()).findByRole('button', { name: 'Book a courier' })
    ).toBeDisabled();
  });
});
