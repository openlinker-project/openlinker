import {
  isParcelLinkCheckDone,
  MAX_PARCEL_LINK_CHECKS,
  nextParcelLinkEntry,
  PARCEL_LINK_WAIT_MS,
  type ParcelLinkAnswer,
} from './parcel-link-check.types';
import type { ShippingNoticeEntry } from './shipping-notice.types';

const START = new Date('2026-12-30T08:00:00.000Z');
const after = (ms: number): Date => new Date(START.getTime() + ms);

/** Runs the check until it is done, one read every `intervalMs`. */
function run(answer: ParcelLinkAnswer, intervalMs: number): { entry: ShippingNoticeEntry; reads: number } {
  let entry: ShippingNoticeEntry | undefined;
  let reads = 0;
  while (!isParcelLinkCheckDone(entry, ['1'])) {
    entry = nextParcelLinkEntry({ previous: entry, waybills: ['1'], answer, now: after(reads * intervalMs) });
    reads += 1;
    if (reads > MAX_PARCEL_LINK_CHECKS + 1) throw new Error('the check does not end');
  }
  return { entry: entry as ShippingNoticeEntry, reads };
}

describe('nextParcelLinkEntry', () => {
  it('should replace an entry of the relay and start waiting', () => {
    expect(
      nextParcelLinkEntry({
        previous: { state: 'unsupported', at: '2026-01-01T00:00:00.000Z' },
        waybills: ['1'],
        answer: 'missing',
        now: START,
      })
    ).toEqual({
      state: 'awaiting-link',
      at: START.toISOString(),
      linkCheck: { waybills: ['1'], checks: 1 },
    });
  });

  it('should say "not linked" exactly at the end of the waiting time', () => {
    const previous: ShippingNoticeEntry = {
      state: 'awaiting-link',
      at: START.toISOString(),
      linkCheck: { waybills: ['1'], checks: 1 },
    };
    const at = (ms: number): string =>
      nextParcelLinkEntry({ previous, waybills: ['1'], answer: 'missing', now: after(ms) }).state;
    expect(at(PARCEL_LINK_WAIT_MS - 1)).toBe('awaiting-link');
    expect(at(PARCEL_LINK_WAIT_MS)).toBe('not-linked');
  });

  it('should keep the time of the first "not linked" on later reads', () => {
    const previous: ShippingNoticeEntry = {
      state: 'not-linked',
      at: START.toISOString(),
      linkCheck: { waybills: ['1'], checks: 6 },
    };
    expect(
      nextParcelLinkEntry({ previous, waybills: ['1'], answer: 'missing', now: after(1000) })
    ).toEqual({ ...previous, linkCheck: { waybills: ['1'], checks: 7 } });
  });
});

describe('the end of the check', () => {
  it('should end as "not linked" after the last read, also on a very short schedule', () => {
    expect(run('missing', 1000)).toEqual({
      entry: expect.objectContaining({ state: 'not-linked' }),
      reads: MAX_PARCEL_LINK_CHECKS,
    });
  });

  it('should end without an answer when no read ever succeeds', () => {
    expect(run('unreadable', 15 * 60_000)).toEqual({
      entry: expect.objectContaining({ state: 'awaiting-link' }),
      reads: MAX_PARCEL_LINK_CHECKS,
    });
  });

  it('should end at the first read that finds the parcel', () => {
    expect(run('found', 1000).reads).toBe(1);
  });

  it('should compare tracking numbers without their order', () => {
    const entry: ShippingNoticeEntry = {
      state: 'linked',
      at: START.toISOString(),
      linkCheck: { waybills: ['1', '2'], checks: 1 },
    };
    expect(isParcelLinkCheckDone(entry, ['2', '1'])).toBe(true);
    expect(isParcelLinkCheckDone(entry, ['1'])).toBe(false);
    expect(isParcelLinkCheckDone(entry, ['1', '3'])).toBe(false);
  });
});
