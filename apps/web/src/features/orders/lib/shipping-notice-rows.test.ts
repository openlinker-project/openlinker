import { describe, expect, it } from 'vitest';
import {
  buildShippingNoticeRows,
  hasPendingShippingNotice,
  isPastShippingNoticeClose,
  shouldShowShippingNotice,
} from './shipping-notice-rows';

const sync = [
  { destinationConnectionId: 'shop', status: 'synced' },
  { destinationConnectionId: 'failed-shop', status: 'failed' },
  { destinationConnectionId: 'pending-shop', status: 'pending' },
];

describe('buildShippingNoticeRows', () => {
  it('should list the source first, then only synced shop copies, with no outcome', () => {
    expect(
      buildShippingNoticeRows({ sourceConnectionId: 'chan', syncStatus: sync, shippingNotice: [] }),
    ).toEqual([
      { connectionId: 'chan', role: 'source', state: null },
      { connectionId: 'shop', role: 'mirror', state: null },
    ]);
  });

  it('should list only the source when the order has no shop copy', () => {
    expect(
      buildShippingNoticeRows({ sourceConnectionId: 'chan', syncStatus: [], shippingNotice: undefined }),
    ).toEqual([{ connectionId: 'chan', role: 'source', state: null }]);
  });

  it('should let stored entries replace the derived rows, source first', () => {
    const rows = buildShippingNoticeRows({
      sourceConnectionId: 'chan',
      syncStatus: sync,
      shippingNotice: [
        { connectionId: 'shop', role: 'mirror', state: 'ok', at: '2026-11-30T10:00:00.000Z' },
        { connectionId: 'chan', role: 'source', state: 'rejected', at: '2026-11-30T10:00:00.000Z', errorDetail: '422' },
      ],
    });
    expect(rows.map((r) => [r.connectionId, r.state])).toEqual([
      ['chan', 'rejected'],
      ['shop', 'ok'],
    ]);
    expect(rows[0].errorDetail).toBe('422');
  });
});

describe('hasPendingShippingNotice', () => {
  it('should be true only while an entry is pending', () => {
    const entry = { connectionId: 'a', role: 'source' as const, at: 'x' };
    expect(hasPendingShippingNotice([{ ...entry, state: 'pending' }])).toBe(true);
    expect(hasPendingShippingNotice([{ ...entry, state: 'ok' }])).toBe(false);
    expect(hasPendingShippingNotice(undefined)).toBe(false);
  });
});

describe('shouldShowShippingNotice', () => {
  const base = { hasStoredOutcome: false, fulfilmentOwnedByDestination: false, pastClose: false };

  it('should show the before-close list while the box is still open', () => {
    expect(shouldShowShippingNotice(base)).toBe(true);
  });

  it('should hide it when a destination owns fulfilment and nothing is stored', () => {
    expect(shouldShowShippingNotice({ ...base, fulfilmentOwnedByDestination: true })).toBe(false);
  });

  it('should hide it for an order already past close or dispatch with nothing stored', () => {
    expect(shouldShowShippingNotice({ ...base, pastClose: true })).toBe(false);
  });

  it('should always show a stored outcome', () => {
    expect(
      shouldShowShippingNotice({ hasStoredOutcome: true, fulfilmentOwnedByDestination: true, pastClose: true }),
    ).toBe(true);
  });
});

describe('isPastShippingNoticeClose', () => {
  it('should be true for a packed, dispatched or delivered order', () => {
    expect(isPastShippingNoticeClose({ packedAt: '2026-11-30T10:00:00.000Z' })).toBe(true);
    expect(isPastShippingNoticeClose({ fulfillmentState: 'dispatched' })).toBe(true);
    expect(isPastShippingNoticeClose({ fulfillmentState: 'delivered' })).toBe(true);
  });

  it('should be false for an order whose box is still open', () => {
    expect(isPastShippingNoticeClose({ packedAt: null, fulfillmentState: 'not-shipped' })).toBe(false);
    expect(isPastShippingNoticeClose({ fulfillmentState: 'failed' })).toBe(false);
    expect(isPastShippingNoticeClose({})).toBe(false);
  });
});
