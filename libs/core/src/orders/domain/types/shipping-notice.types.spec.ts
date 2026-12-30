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

describe('readShippingNotice warning (#4448)', () => {
  it('should keep a known warning and drop an unknown one', () => {
    expect(
      readShippingNotice({
        a: { state: 'ok', at: 't', warning: 'carrier-not-mapped' },
        b: { state: 'ok', at: 't', warning: 'made-up' },
      })
    ).toEqual({ a: { state: 'ok', at: 't', warning: 'carrier-not-mapped' }, b: { state: 'ok', at: 't' } });
  });
});

describe('readShippingNotice withoutTracking (#4465)', () => {
  it('should keep only a literal true flag', () => {
    expect(
      readShippingNotice({
        a: { state: 'ok', at: 't', withoutTracking: true },
        b: { state: 'ok', at: 't', withoutTracking: 'yes' },
      })
    ).toEqual({ a: { state: 'ok', at: 't', withoutTracking: true }, b: { state: 'ok', at: 't' } });
  });
});

describe('readShippingNotice parcel link check (#4692)', () => {
  const linkCheck = { waybills: ['6200'], checks: 3 };

  it('should keep the answer and the count of reads', () => {
    expect(readShippingNotice({ a: { state: 'not-linked', at: 't', linkCheck } })).toEqual({
      a: { state: 'not-linked', at: 't', linkCheck },
    });
  });

  it.each([null, 'x', {}, { waybills: '6200', checks: 3 }, { waybills: [1], checks: 3 }, { waybills: [], checks: '3' }])(
    'should keep the state and drop a malformed check (%j)',
    (malformed) => {
      expect(readShippingNotice({ a: { state: 'linked', at: 't', linkCheck: malformed } })).toEqual({
        a: { state: 'linked', at: 't' },
      });
    }
  );
});

describe('truncateShippingNoticeDetail', () => {
  it('should cut a detail longer than the cap', () => {
    expect(truncateShippingNoticeDetail('x'.repeat(500))).toHaveLength(SHIPPING_NOTICE_DETAIL_MAX_LENGTH);
  });
});
