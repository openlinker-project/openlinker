/**
 * Warsaw Time Helpers - unit tests
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/time/__tests__
 */
import { addDays, parseWarsawTimestamp, shipmentDateFor, warsawDate } from '../warsaw-time';

describe('warsaw-time', () => {
  it('should use the Warsaw calendar day, not the UTC one', () => {
    // 23:30 UTC on 7 Dec is already 8 Dec in Warsaw.
    expect(warsawDate(new Date('2026-12-07T23:30:00Z'))).toBe('2026-12-08');
  });

  it('should book today on a weekday and the following Monday on a weekend', () => {
    expect(shipmentDateFor(new Date('2026-12-08T10:00:00Z'))).toBe('2026-12-08'); // Tuesday
    expect(shipmentDateFor(new Date('2026-12-12T10:00:00Z'))).toBe('2026-12-14'); // Saturday
    expect(shipmentDateFor(new Date('2026-12-13T10:00:00Z'))).toBe('2026-12-14'); // Sunday
  });

  it('should add days across a month boundary', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -3)).toBe('2026-02-26');
  });

  it('should parse winter and summer local time', () => {
    expect(parseWarsawTimestamp('2026-12-08 09:00:00')?.toISOString()).toBe('2026-12-08T08:00:00.000Z');
    expect(parseWarsawTimestamp('2026-07-08 09:00:00')?.toISOString()).toBe('2026-07-08T07:00:00.000Z');
    expect(parseWarsawTimestamp('not a date')).toBeUndefined();
    expect(parseWarsawTimestamp(undefined)).toBeUndefined();
  });
});
