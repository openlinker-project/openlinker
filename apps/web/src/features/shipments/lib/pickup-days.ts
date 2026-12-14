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

// shortcut: skips weekends only, not public holidays; the carrier answers for a holiday with no windows.
export function nextWorkingDays(from: Date, count: number): string[] {
  const days: string[] = [];
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  while (days.length < count) {
    const weekday = cursor.getDay();
    if (weekday !== 0 && weekday !== 6) days.push(toLocalYmd(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}
