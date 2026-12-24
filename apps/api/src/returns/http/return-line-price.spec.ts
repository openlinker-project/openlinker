import type { OrderRecord } from '@openlinker/core/orders';

import { grossUnitPrice, returnableOrderLines } from './return-line-price';

describe('returnableOrderLines (#4624)', () => {
  it('should keep a line awaiting a catalogue mapping, so a return on it still has a price', () => {
    const order = {
      orderItems: [{ id: '1', productId: 'ol_product_1', quantity: 1, price: 10 }],
      orderSnapshot: {
        items: [
          { id: '1', productId: 'ol_product_1', quantity: 1, price: 10 },
          { id: '8', sku: 'OL-MUG-LIN-300', quantity: 3, price: 49 },
          { id: '9', sku: 'NO-PRICE', quantity: 1 },
        ],
      },
    } as unknown as OrderRecord;

    const lines = returnableOrderLines(order);

    expect(lines.map((line) => line.id)).toEqual(['1', '8']);
    expect(lines[1]).toMatchObject({ productId: '', sku: 'OL-MUG-LIN-300' });
    expect(grossUnitPrice(lines[1], null)).toBe(49);
  });

  it('should read no lines without an order', () => {
    expect(returnableOrderLines(null)).toEqual([]);
  });
});
