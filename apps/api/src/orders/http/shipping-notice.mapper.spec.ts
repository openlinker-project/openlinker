import { toShippingNoticeDtos } from './shipping-notice.mapper';

const notice = {
  shop: { state: 'rejected' as const, at: '2026-11-30T10:00:00.000Z', detail: 'Woo 400' },
  chan: { state: 'ok' as const, at: '2026-11-30T10:00:01.000Z' },
};

describe('toShippingNoticeDtos', () => {
  it('should put the source first and mark shop copies as mirrors', () => {
    const out = toShippingNoticeDtos(notice, 'chan', true);
    expect(out.map((e) => [e.connectionId, e.role])).toEqual([
      ['chan', 'source'],
      ['shop', 'mirror'],
    ]);
  });

  it('should return errorDetail to an admin only', () => {
    expect(toShippingNoticeDtos(notice, 'chan', true)[1].errorDetail).toBe('Woo 400');
    expect(toShippingNoticeDtos(notice, 'chan', false)[1]).not.toHaveProperty('errorDetail');
  });

  it('should return an empty array when nothing was relayed', () => {
    expect(toShippingNoticeDtos({}, 'chan', true)).toEqual([]);
  });
});
