/**
 * InPost Von Halsky Order Policies - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import { readVonHalskyRefund, toVonHalskyRefundObservation } from '../../../infrastructure/mappers/vonhalsky-refund.mapper';
import { pln, refundRow } from '../../../__tests__/vonhalsky-order.fixture';
import { decideVonHalskyOrderCancel } from '../vonhalsky-order-cancel.policy';
import {
  advanceVonHalskyOrderFeed,
  completeVonHalskyOrderFeed,
  formatVonHalskyOrderFeedPosition,
  readVonHalskyOrderFeedCursor,
} from '../vonhalsky-order-feed-cursor.policy';
import {
  readVonHalskyWindowEnd,
  readVonHalskyWindowOffset,
  readVonHalskyWindowStart,
} from '../vonhalsky-order-window.policy';

const T1 = '2026-12-29T09:00:00.000Z';
const T2 = '2026-12-29T09:00:01.000Z';
const T3 = '2026-12-29T09:00:02.000Z';

describe('order feed cursor', () => {
  it('should read a finished walk, a running walk and no cursor', () => {
    expect(readVonHalskyOrderFeedCursor(null)).toEqual({ floor: null, since: null, offset: 0 });
    expect(readVonHalskyOrderFeedCursor(T1)).toEqual({ floor: T1, since: T1, offset: 0 });
    for (const position of [
      { floor: T1, since: T2, offset: 30 },
      { floor: null, since: T2, offset: 0 },
      { floor: null, since: null, offset: 60 },
    ]) {
      expect(readVonHalskyOrderFeedCursor(formatVonHalskyOrderFeedPosition(position))).toEqual(position);
    }
  });

  it.each(['yesterday', '2026-12-29', `${T1}|${T2}`, `${T1}|x|0`, `${T1}|${T2}|-1`, `a|b|c|d`])(
    'should not read %s as a position',
    (cursor) => {
      expect(readVonHalskyOrderFeedCursor(cursor)).toBeNull();
    },
  );

  it('should move the window to the newest order of the page', () => {
    const start = { floor: T1, since: T1, offset: 0 };
    expect(advanceVonHalskyOrderFeed(start, [T1, T2, T3])).toEqual({ floor: T1, since: T3, offset: 0 });
  });

  it('should count the offset while a whole page has one time', () => {
    const start = { floor: T1, since: T2, offset: 30 };
    expect(advanceVonHalskyOrderFeed(start, [T2, T2])).toEqual({ floor: T1, since: T2, offset: 32 });
  });

  it.each([
    ['a missing time', [T1, null, T3]],
    ['only missing times', [null, null, null]],
    ['a page that is not sorted', [T3, T1, T2]],
  ])('should keep the window and count the offset for %s', (_name, times) => {
    const start = { floor: null, since: null, offset: 0 };
    expect(advanceVonHalskyOrderFeed(start, times)).toEqual({ floor: null, since: null, offset: 3 });
  });

  it('should start the next walk 15 minutes back, but never before the start of the last one', () => {
    const asked = new Date('2026-12-29T10:00:00.000Z');
    expect(completeVonHalskyOrderFeed(T1, asked)).toBe('2026-12-29T09:45:00.000Z');
    expect(completeVonHalskyOrderFeed(null, asked)).toBe('2026-12-29T09:45:00.000Z');
    expect(completeVonHalskyOrderFeed('2026-12-29T09:55:00.000Z', asked)).toBe(
      '2026-12-29T09:55:00.000Z',
    );
  });
});

describe('order window', () => {
  const iso = (time: number | null): string | null =>
    time === null ? null : new Date(time).toISOString();

  it.each([
    ['2026-12-29', '2026-12-28T23:00:00.000Z', '2026-12-29T23:00:00.000Z'],
    ['2026-07-01', '2026-06-30T22:00:00.000Z', '2026-07-01T22:00:00.000Z'],
    ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z'],
    ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z'],
  ])('should read %s as a whole day in Warsaw', (day, start, end) => {
    expect(iso(readVonHalskyWindowStart(day))).toBe(start);
    expect(iso(readVonHalskyWindowEnd(day))).toBe(end);
  });

  it('should include the instant that ends the window', () => {
    expect(iso(readVonHalskyWindowStart(T1))).toBe(T1);
    expect(iso(readVonHalskyWindowEnd(T1))).toBe('2026-12-29T09:00:00.001Z');
  });

  it.each(['not-a-date', '2026-02-30', '2026-13-01', '', '12'])('should refuse %p', (value) => {
    expect(readVonHalskyWindowStart(value)).toBeNull();
    expect(readVonHalskyWindowEnd(value)).toBeNull();
  });

  it('should read only its own offset', () => {
    expect(readVonHalskyWindowOffset(null)).toBe(0);
    expect(readVonHalskyWindowOffset('60')).toBe(60);
    expect(readVonHalskyWindowOffset('%%')).toBeNull();
  });
});

describe('order cancel', () => {
  const order = { status: 'ACCEPTED', finalPrice: { amount: 59.98, currency: 'PLN' } };
  const decide = (...rows: Array<Record<string, unknown>>): unknown =>
    decideVonHalskyOrderCancel(order, rows.map((row) => readVonHalskyRefund(refundRow(row))));

  it('should allow the cancel when settled refunds cover the order', () => {
    expect(decide({})).toEqual({ allowed: true });
    expect(decide({ refundAmount: pln(9.99) }, { refundAmount: pln(49.99) })).toEqual({ allowed: true });
  });

  it.each([
    ['no refund', []],
    ['a refund of a part', [{ refundAmount: pln(59.97) }]],
    ['a declined refund', [{ refundPaymentStatus: 'DECLINED' }]],
    ['a new case without a payment', [{ status: 'NEW', refundPaymentStatus: null }]],
    ['a rejected case', [{ status: 'REJECTED', refundPaymentStatus: null }]],
  ])('should ask for a refund first with %s', (_name, rows) => {
    expect(decide(...rows)).toEqual({ allowed: false, reason: 'refund-required' });
  });

  it('should not ask for a second refund when an accepted one has no payment status yet', () => {
    expect(decide({ status: 'ACCEPTED', refundPaymentStatus: null })).toEqual({
      allowed: false,
      reason: 'refund-in-progress',
    });
  });

  it('should say that a refund is running, also next to a settled part', () => {
    const running = { refundPaymentStatus: 'NEW', status: 'ACCEPTED' };
    expect(decide(running)).toEqual({ allowed: false, reason: 'refund-in-progress' });
    expect(decide({ refundAmount: pln(10) }, running)).toEqual({
      allowed: false,
      reason: 'refund-in-progress',
    });
  });

  it('should allow the cancel of an order that InPost already closed', () => {
    expect(decideVonHalskyOrderCancel({ ...order, status: 'REJECTED' }, [])).toEqual({ allowed: true });
  });

  it('should not guess the amount of a settled refund', () => {
    expect(() => decide({ refundAmount: null })).toThrow('has no amount in PLN');
    expect(() => decide({ refundAmount: { amount: 59.98, currency: 'EUR' } })).toThrow('PLN');
  });
});

describe('refund row', () => {
  it('should become an observation only when the money went back', () => {
    const observe = (row: Record<string, unknown>): unknown =>
      toVonHalskyRefundObservation(readVonHalskyRefund(refundRow(row)));
    expect(observe({ refundAmount: pln(12.5) })).toEqual({
      externalRefundId: '423e4567-e89b-42d3-a456-426614174003',
      amount: '12.50',
      currency: 'PLN',
      occurredAt: new Date('2026-12-29T10:00:10.000Z'),
    });
    expect(observe({ updatedAt: null, dateSubmitted: null })).toMatchObject({ occurredAt: null });
    expect(observe({ refundPaymentStatus: 'NEW' })).toBeNull();
    expect(observe({ refundPaymentStatus: 'PARTIALLY_REFUNDED' })).toBeNull();
    expect(observe({ refundAmount: null })).toBeNull();
  });

  it('should refuse a payment status that it does not know', () => {
    expect(() => readVonHalskyRefund(refundRow({ refundPaymentStatus: 'SETTLING' }))).toThrow(
      'unknown payment status',
    );
  });
});
