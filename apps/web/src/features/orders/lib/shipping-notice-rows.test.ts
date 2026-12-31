import { describe, expect, it } from 'vitest';
import {
  PARCEL_LINK_LIVE_MS,
  buildShippingNoticeRows,
  hasPendingShippingNotice,
  isPastShippingNoticeClose,
  shouldShowShippingNotice,
  toParcelLinkRow,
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

  it('should give a derived row its stored outcome, source first', () => {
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

  it('should show a pending entry older than the live window as stale, not as sending', () => {
    const now = Date.parse('2026-11-30T10:05:00.000Z');
    const rows = buildShippingNoticeRows({
      sourceConnectionId: 'chan',
      syncStatus: sync,
      now,
      shippingNotice: [
        { connectionId: 'chan', role: 'source', state: 'pending', at: '2026-11-30T10:04:30.000Z' },
        { connectionId: 'shop', role: 'mirror', state: 'pending', at: '2026-11-30T10:00:00.000Z' },
      ],
    });
    expect(rows.map((r) => r.state)).toEqual(['pending', 'stale']);
  });
});

describe('hasPendingShippingNotice', () => {
  const now = Date.parse('2026-11-30T10:05:00.000Z');
  const entry = { connectionId: 'a', role: 'source' as const, at: '2026-11-30T10:04:00.000Z' };

  it('should be true only while an entry is pending and recent', () => {
    expect(hasPendingShippingNotice([{ ...entry, state: 'pending' }], now)).toBe(true);
    expect(hasPendingShippingNotice([{ ...entry, state: 'ok' }], now)).toBe(false);
    expect(hasPendingShippingNotice(undefined, now)).toBe(false);
  });

  it('should stop polling for a pending entry whose answer was never recorded', () => {
    const old = { ...entry, state: 'pending' as const, at: '2026-11-30T10:02:59.000Z' };
    expect(hasPendingShippingNotice([old], now)).toBe(false);
    expect(hasPendingShippingNotice([{ ...entry, state: 'pending', at: 'not a date' }], now)).toBe(false);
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

describe('buildShippingNoticeRows with per-channel moments (#4465)', () => {
  it('should keep derived rows next to stored ones, so a waiting copy still shows', () => {
    const rows = buildShippingNoticeRows({
      sourceConnectionId: 'chan',
      syncStatus: sync,
      shippingNotice: [{ connectionId: 'chan', role: 'source', state: 'ok', at: '2026-11-30T10:00:00.000Z' }],
      onHandoverConnectionIds: new Set(['shop']),
      labelAwaitingHandover: true,
    });
    expect(rows.map((r) => [r.connectionId, r.state])).toEqual([
      ['chan', 'ok'],
      ['shop', 'awaiting-handover'],
    ]);
  });

  it('should not say waiting once the parcel is posted, or for a channel told at the label', () => {
    const base = { sourceConnectionId: 'chan', syncStatus: sync, shippingNotice: [] };
    expect(
      buildShippingNoticeRows({ ...base, onHandoverConnectionIds: new Set(['chan']), labelAwaitingHandover: false }),
    ).toEqual([
      { connectionId: 'chan', role: 'source', state: null },
      { connectionId: 'shop', role: 'mirror', state: null },
    ]);
    expect(
      buildShippingNoticeRows({ ...base, onHandoverConnectionIds: new Set(['chan']), labelAwaitingHandover: true })
        .map((r) => r.state),
    ).toEqual(['awaiting-handover', null]);
  });

  it('should let a stored outcome win over waiting', () => {
    const rows = buildShippingNoticeRows({
      sourceConnectionId: 'chan',
      syncStatus: [],
      shippingNotice: [{ connectionId: 'chan', role: 'source', state: 'pending', at: '2026-11-30T10:00:00.000Z' }],
      onHandoverConnectionIds: new Set(['chan']),
      labelAwaitingHandover: true,
      now: Date.parse('2026-11-30T10:00:30.000Z'),
    });
    expect(rows.map((r) => r.state)).toEqual(['pending']);
  });

  it('should keep a stored outcome for a connection the page no longer derives', () => {
    const rows = buildShippingNoticeRows({
      sourceConnectionId: 'chan',
      syncStatus: [],
      shippingNotice: [{ connectionId: 'gone', role: 'mirror', state: 'ok', at: '2026-11-30T10:00:00.000Z' }],
    });
    expect(rows.map((r) => r.connectionId)).toEqual(['chan', 'gone']);
  });
});

describe('shouldShowShippingNotice while a channel waits for the handover (#4465)', () => {
  it('should show after the box closed when a channel still waits', () => {
    expect(
      shouldShowShippingNotice({
        hasStoredOutcome: false,
        awaitingHandover: true,
        fulfilmentOwnedByDestination: false,
        pastClose: true,
      }),
    ).toBe(true);
  });
});

describe('toParcelLinkRow (#4692)', () => {
  const at = '2026-12-30T08:00:00.000Z';
  const row = { connectionId: 'chan', role: 'source' as const, at };

  it('should drop every outcome of the relay and keep the parcel answer', () => {
    expect(toParcelLinkRow({ ...row, state: 'rejected', errorDetail: 'x' })).toEqual({
      connectionId: 'chan',
      role: 'source',
      state: null,
    });
    const linked = { ...row, state: 'linked' as const };
    expect(toParcelLinkRow(linked)).toBe(linked);
  });

  it('should stop saying "waiting" when no answer ever came', () => {
    const waiting = { ...row, state: 'awaiting-link' as const };
    const start = Date.parse(at);
    expect(toParcelLinkRow(waiting, start + PARCEL_LINK_LIVE_MS - 1).state).toBe('awaiting-link');
    expect(toParcelLinkRow(waiting, start + PARCEL_LINK_LIVE_MS).state).toBe('stale');
  });
});
