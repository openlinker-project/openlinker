/**
 * InPost Von Halsky Order Feed Cursor Policy
 *
 * InPost pages the order list by `offset` only. The cursor is therefore a time
 * window plus a position in it, in one of two forms:
 *
 *   - `{since}`: the last walk is complete. The next one reads from `since`;
 *   - `{floor}|{since}|{offset}`: a walk is in progress. `floor` is where it
 *     started.
 *
 * Within a walk, `since` moves to the newest order that was read. The offset
 * counts only while a whole page has the same `updatedAt`. So an order that
 * changes during the walk leaves its old place without shifting an unread order
 * out of the next page. When the times cannot be trusted (one is missing, or
 * the page is not sorted), the window stays and the offset grows.
 *
 * A complete walk hands over to the next one with an overlap, for an order that
 * InPost shows late. The next walk never starts before `floor`, or a connection
 * that starts "from now" would import the orders just before its start.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
export const VONHALSKY_ORDER_FEED_OVERLAP_MS = 15 * 60_000;

export interface VonHalskyOrderFeedPosition {
  /** Null reads from the first order. */
  readonly floor: string | null;
  readonly since: string | null;
  readonly offset: number;
}

const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const OFFSET_PATTERN = /^\d{1,9}$/;

function isInstant(value: string): boolean {
  return INSTANT_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

/** Null means that the cursor cannot be read. Reading from the first order instead would import the history. */
export function readVonHalskyOrderFeedCursor(
  cursor: string | null,
): VonHalskyOrderFeedPosition | null {
  if (cursor === null || cursor.trim().length === 0) {
    return { floor: null, since: null, offset: 0 };
  }
  const parts = cursor.trim().split('|');
  if (parts.length === 1) {
    return isInstant(parts[0]) ? { floor: parts[0], since: parts[0], offset: 0 } : null;
  }
  const [floor, since, offset] = parts;
  const readable =
    parts.length === 3 &&
    (floor === '' || isInstant(floor)) &&
    (since === '' || isInstant(since)) &&
    OFFSET_PATTERN.test(offset);
  return readable
    ? { floor: floor === '' ? null : floor, since: since === '' ? null : since, offset: Number(offset) }
    : null;
}

export function formatVonHalskyOrderFeedPosition({
  floor,
  since,
  offset,
}: VonHalskyOrderFeedPosition): string {
  return `${floor ?? ''}|${since ?? ''}|${offset}`;
}

/** `updatedTimes` holds the time of every row of the page, null for a row without a readable one. */
export function advanceVonHalskyOrderFeed(
  position: VonHalskyOrderFeedPosition,
  updatedTimes: readonly (string | null)[],
): VonHalskyOrderFeedPosition {
  const times = updatedTimes.map((time) => (time === null ? Number.NaN : Date.parse(time)));
  const sorted = times.every((time, index) => index === 0 || time >= times[index - 1]);
  const newest = times.length > 0 && sorted ? times[times.length - 1] : Number.NaN;
  const since = position.since === null ? Number.NEGATIVE_INFINITY : Date.parse(position.since);
  return newest > since
    ? { ...position, since: new Date(newest).toISOString(), offset: 0 }
    : { ...position, offset: position.offset + updatedTimes.length };
}

/** The cursor after a complete walk. `askedAt` is when its last page was requested. */
export function completeVonHalskyOrderFeed(floor: string | null, askedAt: Date): string {
  const overlapped = askedAt.getTime() - VONHALSKY_ORDER_FEED_OVERLAP_MS;
  const start = floor === null ? overlapped : Math.max(overlapped, Date.parse(floor));
  return new Date(start).toISOString();
}

/** The cursor that reads only what changes after `newest`. */
export function startVonHalskyOrderFeedAfter(newest: string): string {
  return new Date(Date.parse(newest) + 1).toISOString();
}
