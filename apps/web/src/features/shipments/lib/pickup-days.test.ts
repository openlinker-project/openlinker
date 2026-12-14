import { describe, expect, it } from 'vitest';
import { nextWorkingDays, parseLocalYmd, toLocalYmd } from './pickup-days';

describe('nextWorkingDays', () => {
  it('should start today when today is a working day', () => {
    expect(nextWorkingDays(new Date(2026, 11, 15), 3)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
  });

  it('should skip the weekend when the days run past Friday', () => {
    expect(nextWorkingDays(new Date(2026, 11, 18), 3)).toEqual(['2026-12-18', '2026-12-21', '2026-12-22']);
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
