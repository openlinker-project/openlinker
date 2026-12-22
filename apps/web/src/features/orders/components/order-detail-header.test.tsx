import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
} from '../../../test/test-utils';
import { parseOrderSnapshot } from '../api/order-snapshot.schema';
import type { OrderRecord } from '../api/orders.types';
import { OrderDetailHeader } from './order-detail-header';

function order(snapshot: Record<string, unknown>): OrderRecord {
  return {
    internalOrderId: 'ol_order_fce2df4d853f4499b955a6bb1a212bd1',
    customerId: null,
    sourceConnectionId: 'conn_allegro_1',
    sourceEventId: null,
    orderSnapshot: snapshot,
    syncStatus: [],
    syncAttempts: [],
    recordStatus: 'ready',
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  } as OrderRecord;
}

function renderHeader(record: OrderRecord): void {
  renderWithProviders(
    <OrderDetailHeader order={record} snapshot={parseOrderSnapshot(record.orderSnapshot)} channelName="Allegro" />,
    { apiClient: createMockApiClient() }
  );
}

describe('OrderDetailHeader order number (#4340)', () => {
  it('should lead with the source number and keep the OpenLinker id out of the header', () => {
    renderHeader(order({ orderNumber: 'b5acb490-eda4-11f1-9034-e125ebe17712', items: [] }));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('b5acb490…e17712');
    expect(screen.queryByText(/ol_order_fce2/)).toBeNull();
  });

  it('should show both ids, each copyable, once the number is clicked', async () => {
    const user = userEvent.setup();
    renderHeader(order({ orderNumber: 'b5acb490-eda4-11f1-9034-e125ebe17712', items: [] }));

    await user.click(screen.getByRole('button', { name: 'b5acb490…e17712' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('b5acb490-eda4-11f1-9034-e125ebe17712')).toBeInTheDocument();
    expect(within(dialog).getByText('ol_order_fce2df4d853f4499b955a6bb1a212bd1')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: /^Copy / })).toHaveLength(2);
  });

  it('should fall back to the OpenLinker id, offered once, when the source gave no number', async () => {
    const user = userEvent.setup();
    renderHeader(order({ items: [] }));

    await user.click(screen.getByRole('button', { name: 'ol_order_fce2…d1' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByRole('button', { name: /^Copy / })).toHaveLength(1);
  });
});

describe('OrderDetailHeader unrecognised payment (#3775)', () => {
  function renderUnknownPayment(mapSupport: 'supported' | 'unsupported'): {
    getObservedPaymentMethods: ReturnType<typeof vi.fn>;
  } {
    const record = order({ items: [], paymentMethod: 'unknown', sourcePaymentMethod: 'blik' });
    const getObservedPaymentMethods = vi
      .fn()
      .mockResolvedValue({ mapSupport, windowDays: 90, items: [] });
    renderWithProviders(
      <OrderDetailHeader order={record} snapshot={parseOrderSnapshot(record.orderSnapshot)} channelName="Allegro" />,
      {
        apiClient: createMockApiClient({ connections: { getObservedPaymentMethods } }),
        sessionAdapter: createAuthenticatedSessionAdapter(),
      }
    );
    return { getObservedPaymentMethods };
  }

  it('should offer to set the payment kind where the source reads the map', async () => {
    const user = userEvent.setup();
    const { getObservedPaymentMethods } = renderUnknownPayment('supported');

    const trigger = await screen.findByRole('button', { name: /^Not recognised/ });
    await waitFor(() => {
      expect(trigger).toBeEnabled();
    });
    expect(getObservedPaymentMethods).toHaveBeenCalledWith('conn_allegro_1');
    expect(within(trigger).getByText('Set the payment kind')).toBeInTheDocument();

    await user.click(trigger);

    expect(await screen.findByText('What does "blik" from Allegro mean?')).toBeInTheDocument();
  });

  it('should say the payment is not recognised but offer no answer where the source ignores the map', async () => {
    const { getObservedPaymentMethods } = renderUnknownPayment('unsupported');

    await waitFor(() => {
      expect(getObservedPaymentMethods).toHaveBeenCalled();
    });
    const trigger = screen.getByRole('button', { name: /^Not recognised/ });
    expect(trigger).toBeDisabled();
    expect(within(trigger).queryByText('Set the payment kind')).toBeNull();
  });

  it('should not ask the connection anything for a recognised payment', () => {
    const record = order({ items: [], paymentMethod: 'online', sourcePaymentMethod: 'payu' });
    const getObservedPaymentMethods = vi.fn();
    renderWithProviders(
      <OrderDetailHeader order={record} snapshot={parseOrderSnapshot(record.orderSnapshot)} channelName="Allegro" />,
      { apiClient: createMockApiClient({ connections: { getObservedPaymentMethods } }) }
    );

    expect(screen.queryByRole('button', { name: /^Not recognised/ })).toBeNull();
    expect(getObservedPaymentMethods).not.toHaveBeenCalled();
  });
});

describe('OrderDetailHeader stock source (#4531)', () => {
  function handled(config: Record<string, unknown>): ReturnType<typeof vi.fn> {
    const record = {
      ...order({ items: [] }),
      handledInOpenLinker: { stage: 'packed', workCount: 1 },
    } as OrderRecord;
    const list = vi.fn().mockResolvedValue([{ id: 'conn_allegro_1', name: 'Allegro', config }]);
    renderWithProviders(
      <OrderDetailHeader order={record} snapshot={parseOrderSnapshot(record.orderSnapshot)} channelName="Allegro" />,
      { apiClient: createMockApiClient({ connections: { list } }) }
    );
    return list;
  }

  it('should say the stock comes from the offer when the source has no catalogue', async () => {
    handled({ catalogueMode: 'none' });

    expect(await screen.findByText('Stock from offer')).toBeInTheDocument();
    expect(screen.queryByText('In OpenLinker')).toBeNull();
    // Written out, not only in a title, so a screen reader reaches it.
    expect(screen.getByText(/This connection has no catalogue\./)).toHaveClass('sr-only');
  });

  it('should keep the OpenLinker label when the source is linked to a catalogue', async () => {
    const list = handled({});

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(await screen.findByText('In OpenLinker')).toBeInTheDocument();
  });
});
