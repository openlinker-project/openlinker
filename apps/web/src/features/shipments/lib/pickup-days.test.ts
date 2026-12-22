import { describe, expect, it } from 'vitest';
import { nextWorkingDays, parseLocalYmd, polishHolidays, toLocalYmd, warsawToday } from './pickup-days';

describe('nextWorkingDays', () => {
  it('should start today when today is a working day', () => {
    expect(nextWorkingDays(new Date(2026, 11, 15), 3)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
  });

  it('should skip the weekend when the days run past Friday', () => {
    expect(nextWorkingDays(new Date(2026, 11, 18), 3)).toEqual(['2026-12-18', '2026-12-21', '2026-12-22']);
  });

  it('should skip Christmas Eve and both Christmas days', () => {
    expect(nextWorkingDays(new Date(2026, 11, 23), 2)).toEqual(['2026-12-23', '2026-12-28']);
  });

  it('should skip Easter Monday and Corpus Christi', () => {
    expect(nextWorkingDays(new Date(2026, 3, 6), 1)).toEqual(['2026-04-07']);
    expect(nextWorkingDays(new Date(2026, 5, 4), 1)).toEqual(['2026-06-05']);
  });

  it('should start on Monday when today is Saturday', () => {
    expect(nextWorkingDays(new Date(2026, 11, 19), 1)).toEqual(['2026-12-21']);
  });
});

describe('parseLocalYmd', () => {
  it('should round-trip a day without shifting it', () => {
    expect(toLocalYmd(parseLocalYmd('2026-03-29'))).toBe('2026-03-29');
  });
});

describe('polishHolidays', () => {
  it('should know the movable holidays of 2027', () => {
    const days = polishHolidays(2027);
    expect(days.has('2027-03-29')).toBe(true); // Easter Monday
    expect(days.has('2027-05-27')).toBe(true); // Corpus Christi
  });
});

describe('warsawToday', () => {
  it('should give the Warsaw date when it is already the next day there', () => {
    expect(toLocalYmd(warsawToday(new Date('2026-12-16T23:30:00Z')))).toBe('2026-12-17');
  });
});
