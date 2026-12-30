import { accessDeniedStatusOf, toShippingNoticeDtos } from './shipping-notice.mapper';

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

  it('should give every role the access-refusal status but never the text (#4464)', () => {
    const refused = {
      chan: { state: 'rejected' as const, at: '2026-12-08T09:22:18.977Z', detail: 'Shoper API returned HTTP 403' },
    };
    const viewer = toShippingNoticeDtos(refused, 'chan', false)[0];
    expect(viewer.accessDeniedStatus).toBe(403);
    expect(viewer).not.toHaveProperty('errorDetail');
  });

  it('should not report an access refusal for another rejection or a non-rejected state', () => {
    expect(toShippingNoticeDtos(notice, 'chan', true)[1]).not.toHaveProperty('accessDeniedStatus');
    const okWith403Text = { chan: { state: 'ok' as const, at: 'x', detail: 'HTTP 403' } };
    expect(toShippingNoticeDtos(okWith403Text, 'chan', true)[0]).not.toHaveProperty('accessDeniedStatus');
  });

  it('should return a parcel link answer to every role without its internal count (#4692)', () => {
    const notLinked = {
      chan: { state: 'not-linked' as const, at: 'x', linkCheck: { waybills: ['6200'], checks: 5 } },
    };
    expect(toShippingNoticeDtos(notLinked, 'chan', false)).toEqual([
      { connectionId: 'chan', role: 'source', state: 'not-linked', at: 'x' },
    ]);
  });

  it('should read 401 and 403 and nothing else', () => {
    expect(accessDeniedStatusOf('Shoper API returned HTTP 401: unauthorized')).toBe(401);
    expect(accessDeniedStatusOf('returned HTTP 404')).toBeUndefined();
    expect(accessDeniedStatusOf('HTTP 4030')).toBeUndefined();
    expect(accessDeniedStatusOf(undefined)).toBeUndefined();
  });

  it('should return an empty array when nothing was relayed', () => {
    expect(toShippingNoticeDtos({}, 'chan', true)).toEqual([]);
  });
});
