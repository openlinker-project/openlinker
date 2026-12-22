import { ReturnNotFoundError } from '@openlinker/core/returns';
import { ReturnReceiveController } from './return-receive.controller';

const OPERATOR = { id: 'u1', username: 'op', role: 'operator' as const };

function line(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'line-1',
    lineIndex: 0,
    name: 'Kubek',
    sku: 'MUG',
    note: 'Za małe',
    sourceReasonLabel: 'Rozmiar',
    resolvedOrderLineId: 'item-1',
    resolvedVariantId: null,
    quantityAdvised: 2,
    quantityReceived: 0,
    quantityRestocked: 0,
    quantityScrapped: 0,
    quantitySetAside: 0,
    condition: null,
    setAsideReason: null,
    custodyState: 'in_transit',
    ...over,
  };
}

describe('ReturnReceiveController', () => {
  const build = (record: unknown, order: unknown = null): ReturnReceiveController =>
    new ReturnReceiveController(
      {
        getReturn: jest.fn(() => Promise.resolve(record)),
        listReturns: jest.fn(() => Promise.resolve(record === null ? [] : [record])),
      } as never,
      { getOrderRecord: jest.fn(() => Promise.resolve(order)) } as never,
      {
        getVariantsByIds: jest.fn(() =>
          Promise.resolve([{ id: 'var-1', productId: 'prod-1', ean: '5907001230045', sku: 'MUG' }])
        ),
        getProductsByIds: jest.fn(() =>
          Promise.resolve([{ id: 'prod-1', name: 'Kubek', images: ['a'] }])
        ),
      } as never,
      {
        get: jest.fn(() => Promise.resolve({ name: 'Erli sklep', platformType: 'erli' })),
      } as never,
      {
        getRestockTarget: jest.fn(() =>
          Promise.resolve({
            status: 'resolved',
            connectionId: 'm',
            connectionName: 'Sklep',
            sourceRestocksOnReturn: true,
          })
        ),
      } as never
    );

  it('should give the bench the buyer, the channel and each line with its barcode and ordered count', async () => {
    const record = {
      id: 'ol_return_1',
      externalReturnId: 'erli:1:0',
      internalOrderId: 'ol_order_1',
      sourceConnectionId: 'c1',
      openedAt: new Date('2026-12-21T10:00:00Z'),
      rawPayload: { lines: [{ lineIndex: 0, serialNumbers: ['SN1', 7] }] },
      lines: [line()],
    };
    const order = {
      orderSnapshot: { billingAddress: { firstName: 'Kamil', lastName: 'Wrona' } },
      orderItems: [{ id: 'item-1', productId: 'prod-1', variantId: 'var-1', quantity: 10 }],
      bundleLines: [],
    };

    const view = await build(record, order).getReceiveView('ol_return_1');

    expect(view).toMatchObject({
      displayNumber: 'erli:1:0',
      channelName: 'Erli sklep',
      buyerName: 'Kamil Wrona',
      buyerComment: 'Za małe',
      reasonLabel: 'Rozmiar',
    });
    expect(view.lines[0]).toMatchObject({
      ean: '5907001230045',
      imageUrl: '/products/prod-1/images/0',
      quantityOrdered: 10,
      serialNumbers: ['SN1'],
      restockTo: 'Sklep',
      sourceRestocksOnReturn: true,
    });
  });

  it('should open an orphan parcel with no buyer and no ordered count', async () => {
    const record = {
      id: 'ol_return_2',
      externalReturnId: null,
      internalOrderId: null,
      sourceConnectionId: 'c1',
      openedAt: null,
      rawPayload: null,
      lines: [line({ resolvedOrderLineId: null, note: null })],
    };

    const view = await build(record).getReceiveView('ol_return_2');

    expect(view).toMatchObject({
      displayNumber: 'ol_return_2',
      buyerName: null,
      buyerComment: null,
    });
    expect(view.lines[0]).toMatchObject({ ean: null, imageUrl: null, quantityOrdered: null });
  });

  it("should show the channel's number, item name and price when the order still awaits a product mapping", async () => {
    const record = {
      id: 'ol_return_3',
      externalReturnId: 'issue:c-1',
      sourceReference: '1233/2026',
      internalOrderId: 'ol_order_3',
      sourceConnectionId: 'c1',
      openedAt: null,
      rawPayload: null,
      lines: [line({ name: null, sku: null, offerId: '7782641308', resolvedOrderLineId: null })],
    };
    const order = {
      orderSnapshot: { items: [{ id: 'x', sku: '7782641308', name: 'Klawiatura', price: 129 }] },
      orderItems: [],
      bundleLines: [],
      taxTreatment: null,
    };

    const view = await build(record, order).getReceiveView('ol_return_3', OPERATOR);

    expect(view.displayNumber).toBe('1233/2026');
    expect(view.lines[0]).toMatchObject({ name: 'Klawiatura', unitPriceGross: 129 });
  });

  it('should show the net price as gross only when a net-priced order reported a tax of 0', async () => {
    const record = {
      id: 'ol_return_4',
      externalReturnId: 'R-4',
      internalOrderId: 'ol_order_4',
      sourceConnectionId: 'c1',
      openedAt: null,
      rawPayload: null,
      lines: [line({ resolvedOrderLineId: 'i1' })],
    };
    const item = { id: 'i1', productId: 'p1', quantity: 1, price: 82.99 };
    const order = (tax: unknown): unknown => ({
      orderSnapshot: { items: [item], totals: { tax } },
      orderItems: [item],
      bundleLines: [],
      taxTreatment: 'exclusive',
    });

    const zero = await build(record, order(0)).getReceiveView('ol_return_4', OPERATOR);
    const absent = await build(record, order(undefined)).getReceiveView('ol_return_4', OPERATOR);
    const packer = await build(record, order(0)).getReceiveView('ol_return_4', {
      ...OPERATOR,
      role: 'packer',
    });

    expect(zero.lines[0]?.unitPriceGross).toBe(82.99);
    expect(absent.lines[0]?.unitPriceGross).toBeNull();
    expect(packer.lines[0]?.unitPriceGross).toBeNull();
  });

  it('should number a return recorded in OpenLinker by its order and place', async () => {
    const record = {
      id: 'ol_return_2nd',
      externalReturnId: null,
      internalOrderId: 'ol_order_1',
      externalOrderId: '1042',
      sourceConnectionId: 'c1',
      openedAt: null,
      createdAt: new Date('2026-12-22T10:00:00Z'),
      rawPayload: null,
      lines: [line()],
    };
    const first = { ...record, id: 'ol_return_1st', createdAt: new Date('2026-12-21T10:00:00Z') };
    const controller = build(record, { orderSnapshot: {}, orderItems: [], bundleLines: [] });
    (controller as unknown as { returns: { listReturns: jest.Mock } }).returns.listReturns.mockResolvedValue([record, first]);

    const view = await controller.getReceiveView('ol_return_2nd');

    expect(view.displayNumber).toBe('1042-Z2');
  });

  it('should answer 404 for a return that does not exist', async () => {
    await expect(build(null).getReceiveView('nope')).rejects.toBeInstanceOf(ReturnNotFoundError);
  });

  it('should list the parcels still expected, with the waybill the channel reported', async () => {
    const record = {
      id: 'ol_return_3',
      externalReturnId: 'R-3',
      internalOrderId: null,
      sourceConnectionId: 'c1',
      openedAt: null,
      rawPayload: { raw: { parcels: [{ waybill: ' AD000123 ' }] } },
      lines: [line({ resolvedOrderLineId: null })],
    };

    const queue = await build(record).getReceiveQueue();

    expect(queue).toEqual([
      expect.objectContaining({ returnId: 'ol_return_3', waybill: 'AD000123' }),
    ]);
  });

  it('should list a bundle line with its components so each is checked on its own', async () => {
    const record = {
      id: 'ol_return_4',
      externalReturnId: 'R-4',
      internalOrderId: 'ol_order_4',
      sourceConnectionId: 'c1',
      openedAt: null,
      rawPayload: null,
      lines: [line({ name: 'Zestaw mydeł, 3 sztuki' })],
    };
    const order = {
      orderSnapshot: {},
      orderItems: [{ id: 'item-1', productId: 'prod-1', variantId: 'var-1', quantity: 1 }],
      bundleLines: [
        {
          lineId: 'item-1',
          components: [
            { lineId: 'c', variantId: 'var-1', productId: 'prod-1', quantity: 1, perUnit: 1 },
          ],
        },
      ],
    };

    const view = await build(record, order).getReceiveView('ol_return_4');

    expect(view.lines[0]?.components).toEqual([
      {
        variantId: 'var-1',
        name: 'Kubek',
        sku: 'MUG',
        ean: '5907001230045',
        imageUrl: '/products/prod-1/images/0',
        perUnit: 1,
      },
    ]);
  });
});
