import {
  SHIPPING_NOTICE_DETAIL_MAX_LENGTH,
  readShippingNotice,
  truncateShippingNoticeDetail,
} from './shipping-notice.types';

describe('readShippingNotice', () => {
  it('should return an empty record for a null or non-object column', () => {
    expect(readShippingNotice(null)).toEqual({});
    expect(readShippingNotice('x')).toEqual({});
    expect(readShippingNotice([])).toEqual({});
  });

  it('should drop an entry with an unknown state', () => {
    expect(
      readShippingNotice({
        a: { state: 'ok', at: '2026-11-30T10:00:00.000Z' },
        b: { state: 'exploded', at: '2026-11-30T10:00:00.000Z' },
        c: 'nope',
      })
    ).toEqual({ a: { state: 'ok', at: '2026-11-30T10:00:00.000Z' } });
  });

  it('should keep the detail and default a missing instant', () => {
    expect(readShippingNotice({ a: { state: 'rejected', detail: '422' } })).toEqual({
      a: { state: 'rejected', at: new Date(0).toISOString(), detail: '422' },
    });
  });
});

describe('truncateShippingNoticeDetail', () => {
  it('should cut a detail longer than the cap', () => {
    expect(truncateShippingNoticeDetail('x'.repeat(500))).toHaveLength(SHIPPING_NOTICE_DETAIL_MAX_LENGTH);
  });
});
