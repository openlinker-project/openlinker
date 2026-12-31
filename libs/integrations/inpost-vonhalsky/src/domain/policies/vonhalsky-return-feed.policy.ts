/**
 * InPost Von Halsky Return Feed Policy
 *
 * The return feed reads the `RETURN_CREATED` order events since its position,
 * and every 15 minutes the whole list of returns that wait for a decision.
 *
 * The cursor is `{at}|{eventId}|{listedAt}`. The first two parts are the event
 * position, by the rule of the event feed policy. `listedAt` is the time of the
 * last full list.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyReturnFeedCursor } from '../types/vonhalsky-return.types';
import { formatVonHalskyEventCursor, readVonHalskyEventCursor } from './vonhalsky-event-feed.policy';

/** The full list is the backstop. It runs as often as the return poll did before the events. */
export const VONHALSKY_RETURN_LIST_INTERVAL_MS = 15 * 60_000;

const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Null for no cursor and for a cursor that this version cannot read. */
export function readVonHalskyReturnFeedCursor(
  cursor: string | null | undefined,
): VonHalskyReturnFeedCursor | null {
  const text = (cursor ?? '').trim();
  const cut = text.lastIndexOf('|');
  if (cut === -1) {
    return null;
  }
  const position = readVonHalskyEventCursor(text.slice(0, cut));
  const listedAt = text.slice(cut + 1);
  const readable =
    position !== null && INSTANT_PATTERN.test(listedAt) && !Number.isNaN(Date.parse(listedAt));
  return readable ? { position, listedAt } : null;
}

export function formatVonHalskyReturnFeedCursor({
  position,
  listedAt,
}: VonHalskyReturnFeedCursor): string {
  return `${formatVonHalskyEventCursor(position)}|${listedAt}`;
}

/** A `listedAt` in the future also makes the list due, so that a clock set back cannot stop it. */
export function isVonHalskyReturnListDue(listedAt: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(listedAt);
  return age >= VONHALSKY_RETURN_LIST_INTERVAL_MS || age < 0;
}
