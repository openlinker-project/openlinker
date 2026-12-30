/**
 * pickActiveShipment tests (#4467): a superseded label and a second parcel are
 * not the order's active label while the label the channel knows is live.
 */
import { describe, expect, it } from 'vitest';

import type { Shipment } from '../api/shipments.types';
import { pickActiveShipment } from './pick-active-shipment';

function shipment(overrides: Partial<Shipment>): Shipment {
  return {
    id: 'ol_shipment_1',
    orderId: 'ol_order_1',
    connectionId: 'conn-inpost',
    shippingMethod: 'kurier',
    status: 'generated',
    providerShipmentId: 'shipx-1',
    paczkomatId: null,
    trackingNumber: null,
    carrier: 'inpost',
    labelPdfRef: 'shipx:label:1',
    dispatchedAt: null,
    deliveredAt: null,
    cancelledAt: null,
    failedAt: null,
    errorMessage: null,
    createdAt: '2026-12-08T09:22:17.000Z',
    updatedAt: '2026-12-08T09:22:17.000Z',
    ...overrides,
  } as Shipment;
}

const FIRST = shipment({ id: 'ol_shipment_first' });

describe('pickActiveShipment', () => {
  it('should keep the first label active when a newer second parcel exists', () => {
    const second = shipment({ id: 'ol_shipment_second', labelReason: 'second-parcel' });

    expect(pickActiveShipment([second, FIRST])?.id).toBe('ol_shipment_first');
  });

  it('should pick a second parcel when it is the only live label', () => {
    const second = shipment({ id: 'ol_shipment_second', labelReason: 'second-parcel' });
    const cancelled = shipment({ id: 'ol_shipment_first', status: 'cancelled' });

    expect(pickActiveShipment([second, cancelled])?.id).toBe('ol_shipment_second');
  });

  it('should never pick a return label (#4661)', () => {
    const back = shipment({ id: 'ol_shipment_back', direction: 'return' });
    const delivered = shipment({ id: 'ol_shipment_delivered', status: 'delivered' });

    expect(pickActiveShipment([back, delivered])?.id).toBe('ol_shipment_delivered');
    expect(pickActiveShipment([back])).toBeNull();
  });

  it('should skip a superseded label in favour of its replacement', () => {
    const superseded = shipment({
      id: 'ol_shipment_old',
      supersededAt: '2026-12-08T10:00:00.000Z',
    });
    const replacement = shipment({
      id: 'ol_shipment_new',
      labelReason: 'replacement',
      replacesShipmentId: 'ol_shipment_old',
    });

    expect(pickActiveShipment([superseded, replacement])?.id).toBe('ol_shipment_new');
  });

  it('should fall back to the newest row when every label is terminal', () => {
    const delivered = shipment({ id: 'ol_shipment_delivered', status: 'delivered' });
    const cancelled = shipment({ id: 'ol_shipment_cancelled', status: 'cancelled' });

    expect(pickActiveShipment([delivered, cancelled])?.id).toBe('ol_shipment_delivered');
  });
});
