/**
 * ShipmentResponseDto unit tests (#1995 — orderSummary projection).
 */
import { Shipment } from '@openlinker/core/shipping';
import { ShipmentResponseDto } from './shipment-response.dto';
import type { OrderSummary } from '@openlinker/core/orders';

function makeShipment(): Shipment {
  return new Shipment(
    'ol_shipment_1',
    'ol_order_1',
    'b3f1c2d4-0000-4000-8000-000000000001',
    'paczkomat',
    'generated',
    'shipx-1',
    'POZ08A',
    '6800000001',
    'shipx:label:1',
    null,
    null,
    null,
    null,
    null,
    new Date('2026-05-20T10:00:00.000Z'),
    new Date('2026-05-20T10:00:00.000Z'),
    null,
    null,
    null,
    null,
    null,
    'outbound',
    null,
    // #2402 fulfillmentWorkId — no work linkage in this fixture.
    null,
    // #2073 waybill-relay failure history — none in this fixture.
    null,
    // #3506 delivered-relay bookkeeping — nothing owed by default.
    { relayedAt: null, failureCount: 0, lastFailureAt: null },
  );
}

describe('ShipmentResponseDto.fromDomain', () => {
  it('sets orderSummary to null when no summary is supplied', () => {
    const dto = ShipmentResponseDto.fromDomain(makeShipment(), null, true, null, 3, null, null);
    expect(dto.orderSummary).toBeNull();
  });

  it('maps a supplied OrderSummary onto the DTO', () => {
    const summary: OrderSummary = {
      orderNumber: 'ORD-001',
      firstItemName: 'Terra Wool Coat',
      firstItemImageUrl: 'https://example.com/coat.png',
      itemCount: 2,
    };

    const dto = ShipmentResponseDto.fromDomain(makeShipment(), null, true, summary, 3, null, null);

    expect(dto.orderSummary).toEqual(summary);
  });

  it('should say the parcel must wait when its order is held', () => {
    const context = { stop: 'held', deliverBy: new Date('2026-06-01T12:00:00.000Z') } as const;

    const dto = ShipmentResponseDto.fromDomain(makeShipment(), null, true, null, 3, null, context);

    expect(dto.displayStatus).toEqual({ kind: 'hold', reason: 'held-with-label' });
    expect(dto.doNotSend).toBe('held');
    expect(dto.deliverBy).toBe('2026-06-01T12:00:00.000Z');
  });
});
