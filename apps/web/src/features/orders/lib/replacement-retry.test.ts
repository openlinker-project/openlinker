/**
 * replacementsAwaitingRetry tests (#4467): a cancelled label whose replacement
 * was not bought can be replaced again; one that already has a replacement
 * cannot.
 */
import { describe, expect, it } from 'vitest';

import type { Shipment } from '../../shipments';
import { replacementsAwaitingRetry } from './replacement-retry';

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

const OLD = shipment({ id: 'ol_shipment_old', status: 'cancelled' });

describe('replacementsAwaitingRetry', () => {
  it('should offer a cancelled label whose replacement failed before it was bought', () => {
    const failed = shipment({
      id: 'ol_shipment_new',
      status: 'failed',
      providerShipmentId: null,
      labelReason: 'replacement',
      replacesShipmentId: OLD.id,
    });

    expect(replacementsAwaitingRetry([failed, OLD]).map((s) => s.id)).toEqual([OLD.id]);
  });

  it('should not offer a cancelled label that already has a bought replacement', () => {
    const failed = shipment({
      id: 'ol_shipment_failed',
      status: 'failed',
      providerShipmentId: null,
      replacesShipmentId: OLD.id,
    });
    const bought = shipment({ id: 'ol_shipment_bought', replacesShipmentId: OLD.id });

    expect(replacementsAwaitingRetry([bought, failed, OLD])).toEqual([]);
  });

  it('should not offer a cancelled label once an ordinary label bought later took its place', () => {
    const failed = shipment({
      id: 'ol_shipment_failed',
      status: 'failed',
      providerShipmentId: null,
      replacesShipmentId: OLD.id,
    });
    const later = shipment({
      id: 'ol_shipment_later',
      connectionId: 'conn-dpd',
      providerShipmentId: 'dpd-1',
      createdAt: '2026-12-08T10:00:00.000Z',
    });

    expect(replacementsAwaitingRetry([later, failed, OLD])).toEqual([]);
  });

  it('should still offer the retry when the only later label is a second parcel', () => {
    const failed = shipment({
      id: 'ol_shipment_failed',
      status: 'failed',
      providerShipmentId: null,
      replacesShipmentId: OLD.id,
    });
    const parcel = shipment({
      id: 'ol_shipment_parcel',
      labelReason: 'second-parcel',
      createdAt: '2026-12-08T10:00:00.000Z',
    });

    expect(replacementsAwaitingRetry([parcel, failed, OLD]).map((s) => s.id)).toEqual([OLD.id]);
  });

  it('should not offer a label cancelled without a replacement attempt', () => {
    expect(replacementsAwaitingRetry([OLD])).toEqual([]);
  });
});
