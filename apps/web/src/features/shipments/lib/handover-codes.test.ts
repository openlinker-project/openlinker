import { describe, expect, it } from 'vitest';

import type { Shipment } from '../api/shipments.types';
import { codesOf, normalizeHandoverCode } from './handover-codes';

function shipment(overrides: Partial<Shipment>): Shipment {
  return {
    trackingNumber: null,
    providerShipmentId: null,
    orderSummary: null,
    ...overrides,
  } as Shipment;
}

describe('normalizeHandoverCode', () => {
  it('should trim, lower-case and drop a leading hash when given a typed order number', () => {
    expect(normalizeHandoverCode('  #ABC-1042 ')).toBe('abc-1042');
  });
});

describe('codesOf', () => {
  it('should return the waybill, provider id and order number normalized when all are present', () => {
    const s = shipment({
      trackingNumber: ' WB123 ',
      providerShipmentId: 'PKG-9',
      orderSummary: { orderNumber: '#1042' } as Shipment['orderSummary'],
    });
    expect(codesOf(s)).toEqual(['wb123', 'pkg-9', '1042']);
  });

  it('should skip missing and empty codes when the shipment has no waybill yet', () => {
    expect(codesOf(shipment({ trackingNumber: '', providerShipmentId: 'PKG-9' }))).toEqual([
      'pkg-9',
    ]);
  });
});
