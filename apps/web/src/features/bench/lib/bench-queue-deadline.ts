/**
 * How the queue states a ship-by time (#4345)
 *
 * Pure: a timestamp and a clock in, a structured reading out. The words live in
 * the `bench` copy; this only decides which words and which tone.
 *
 * - `late`: the time has passed. `soon`: within the hour. `calm`: later.
 *   `none`: the order carries no deadline - said so rather than hidden, since a
 *   packer needs to tell "must go today" from "nobody said when".
 * - `bucket` groups a long free list: overdue, today (up to the end-of-day
 *   handover hour), today later, tomorrow or later, no deadline.
 *
 * @module apps/web/src/features/bench/lib
 */
import { getBcp47Locale, getLocale } from '../../../shared/i18n';

export type QueueTone = 'late' | 'soon' | 'calm' | 'none';

/** 0 overdue, 1 today, 2 later today, 3 tomorrow or beyond, 4 no deadline. */
export type QueueBucket = 0 | 1 | 2 | 3 | 4;

export type QueueRelative =
  | { readonly kind: 'none' }
  | { readonly kind: 'tomorrow' }
  | { readonly kind: 'date'; readonly date: Date }
  | { readonly kind: 'in'; readonly hours: number; readonly minutes: number }
  | { readonly kind: 'late'; readonly hours: number; readonly minutes: number };

export interface QueueDeadline {
  /** Local `HH:MM`, or `''` with no deadline. */
  readonly time: string;
  /** What to print: the time, or the day once that day is over. `''` with no deadline. */
  readonly at: string;
  readonly tone: QueueTone;
  readonly bucket: QueueBucket;
  readonly relative: QueueRelative;
  /** Epoch ms for ordering; `Infinity` with no deadline so those sort last. */
  readonly sortKey: number;
}

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

function startOfDay(date: Date): number {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function describeQueueDeadline(
  dispatchByAt: string | null,
  now: Date,
  /** Hour of day up to which a parcel counts as "today, by the handover". */
  handoverHour = 15
): QueueDeadline {
  const none: QueueDeadline = {
    time: '',
    at: '',
    tone: 'none',
    bucket: 4,
    relative: { kind: 'none' },
    sortKey: Number.POSITIVE_INFINITY,
  };
  if (dispatchByAt === null) return none;
  const due = new Date(dispatchByAt);
  const dueMs = due.getTime();
  if (Number.isNaN(dueMs)) return none;

  const time = `${pad(due.getHours())}:${pad(due.getMinutes())}`;
  const diff = dueMs - now.getTime();

  if (diff < 0) {
    const minutes = Math.max(1, Math.round(-diff / MINUTE_MS));
    return {
      time,
      at:
        startOfDay(due) === startOfDay(now)
          ? time
          : due.toLocaleDateString(getBcp47Locale(getLocale()), { day: 'numeric', month: 'short' }),
      tone: 'late',
      bucket: 0,
      relative: { kind: 'late', hours: Math.floor(minutes / 60), minutes: minutes % 60 },
      sortKey: dueMs,
    };
  }

  const dayDelta = Math.round((startOfDay(due) - startOfDay(now)) / (24 * HOUR_MS));
  if (dayDelta >= 2) {
    return {
      time,
      at: time,
      tone: 'calm',
      bucket: 3,
      relative: { kind: 'date', date: due },
      sortKey: dueMs,
    };
  }
  if (dayDelta === 1) {
    return { time, at: time, tone: 'calm', bucket: 3, relative: { kind: 'tomorrow' }, sortKey: dueMs };
  }

  const minutes = Math.round(diff / MINUTE_MS);
  return {
    time,
    at: time,
    tone: diff <= HOUR_MS ? 'soon' : 'calm',
    bucket: due.getHours() < handoverHour || (due.getHours() === handoverHour && due.getMinutes() === 0) ? 1 : 2,
    relative: { kind: 'in', hours: Math.floor(minutes / 60), minutes: minutes % 60 },
    sortKey: dueMs,
  };
}

/** Expedited first, then the nearest deadline; no deadline last. Stable. */
export function compareQueueOrder(
  a: { readonly expeditedAt: string | null; readonly dispatchByAt: string | null },
  b: { readonly expeditedAt: string | null; readonly dispatchByAt: string | null }
): number {
  const ax = a.expeditedAt !== null ? 0 : 1;
  const bx = b.expeditedAt !== null ? 0 : 1;
  if (ax !== bx) return ax - bx;
  const ad = a.dispatchByAt === null ? Number.POSITIVE_INFINITY : Date.parse(a.dispatchByAt);
  const bd = b.dispatchByAt === null ? Number.POSITIVE_INFINITY : Date.parse(b.dispatchByAt);
  if (ad === bd) return 0;
  return ad < bd ? -1 : 1;
}
