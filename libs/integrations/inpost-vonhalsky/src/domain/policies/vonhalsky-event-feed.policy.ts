/**
 * InPost Von Halsky Event Feed Policy
 *
 * How a feed reads an InPost event stream. The stream lists the newest event
 * first, pages only backwards (`untilId`) and keeps an event for 72 hours, so
 * the feed reads from the newest event back to its cursor.
 *
 * The cursor is `{at}|{eventId}`: the newest event that the feed took, and its
 * time. The time is the fallback when that event is gone, and it tells when the
 * cursor is too old to page through.
 *
 * Events are taken oldest first, up to a number of subjects. The cursor then
 * stops at the last event taken, so the next read continues from there.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { VonHalskyEvent, VonHalskyEventPosition } from '../types/vonhalsky-event.types';

export const VONHALSKY_EVENT_RETENTION_MS = 72 * 60 * 60_000;

/** The clocks of OpenLinker and InPost can differ. */
export const VONHALSKY_EVENT_CLOCK_TOLERANCE_MS = 5 * 60_000;

/**
 * A read that finds nothing new moves the time of the cursor only this often.
 * Without it, a quiet store would look 72 hours behind. A cursor that changes
 * on every read would make core enqueue a further read every time.
 */
export const VONHALSKY_EVENT_IDLE_REFRESH_MS = 24 * 60 * 60_000;

const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const EVENT_ID_PATTERN = /^[^\s|]+$/;

export interface VonHalskyEventBatch {
  /** The newest taken event of each subject, the subject seen first comes first. */
  readonly latest: ReadonlyMap<string, VonHalskyEvent>;
  /** The newest event taken, or null when none was taken. */
  readonly last: VonHalskyEvent | null;
}

/** Null for no cursor and for a cursor that this version cannot read. */
export function readVonHalskyEventCursor(
  cursor: string | null | undefined,
): VonHalskyEventPosition | null {
  const parts = (cursor ?? '').trim().split('|');
  if (parts.length !== 2) {
    return null;
  }
  const [at, eventId] = parts;
  const readable =
    INSTANT_PATTERN.test(at) &&
    !Number.isNaN(Date.parse(at)) &&
    (eventId === '' || EVENT_ID_PATTERN.test(eventId));
  return readable ? { at, eventId: eventId === '' ? null : eventId } : null;
}

export function formatVonHalskyEventCursor({ at, eventId }: VonHalskyEventPosition): string {
  return `${at}|${eventId ?? ''}`;
}

/** Events after this position can already be gone, so paging back to it could miss some. */
export function isVonHalskyEventPositionExpired(position: VonHalskyEventPosition, now: Date): boolean {
  return Date.parse(position.at) < now.getTime() - VONHALSKY_EVENT_RETENTION_MS;
}

/** True for the event at the position and for every older one. */
export function isVonHalskyEventTaken(event: VonHalskyEvent, position: VonHalskyEventPosition): boolean {
  if (event.id === position.eventId) {
    return true;
  }
  return (
    event.occurredAt !== null &&
    Date.parse(event.occurredAt) < Date.parse(position.at) - VONHALSKY_EVENT_CLOCK_TOLERANCE_MS
  );
}

/** Takes `newestFirst` from its oldest event, and stops before a subject that would pass `maxSubjects`. */
export function takeVonHalskyEvents(
  newestFirst: readonly VonHalskyEvent[],
  maxSubjects: number,
): VonHalskyEventBatch {
  const latest = new Map<string, VonHalskyEvent>();
  let last: VonHalskyEvent | null = null;
  for (let index = newestFirst.length - 1; index >= 0; index -= 1) {
    const event = newestFirst[index];
    if (!latest.has(event.subjectId) && latest.size >= maxSubjects) {
      break;
    }
    latest.set(event.subjectId, event);
    last = event;
  }
  return { latest, last };
}

/** The position after `last`. Its time never goes back. */
export function advanceVonHalskyEventPosition(
  previous: VonHalskyEventPosition | null,
  last: VonHalskyEvent,
  now: Date,
): VonHalskyEventPosition {
  const times = [previous?.at, last.occurredAt]
    .filter((time): time is string => typeof time === 'string')
    .map((time) => Date.parse(time));
  const at = times.length === 0 ? now.getTime() : Math.max(...times);
  return { at: new Date(at).toISOString(), eventId: last.id };
}

/** The position after a read that found nothing new. */
export function refreshIdleVonHalskyEventPosition(
  position: VonHalskyEventPosition,
  now: Date,
): VonHalskyEventPosition {
  return now.getTime() - Date.parse(position.at) >= VONHALSKY_EVENT_IDLE_REFRESH_MS
    ? { at: now.toISOString(), eventId: position.eventId }
    : position;
}
