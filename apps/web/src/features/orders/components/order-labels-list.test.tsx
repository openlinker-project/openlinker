/**
 * Order Labels List tests (#4467): the add prompt while an order has one
 * label, and the list once it has more.
 */
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../../../test/test-utils';
import type { Shipment } from '../../shipments';
import { OrderLabelsList, boughtLabels } from './order-labels-list';

function shipment(overrides: Partial<Shipment>): Shipment {
  return {
    id: 'ol_shipment_1',
    orderId: 'ol_order_1',
    customerId: null,
    connectionId: 'conn-inpost',
    shippingMethod: 'paczkomat',
    status: 'dispatched',
    providerShipmentId: 'shipx-1',
    paczkomatId: 'KRA80M',
    trackingNumber: '602222856631154013262217',
    carrier: 'inpost',
    labelPdfRef: 'shipx:label:1',
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    createdAt: '2026-12-08T09:22:17.000Z',
    updatedAt: '2026-12-08T09:22:17.000Z',
    orderSummary: null,
    ...overrides,
  } as Shipment;
}

const FIRST = shipment({});

describe('OrderLabelsList', () => {
  afterEach(cleanup);

  it('should offer one more label under an order that has one', async () => {
    const onAdd = vi.fn();
    renderWithProviders(<OrderLabelsList shipments={[FIRST]} canAdd onAdd={onAdd} />);

    await userEvent.click(screen.getByRole('button', { name: /add another label/i }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('should render nothing for an operator who may not add a label to a one-label order', () => {
    renderWithProviders(<OrderLabelsList shipments={[FIRST]} canAdd={false} onAdd={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /add another label/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('should list both labels and say which one replaced which', () => {
    const replacement = shipment({
      id: 'ol_shipment_2',
      status: 'generated',
      providerShipmentId: 'shipx-2',
      trackingNumber: '602222856631154013310276',
      labelReason: 'replacement',
      replacesShipmentId: FIRST.id,
      createdAt: '2026-12-09T11:04:00.000Z',
    });
    const cancelled = shipment({ status: 'cancelled' });

    renderWithProviders(
      <OrderLabelsList shipments={[cancelled, replacement]} canAdd onAdd={vi.fn()} />,
    );

    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('602222856631154013310276');
    expect(rows[0]).toHaveTextContent(/replacement for …2217/i);
    expect(rows[1]).toHaveTextContent(/replaced by …0276/i);
  });

  it('should say when the replaced label was not cancelled at the carrier', () => {
    const replacement = shipment({
      id: 'ol_shipment_2',
      status: 'generated',
      providerShipmentId: 'shipx-2',
      trackingNumber: '602222856631154013310276',
      labelReason: 'replacement',
      replacesShipmentId: FIRST.id,
      createdAt: '2026-12-09T11:04:00.000Z',
    });
    const superseded = shipment({ supersededAt: '2026-12-09T11:04:01.000Z' });

    renderWithProviders(
      <OrderLabelsList shipments={[superseded, replacement]} canAdd onAdd={vi.fn()} />,
    );

    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(/not cancelled at the carrier/i);
  });

  it('should name a return label as one (#4661)', () => {
    const back = shipment({ id: 'ol_shipment_back', direction: 'return', createdAt: '2026-12-10T11:04:00.000Z' });

    renderWithProviders(<OrderLabelsList shipments={[FIRST, back]} canAdd onAdd={vi.fn()} />);

    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Return label');
  });

  it('should leave out labels that were never bought', () => {
    const failed = shipment({ id: 'ol_shipment_f', status: 'failed', providerShipmentId: null });
    const draft = shipment({ id: 'ol_shipment_d', status: 'draft', providerShipmentId: null });

    expect(boughtLabels([FIRST, failed, draft]).map((s) => s.id)).toEqual([FIRST.id]);
  });
});
