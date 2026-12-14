/**
 * Start page date windows and sales series (#4553)
 *
 * The Start page speaks about the operator's LOCAL calendar day, while the
 * pipeline read takes ISO instants and the sales read takes UTC `yyyy-mm-dd`
 * days with UTC-hour buckets. These pure helpers turn one into the other, so
 * the page never sends the UTC day and calls it "today".
 *
 * @module pages/start
 */
import type { HourlyTrendPoint } from '../../features/analytics/api/sales-analytics.types';

const HOUR_MS = 3_600_000;

export interface LocalDay {
  /** Local midnight that starts the day. */
  start: Date;
  /** Local midnight that ends it (exclusive). */
  end: Date;
}

export function localDay(at: Date, daysBack = 0): LocalDay {
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate() - daysBack);
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate() - daysBack + 1);
  return { start, end };
}

/** Local midnight that starts the operator's week (Monday). */
export function localWeekStart(at: Date): Date {
  const mondayOffset = (at.getDay() + 6) % 7;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() - mondayOffset);
}

/** The UTC days covering a local day, as the inclusive `from`/`to` the sales read takes. */
export function utcDaysCovering(day: LocalDay): { from: string; to: string } {
  return {
    from: day.start.toISOString().slice(0, 10),
    to: new Date(day.end.getTime() - 1).toISOString().slice(0, 10),
  };
}

export interface CumulativeSeries {
  /** Running revenue total at the end of each hour of the local day, oldest first. */
  points: number[];
  /** Hours in the day (23 or 25 on a clock change). */
  hours: number;
}

/**
 * Cumulative revenue per local hour of `day`, from UTC-hour buckets. Only
 * buckets starting before `until` count, so "today" stops at the current hour
 * and "a week ago" can stop at the same moment of that day.
 */
export function cumulativeRevenue(
  trend: readonly HourlyTrendPoint[],
  day: LocalDay,
  until: Date = day.end,
): CumulativeSeries {
  const hours = Math.round((day.end.getTime() - day.start.getTime()) / HOUR_MS);
  const perHour = new Array<number>(hours).fill(0);
  const stop = Math.min(until.getTime(), day.end.getTime());
  let lastIndex = -1;
  for (const point of trend) {
    const at = Date.parse(point.hour);
    if (Number.isNaN(at) || at < day.start.getTime() || at >= stop) continue;
    const index = Math.floor((at - day.start.getTime()) / HOUR_MS);
    perHour[index] += point.revenue;
    lastIndex = Math.max(lastIndex, index);
  }
  const lastHour = until.getTime() >= day.end.getTime() ? hours - 1 : Math.floor((stop - day.start.getTime()) / HOUR_MS);
  const points: number[] = [];
  let running = 0;
  for (let i = 0; i <= Math.max(lastHour, lastIndex); i += 1) {
    running += perHour[i];
    points.push(running);
  }
  return { points, hours };
}

/** The last value of a cumulative series, `0` for an empty one. */
export function seriesTotal(series: CumulativeSeries): number {
  return series.points.length > 0 ? series.points[series.points.length - 1] : 0;
}
