/**
 * Pickup days (#831)
 *
 * The days the "Zamów kuriera" panel offers, as local `YYYY-MM-DD` strings the
 * courier-pickups API takes.
 *
 * @module apps/web/src/features/shipments/lib
 */

export function toLocalYmd(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A `YYYY-MM-DD` as local midnight, so it formats as that same day in any time zone. */
export function parseLocalYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Today's date in Warsaw: the carriers' day, whatever clock the browser keeps. */
export function warsawToday(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parseLocalYmd(parts);
}

/** Easter Sunday (Gregorian, anonymous algorithm), as local midnight. */
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/**
 * Polish public holidays, when couriers do not collect. Sunday ones (Easter,
 * Pentecost) need no entry. Christmas Eve is a holiday from 2025.
 */
export function polishHolidays(year: number): Set<string> {
  const fixed = ['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-25', '12-26'];
  if (year >= 2025) fixed.push('12-24');
  const days = new Set(fixed.map((md) => `${year}-${md}`));
  const easter = easterSunday(year);
  const shifted = (n: number): string =>
    toLocalYmd(new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + n));
  days.add(shifted(1)); // Easter Monday
  days.add(shifted(60)); // Corpus Christi
  return days;
}

/** The next `count` days a courier collects on: weekdays that are not Polish public holidays. */
export function nextWorkingDays(from: Date, count: number): string[] {
  const days: string[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const holidays = new Map<number, Set<string>>();
  while (days.length < count) {
    const year = cursor.getFullYear();
    if (!holidays.has(year)) holidays.set(year, polishHolidays(year));
    const weekday = cursor.getDay();
    const ymd = toLocalYmd(cursor);
    if (weekday !== 0 && weekday !== 6 && !holidays.get(year)?.has(ymd)) days.push(ymd);
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}
