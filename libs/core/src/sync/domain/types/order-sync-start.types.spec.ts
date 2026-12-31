/**
 * Order Sync Start Intent Unit Tests (#4228)
 */
import {
  describeInvalidOrderSyncStartDate,
  describeInvalidOrdersPlacedFrom,
  isPlacedBeforeFloor,
  ordersPlacedFromForStart,
  parseOrdersPlacedFrom,
  parseOrderSyncStart,
  resolveOrderSyncStartModes,
  serializeOrderSyncStart,
} from './order-sync-start.types';

const NOW = new Date('2026-11-18T12:00:00.000Z');

describe('order sync start intent', () => {
  describe('serialize / parse', () => {
    it.each([
      [{ mode: 'now' as const }],
      [{ mode: 'all' as const }],
      [{ mode: 'from' as const, from: '2026-01-01' }],
    ])('should round-trip %j', (start) => {
      expect(parseOrderSyncStart(serializeOrderSyncStart(start))).toEqual(start);
    });

    it('should store an instant as its UTC calendar day when serializing a from start', () => {
      expect(
        serializeOrderSyncStart({
          mode: 'from',
          from: '2026-10-01T23:30:00.000Z',
          order: 'oldest-first',
        })
      ).toBe('{"mode":"from","from":"2026-10-01"}');
      expect(serializeOrderSyncStart({ mode: 'from', from: '2026-10-01' })).toBe(
        '{"mode":"from","from":"2026-10-01"}'
      );
    });

    it.each([
      [null],
      [undefined],
      [''],
      ['not json'],
      ['[]'],
      ['{"mode":"later"}'],
      ['{"mode":"from"}'],
      ['{"mode":"from","from":" "}'],
    ])('should return null when the stored value is %p', (raw) => {
      expect(parseOrderSyncStart(raw)).toBeNull();
    });
  });

  describe('describeInvalidOrderSyncStartDate', () => {
    it('should accept a bare date and an instant inside the window', () => {
      expect(describeInvalidOrderSyncStartDate('2026-10-01', NOW)).toBeNull();
      expect(describeInvalidOrderSyncStartDate('2026-10-01T08:00:00Z', NOW)).toBeNull();
    });

    it('should refuse an unparseable value', () => {
      expect(describeInvalidOrderSyncStartDate('yesterday', NOW)).toMatch(/ISO date/);
      expect(describeInvalidOrderSyncStartDate(undefined, NOW)).toMatch(/ISO date/);
    });

    it('should refuse a future date', () => {
      expect(describeInvalidOrderSyncStartDate('2026-11-19', NOW)).toMatch(/future/);
    });

    it('should refuse a date older than five years', () => {
      expect(describeInvalidOrderSyncStartDate('2021-11-17', NOW)).toMatch(/5 years/);
      expect(describeInvalidOrderSyncStartDate('2021-11-19', NOW)).toBeNull();
    });
  });

  it('should default the supported modes to now and all', () => {
    expect(resolveOrderSyncStartModes(undefined)).toEqual(['now', 'all']);
    expect(resolveOrderSyncStartModes(['now', 'from', 'all'])).toEqual(['now', 'from', 'all']);
  });

  describe('import order (#4228)', () => {
    it('should keep oldest-first out of the stored value so old and new intents match', () => {
      expect(serializeOrderSyncStart({ mode: 'all' })).toBe('{"mode":"all"}');
      expect(serializeOrderSyncStart({ mode: 'all', order: 'oldest-first' })).toBe(
        '{"mode":"all"}'
      );
    });

    it('should round-trip newest-first for all and from, and never for now', () => {
      expect(
        parseOrderSyncStart(serializeOrderSyncStart({ mode: 'all', order: 'newest-first' }))
      ).toEqual({
        mode: 'all',
        order: 'newest-first',
      });
      expect(
        parseOrderSyncStart(
          serializeOrderSyncStart({ mode: 'from', from: '2026-10-01', order: 'newest-first' })
        )
      ).toEqual({ mode: 'from', from: '2026-10-01', order: 'newest-first' });
      expect(parseOrderSyncStart('{"mode":"now","order":"newest-first"}')).toEqual({ mode: 'now' });
    });

    it('should read an unknown order as the default', () => {
      expect(parseOrderSyncStart('{"mode":"all","order":"sideways"}')).toEqual({ mode: 'all' });
    });
  });

  describe('the floor "orders placed from" (#4776)', () => {
    it('should be the seed moment for now, the first instant of the day anywhere for from, and none for all', () => {
      expect(ordersPlacedFromForStart({ mode: 'now' }, NOW)).toEqual(NOW);
      expect(ordersPlacedFromForStart({ mode: 'from', from: '2026-10-01' }, NOW)?.toISOString()).toBe(
        '2026-09-30T10:00:00.000Z'
      );
      expect(
        ordersPlacedFromForStart({ mode: 'from', from: '2026-10-01T15:30:00Z' }, NOW)?.toISOString()
      ).toBe('2026-09-30T10:00:00.000Z');
      expect(ordersPlacedFromForStart({ mode: 'all', order: 'newest-first' }, NOW)).toBeNull();
    });

    it('should read a stored floor back and treat anything unreadable as no floor', () => {
      expect(parseOrdersPlacedFrom('2026-12-31T09:00:00.000Z')?.toISOString()).toBe(
        '2026-12-31T09:00:00.000Z'
      );
      expect(parseOrdersPlacedFrom('garbage')).toBeNull();
      expect(parseOrdersPlacedFrom(null)).toBeNull();
      expect(parseOrdersPlacedFrom('')).toBeNull();
    });

    it('should refuse an unreadable or future floor from the operator', () => {
      expect(describeInvalidOrdersPlacedFrom('2026-11-18T11:00:00Z', NOW)).toBeNull();
      expect(describeInvalidOrdersPlacedFrom('2026-11-18T13:00:00Z', NOW)).toMatch(/future/);
      expect(describeInvalidOrdersPlacedFrom('tomorrow', NOW)).toMatch(/ISO/);
      expect(describeInvalidOrdersPlacedFrom(42, NOW)).toMatch(/ISO/);
    });

    it('should compare a placed time with the floor, and know nothing without one', () => {
      expect(isPlacedBeforeFloor('2026-11-18T11:59:59Z', NOW)).toBe(true);
      expect(isPlacedBeforeFloor('2026-11-18T12:00:00Z', NOW)).toBe(false);
      expect(isPlacedBeforeFloor(undefined, NOW)).toBeNull();
      expect(isPlacedBeforeFloor('not a date', NOW)).toBeNull();
    });
  });
});
