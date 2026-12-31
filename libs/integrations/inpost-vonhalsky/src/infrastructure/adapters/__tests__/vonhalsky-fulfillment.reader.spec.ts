import {
  channelParcelLinkOf,
  isOrderFulfillmentReadback,
  linksParcelsByItself,
} from '@openlinker/core/orders';

import { lockerOrder } from '../../../__tests__/vonhalsky-order.fixture';
import { ORGANIZATION_ID } from '../../../__tests__/vonhalsky-test.helper';
import type { IVonHalskyHttpClient } from '../../http/vonhalsky-http-client.interface';
import { VonHalskyOrderSourceAdapter } from '../vonhalsky-order-source.adapter';

const parcel = (trackingNumber: unknown, status = 'UNKNOWN'): Record<string, unknown> => ({
  trackingNumber,
  status,
  createdAt: '2026-12-29T10:00:00.000Z',
});

function orderWith(parcels: unknown): Record<string, unknown> {
  const order = lockerOrder();
  return { ...order, delivery: { ...(order.delivery as Record<string, unknown>), parcels } };
}

describe('InPost Von Halsky parcel read-back', () => {
  let get: jest.Mock;
  let adapter: VonHalskyOrderSourceAdapter;

  beforeEach(() => {
    get = jest.fn();
    adapter = new VonHalskyOrderSourceAdapter('conn-1', ORGANIZATION_ID, {
      get,
    } as unknown as IVonHalskyHttpClient);
  });

  it('should declare that InPost links parcels by itself', () => {
    expect(isOrderFulfillmentReadback(adapter)).toBe(true);
    expect(linksParcelsByItself(adapter)).toBe(true);
  });

  it('should declare that only an InPost label links and only InPost delivers to the locker', () => {
    expect(channelParcelLinkOf(adapter)).toEqual({
      labelCarriers: ['inpost'],
      carrierOnlyDeliveryMethods: ['APM'],
    });
  });

  it('should report the tracking numbers and ignore the parcel status', async () => {
    get.mockResolvedValue(orderWith([parcel('620000000001'), parcel('620000000002', 'DELIVERED')]));

    await expect(adapter.readFulfillment({ externalOrderId: 'VH/1' })).resolves.toEqual({
      outcome: 'read',
      rawStatus: 'ACCEPTED',
      dispatched: true,
      waybills: [{ waybill: '620000000001' }, { waybill: '620000000002' }],
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(expect.stringContaining('/orders/VH%2F1'));
  });

  it('should report an empty list for an order without a parcel', async () => {
    get.mockResolvedValue(orderWith([]));
    await expect(adapter.readFulfillment({ externalOrderId: 'VH-1' })).resolves.toEqual(
      expect.objectContaining({ outcome: 'read', dispatched: false, waybills: [] }),
    );
  });

  it.each([
    ['no parcel list', orderWith(undefined)],
    ['no delivery', { status: 'ACCEPTED' }],
    ['a parcel without a number', orderWith([parcel('620000000001'), parcel(null)])],
    ['an answer that is not an order', 'gone'],
  ])('should claim nothing about parcels for %s', async (_name, answer) => {
    get.mockResolvedValue(answer);
    await expect(adapter.readFulfillment({ externalOrderId: 'VH-1' })).resolves.toEqual(
      expect.objectContaining({ dispatched: null, waybills: null }),
    );
  });

  it('should answer "unavailable" instead of throwing', async () => {
    get.mockRejectedValue(new Error('HTTP 503'));
    await expect(adapter.readFulfillment({ externalOrderId: 'VH-1' })).resolves.toEqual(
      expect.objectContaining({ outcome: 'unavailable', waybills: null }),
    );
  });
});
