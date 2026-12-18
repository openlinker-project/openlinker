import { describe, expect, it } from 'vitest';
import type { Shipment } from '../../shipments';
import { resolveLabelCardState } from '../../shipments';
import type { OrderRecord } from '../api/orders.types';
import { toOrderLabelCardInput } from './to-label-card-input';

const shipment = (over: Partial<Shipment> = {}): Shipment =>
  ({
    id: 's1',
    orderId: 'o1',
    connectionId: 'c1',
    shippingMethod: 'carrier',
    status: 'generated',
    trackingNumber: '6201',
    paczkomatId: null,
    ...over,
  }) as unknown as Shipment;

type Routing = Parameters<typeof toOrderLabelCardInput>[0]['order'];
const live: Routing = {
  deliveryResolution: {
    source: 'rule',
    processorKind: 'ol_managed_carrier',
    processorConnectionId: 'c1',
    processorAvailable: true,
  },
};

const stage = (shipments: Shipment[] | null, order: Routing): string =>
  resolveLabelCardState(toOrderLabelCardInput({ shipments, order, carrierName: 'InPost', role: 'operator' })).stage;

describe('toOrderLabelCardInput', () => {
  it.each([
    ['draft', 'buying'],
    ['generated', 'generated'],
    ['dispatched', 'dispatched'],
    ['in-transit', 'inTransit'],
    ['delivered', 'delivered'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ])('should map the shipment status %s to the %s stage', (status, expected) => {
    expect(stage([shipment({ status: status as Shipment['status'] })], live)).toBe(expected);
  });

  it('should map an unrecognised shipment status to unknown', () => {
    expect(stage([shipment({ status: 'teleported' as Shipment['status'] })], live)).toBe('unknown');
  });

  it('should prefer the live shipment over an older cancelled one', () => {
    const rows = [shipment({ status: 'generated' }), shipment({ id: 's0', status: 'cancelled' })];
    expect(stage(rows, live)).toBe('generated');
  });

  it('should read a stored in-doubt void as doubt although the row says generated', () => {
    expect(stage([shipment({ voidInDoubtAt: '2026-11-27T14:50:00Z' })], live)).toBe('doubt');
  });

  it('should read a destination-fulfilled shipment as sent outside the system', () => {
    expect(stage([shipment({ shippingMethod: 'omp', status: 'dispatched' })], live)).toBe('outside');
  });

  it('should read no shipment on a dispatched order as sent outside the system', () => {
    expect(stage([], { ...live, fulfillmentState: 'dispatched' })).toBe('outside');
  });

  it.each([
    [{ deliveryResolution: { source: 'rule', processorKind: 'omp_fulfilled', processorConnectionId: null } }, 'shop'],
    [{ deliveryResolution: { source: 'default', processorKind: 'omp_fulfilled', processorConnectionId: null } }, 'unmapped'],
    [{ deliveryResolution: { source: 'default', processorKind: 'omp_fulfilled', processorConnectionId: null }, deliveryRider: { rider: 'disabled' } }, 'off'],
    [{ deliveryResolution: { source: 'rule', processorKind: 'ol_managed_carrier', processorConnectionId: 'c1', processorAvailable: false } }, 'off'],
    [{ deliveryResolution: { source: 'default', processorKind: 'omp_fulfilled', processorConnectionId: null }, deliveryRider: { rider: 'not-connected' } }, 'unmapped'],
    [live, 'none'],
  ] as [Routing, string][])('should resolve an order with no shipment on routing %# to %s', (order, expected) => {
    expect(stage([], order)).toBe(expected);
  });

  it('should carry the pickup point of a real shipment', () => {
    const input = toOrderLabelCardInput({
      shipments: [shipment({ paczkomatId: 'KRA01M' })],
      order: live as Pick<OrderRecord, 'deliveryResolution'>,
      carrierName: null,
      role: 'viewer',
    });
    expect(input.pickupPoint).toBe('KRA01M');
    expect(input.surface).toBe('order');
  });
});
