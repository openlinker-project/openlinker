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
      pickupCapabilities: vi.fn().mockResolvedValue({
        canBook: true,
        proposesWindows: true,
        canCancel: false,
        canCancelConfirmed: true,
        issuesProtocol: true,
        dropOffMethods: [],
        ...caps,
      }),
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

/** The handover card once its pickup step has loaded. */
async function pickupLine(): Promise<HTMLElement> {
  const card = await screen.findByRole('region', { name: CARD });
  await within(card).findByTestId('courier-pickup-line');
  return card;
}

describe('CourierHandoverPage courier pickup', () => {
  it('should list the carrier windows and book the parcels of the card with the chosen one', async () => {
    const listPickupWindows = vi.fn((input: PickupBatchInput) =>
      Promise.resolve({
        windows: [
          { date: input.readyDate, from: '10:00', to: '14:00' },
          { date: input.readyDate, from: '14:00', to: '18:00' },
        ],
        dayOnly: false,
      })
    );
    const bookPickup = vi
      .fn<(input: BookCourierPickupInput) => Promise<CourierPickup>>()
      .mockResolvedValue(pickup({}));
    renderPage({}, { listPickupWindows, bookPickup });

    const card = await screen.findByRole('region', { name: CARD });
    fireEvent.click(await within(card).findByRole('button', { name: 'Book a pickup' }));

    const panel = await screen.findByRole('dialog');
    const submit = within(panel).getByRole('button', { name: 'Book a pickup' });
    expect(submit).toBeDisabled();
    expect(await within(panel).findByText('Choose the pickup hours.')).toBeInTheDocument();
    fireEvent.click(await within(panel).findByRole('radio', { name: /14:00-18:00/ }));
    fireEvent.click(within(panel).getByRole('button', { name: /^Book a pickup: / }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    const sent = bookPickup.mock.calls[0][0];
    expect(sent.shipmentIds).toEqual(['a', 'b']);
    expect(sent.window).toEqual({ date: sent.readyDate, from: '14:00', to: '18:00' });
    expect(listPickupWindows).toHaveBeenCalledWith(
      expect.objectContaining({ shipmentIds: ['a', 'b'] })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('should send the phone and note for the courier only to a carrier that takes them', async () => {
    const bookPickup = vi.fn().mockResolvedValue(pickup({ window: null }));
    renderPage({ proposesWindows: false, acceptsPhone: true, acceptsNote: true }, { bookPickup });

    fireEvent.click(await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' }));
    const panel = await screen.findByRole('dialog');
    fireEvent.change(within(panel).getByLabelText('Phone for the courier'), { target: { value: '600 700 800' } });
    fireEvent.change(within(panel).getByLabelText('Note for the courier'), { target: { value: 'Gate 2' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a pickup' }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    expect(bookPickup.mock.calls[0][0]).toMatchObject({ contactPhone: '600 700 800', note: 'Gate 2' });
  });

  it('should not offer a phone or note the carrier would drop', async () => {
    renderPage({ proposesWindows: false });

    fireEvent.click(await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).queryByLabelText('Phone for the courier')).not.toBeInTheDocument();
    expect(within(panel).queryByLabelText('Note for the courier')).not.toBeInTheDocument();
  });

  it('should book without a window when the carrier picks the time itself', async () => {
    const listPickupWindows = vi.fn();
    const bookPickup = vi.fn().mockResolvedValue(pickup({ window: null }));
    renderPage({ proposesWindows: false }, { listPickupWindows, bookPickup });

    fireEvent.click(
      await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' })
    );
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveTextContent('The carrier sets the pickup time after the booking.');
    // No day to choose: the carrier takes no date either.
    expect(within(panel).queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(panel).toHaveTextContent('You cannot cancel this booking from OpenLinker.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a pickup' }));

    await waitFor(() => expect(bookPickup).toHaveBeenCalledTimes(1));
    expect(bookPickup.mock.calls[0][0]).not.toHaveProperty('window');
    expect(bookPickup.mock.calls[0][0]).not.toHaveProperty('readyDate');
    expect(listPickupWindows).not.toHaveBeenCalled();
  });

  it('should not book a day the carrier gave no hours for when it takes no day-only booking', async () => {
    renderPage(
      {},
      { listPickupWindows: vi.fn().mockResolvedValue({ windows: [], dayOnly: false }) }
    );

    fireEvent.click(
      await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' })
    );
    const panel = await screen.findByRole('dialog');
    expect(
      await within(panel).findByText(/The carrier has no free hours on this day/)
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Book a pickup' })).toBeDisabled();
  });

  it('should book the day alone when the carrier gave no hours for it', async () => {
    const listPickupWindows = vi.fn().mockResolvedValue({ windows: [], dayOnly: true });
    const bookPickup = vi.fn().mockResolvedValue(pickup({ window: null }));
    renderPage({}, { listPickupWindows, bookPickup });

    fireEvent.click(
      await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' })
    );
    const panel = await screen.findByRole('dialog');
    expect(
      await within(panel).findByText(/The carrier gave no hours for this day/)
    ).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a pickup' }));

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
    expect(await within(line).findByText('Awaiting confirmation')).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: 'Cancel the pickup' })).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Check now' }));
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
    expect(await within(line).findByText('Courier booked')).toBeInTheDocument();
    expect(line).toHaveTextContent('12:00-16:00');
    expect(within(line).getByTestId('courier-pickup-line')).toHaveTextContent('Booking no.');
    expect(within(line).getByTestId('courier-pickup-line')).toHaveTextContent('4471882');
    expect(
      within(line).queryByRole('button', { name: 'Cancel the pickup' })
    ).not.toBeInTheDocument();
  });

  it('should send a confirmed booking to the carrier panel where only a waiting one can be called off', async () => {
    renderPage(
      { canCancel: true, canCancelConfirmed: false },
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'confirmed' })]) }
    );

    const line = await pickupLine();
    expect(
      await within(line).findByText('The carrier accepted the booking. Only the carrier panel can call it off now.')
    ).toBeInTheDocument();
    expect(within(line).queryByRole('button', { name: 'Cancel the pickup' })).not.toBeInTheDocument();
  });

  it('should show the carrier refusal and book again from it', async () => {
    renderPage(
      {},
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([
            pickup({ status: 'refused', errorMessage: 'No courier at 12:00-16:00', providerCode: 'dhl.fault.111' }),
          ]),
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('No courier at 12:00-16:00')).toBeInTheDocument();
    // The code is what the carrier's support asks for.
    expect(within(line).getByText('dhl.fault.111')).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Book again' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('should explain a refusal that names parcels, mark them and book the rest without them', async () => {
    renderPage(
      {},
      {
        listPickups: vi.fn().mockResolvedValue([
          pickup({
            status: 'refused',
            providerCode: 'pickup.sender-address-mismatch',
            errorMessage: 'another address',
            rejectedShipmentIds: ['b'],
          }),
        ]),
      }
    );

    const line = await pickupLine();
    expect(
      await within(line).findByText(/The marked parcels \(1\) carry another sender address/)
    ).toBeInTheDocument();
    // One mark, on the refused parcel only, and it carries the reason and the code.
    const marks = await screen.findAllByRole('button', { name: 'The carrier refused this parcel' });
    expect(marks).toHaveLength(1);

    fireEvent.click(within(line).getByRole('button', { name: 'Book without them (1)' }));
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByRole('checkbox', { name: 'Parcel #a' })).toBeChecked();
    expect(within(panel).getByRole('checkbox', { name: 'Parcel #b' })).not.toBeChecked();
  });

  it('should say a courier already comes for named parcels and never offer a rebook bound to fail', async () => {
    renderPage(
      {},
      {
        listPickups: vi.fn().mockResolvedValue([
          pickup({
            status: 'refused',
            providerCode: 'pickup.already-booked',
            errorMessage: 'jest już zamówiony kurier',
            rejectedShipmentIds: ['a', 'b'],
          }),
        ]),
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText(/already has a courier for some parcels/)).toBeInTheDocument();
    expect(within(line).getByText(/That courier will collect them/)).toBeInTheDocument();
    expect(within(line).queryByRole('button', { name: 'Book again' })).not.toBeInTheDocument();
  });

  it('should warn on a confirmed booking the carrier took without some parcels', async () => {
    renderPage(
      {},
      {
        listPickups: vi.fn().mockResolvedValue([
          pickup({
            status: 'confirmed',
            // A window still ahead, so the note is not displaced by "the time has passed".
            window: { date: '2099-01-01', from: '10:00', to: '14:00' },
            rejectedShipmentIds: ['b'],
            activeShipmentIds: ['a'],
            errorMessage: 'the point order was refused',
          }),
        ]),
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText(/left out some parcels \(1\)/)).toBeInTheDocument();
    expect(await screen.findAllByRole('button', { name: 'The carrier refused this parcel' })).toHaveLength(1);
  });

  it('should show a failed read as such, never as no courier booked', async () => {
    const listPickups = vi.fn().mockRejectedValue(new Error('down'));
    renderPage({}, { listPickups });

    // The board says the status is unknown, never "no courier booked".
    expect(await screen.findByText('Status not loaded')).toBeInTheDocument();
    expect(screen.queryByText('No courier booked')).not.toBeInTheDocument();
    // A failed read is asked again on demand, never in a loop.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(listPickups.mock.calls.length).toBeLessThan(5);
  });

  it('should offer to resend or abandon a booking cut off before the carrier answered', async () => {
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    renderPage(
      { canRetryBooking: true },
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'draft', updatedAt: stale })]) }
    );

    const line = await pickupLine();
    expect(await within(line).findByRole('button', { name: 'Send again' })).toBeInTheDocument();
  });

  it('should send a failed booking again or abandon it', async () => {
    const pickupAction = vi.fn().mockResolvedValue(pickup({ status: 'requested' }));
    renderPage(
      { canRetryBooking: true },
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'failed' })]), pickupAction }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('No answer from the carrier')).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'retry'));
    fireEvent.click(within(line).getByRole('button', { name: 'Drop the booking' }));
    expect(pickupAction).not.toHaveBeenCalledWith('pk-1', 'cancel');
    const confirm = await screen.findByRole('dialog', { name: 'Abandon the booking?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Abandon the booking' }));
    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'cancel'));
  });

  it('should send the operator to the carrier, never resend, when the carrier does not dedupe a booking', async () => {
    renderPage(
      { canRetryBooking: false },
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'failed' })]) }
    );

    const line = await pickupLine();
    expect(
      await within(line).findByText(/may already have this booking\. Check its panel/)
    ).toBeInTheDocument();
    expect(within(line).queryByRole('button', { name: 'Send again' })).not.toBeInTheDocument();
    expect(within(line).getByRole('button', { name: 'Drop the booking' })).toBeInTheDocument();
  });

  it('should say the carrier cannot be booked from OpenLinker instead of hiding the line', async () => {
    renderPage({ canBook: false });

    const line = await pickupLine();
    expect(within(line).getByTestId('courier-pickup-line')).toHaveTextContent(
      "Book the pickup in the carrier's panel."
    );
    expect(within(line).queryByRole('button', { name: 'Book a pickup' })).not.toBeInTheDocument();
  });

  it('should lock the pickup actions for a role that can only view shipments', async () => {
    renderPage(
      { canRetryBooking: true },
      { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'failed' })]) },
      { readOnly: true }
    );

    const line = await pickupLine();
    expect(await within(line).findByRole('button', { name: 'Send again' })).toBeDisabled();
    expect(within(line).getByRole('button', { name: 'Drop the booking' })).toBeDisabled();
  });

  it('should lock booking for a role that can only view shipments', async () => {
    renderPage({}, {}, { readOnly: true });

    expect(
      await within(await pickupLine()).findByRole('button', { name: 'Book a pickup' })
    ).toBeDisabled();
  });

  it('should say a pickup covers only part of the parcels and book the rest', async () => {
    const bookPickup = vi.fn().mockResolvedValue(pickup({ shipmentIds: ['b'] }));
    renderPage(
      { proposesWindows: false },
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([pickup({ status: 'confirmed', shipmentIds: ['a'] })]),
        bookPickup,
      }
    );

    const line = await pickupLine();
    expect(await within(line).findByText('The pickup covers 1 of 2 parcels.')).toBeInTheDocument();
    expect(within(line).getByText('Without a pickup (1)')).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Book a pickup for the rest (1)' }));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: 'Book a pickup' }));

    await waitFor(() =>
      expect(bookPickup).toHaveBeenCalledWith(expect.objectContaining({ shipmentIds: ['b'] }))
    );
  });

  it('should offer to record a courier who did not come once the window is over', async () => {
    const pickupAction = vi.fn().mockResolvedValue(pickup({ status: 'missed' }));
    renderPage(
      {},
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([
            pickup({
              status: 'confirmed',
              window: { date: '2020-01-02', from: '10:00', to: '14:00' },
            }),
          ]),
        pickupAction,
      }
    );

    const line = await pickupLine();
    expect(
      await within(line).findByText('The pickup time has passed and the parcels are still waiting.')
    ).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'The courier did not come' }));
    expect(pickupAction).not.toHaveBeenCalled();
    const confirm = await screen.findByRole('dialog', { name: 'The courier did not come?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, it did not come' }));

    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'missed'));
  });

  it('should let a booking the carrier never answered be marked missed once its time is over', async () => {
    const pickupAction = vi.fn().mockResolvedValue(pickup({ status: 'missed' }));
    renderPage(
      {},
      {
        listPickups: vi
          .fn()
          .mockResolvedValue([
            pickup({ status: 'requested', window: { date: '2020-01-02', from: '10:00', to: '14:00' } }),
          ]),
        pickupAction,
      }
    );

    const line = await pickupLine();
    fireEvent.click(await within(line).findByRole('button', { name: 'The courier did not come' }));
    const confirm = await screen.findByRole('dialog', { name: 'The courier did not come?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Yes, it did not come' }));

    await waitFor(() => expect(pickupAction).toHaveBeenCalledWith('pk-1', 'missed'));
  });

  it('should show a missed courier and book again from it', async () => {
    renderPage({}, { listPickups: vi.fn().mockResolvedValue([pickup({ status: 'missed' })]) });

    const line = await pickupLine();
    expect(
      await within(line).findByRole('heading', { name: 'The courier did not come' })
    ).toBeInTheDocument();
    fireEvent.click(within(line).getByRole('button', { name: 'Book again' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('should say before the handover that the carrier issues no protocol', async () => {
    renderPage({ issuesProtocol: false });

    const card = await screen.findByRole('region', { name: CARD });
    expect(
      await within(card).findByText('This carrier issues no protocol for these parcels.')
    ).toBeInTheDocument();
  });
});
