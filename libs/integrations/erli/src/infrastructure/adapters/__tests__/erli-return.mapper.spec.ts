/**
 * Erli returns mapper (#4624): the shape read live from the sandbox on
 * 2026-12-21 (order 260917x10001), with the buyer's bank account.
 */
import type { ErliOrder } from '../erli-order.types';
import {
  erliReturnKey,
  erliReturnKeysOf,
  mapErliReturn,
  parseErliReturnKey,
} from '../erli-return.mapper';

function order(overrides: Partial<ErliOrder> = {}): ErliOrder {
  return {
    id: '260917x10001',
    status: 'purchased',
    user: {} as ErliOrder['user'],
    delivery: {} as ErliOrder['delivery'],
    totalPrice: 2490,
    items: [
      {
        id: 843290,
        externalId: 'ol_variant_3ff38d4da50043d190608eba5d609832',
        quantity: 1,
        unitPrice: 2490,
        name: 'Kubek ceramiczny 350ml Morning',
      },
    ],
    returns: [
      {
        bankAccount: { number: '11111111111111111111111111', name: 'Weronika Szoffer' },
        reason: 'resign',
        created: '2026-09-17T06:23:12.390Z',
        items: [{ index: 0, quantity: 1 }],
      },
    ],
    ...overrides,
  };
}

describe('Erli returns mapper (#4624)', () => {
  it('should key each return by its order and position, and read the key back', () => {
    expect(erliReturnKeysOf(order())).toEqual(['erli:260917x10001:0']);
    expect(parseErliReturnKey(erliReturnKey('260917x10001', 2))).toEqual({ orderId: '260917x10001', index: 2 });
    expect(parseErliReturnKey('shopify:77')).toBeNull();
    expect(parseErliReturnKey('erli:abc:-1')).toBeNull();
  });

  it('should map the return with its order line, reason and date, and drop the bank account', () => {
    const mapped = mapErliReturn(order(), 0);

    expect(mapped).toMatchObject({
      externalReturnId: 'erli:260917x10001:0',
      externalOrderId: '260917x10001',
      rawStatus: '',
      createdAt: '2026-09-17T06:23:12.390Z',
      isTerminalAtSource: false,
      lines: [
        {
          externalLineId: '843290',
          offerId: 'ol_variant_3ff38d4da50043d190608eba5d609832',
          name: 'Kubek ceramiczny 350ml Morning',
          unitPrice: 24.9,
          quantity: 1,
          reasonRaw: 'resign',
        },
      ],
    });
    expect(JSON.stringify(mapped)).not.toContain('11111111111111111111111111');
    expect(JSON.stringify(mapped)).not.toContain('Szoffer');
  });

  it('should read the misspelt quantity Erli has sent, and report no return past the end', () => {
    const misspelt = order({ returns: [{ reason: 'resign', items: [{ index: 0, quentity: 2 }] }] });

    expect(mapErliReturn(misspelt, 0)?.lines[0]?.quantity).toBe(2);
    expect(mapErliReturn(order(), 1)).toBeNull();
  });
});
