/**
 * Start page date windows (#4553)
 *
 * The Start page speaks about the operator's LOCAL calendar day, while the
 * pipeline read takes ISO instants. These pure helpers turn one into the
 * other, so the page never sends the UTC day and calls it "today".
 *
 * @module pages/start
 */

/** The clock and the time-bound reads tick together, so a shown time never runs ahead of its counts. */
export const START_REFRESH_MS = 60_000;

export interface LocalDay {
  /** Local midnight that starts the day. */
  start: Date;
  /** Local midnight that ends it (exclusive). */
  end: Date;
}

export function localDay(at: Date): LocalDay {
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1);
  return { start, end };
}

/** Local midnight that starts the operator's week (Monday). */
export function localWeekStart(at: Date): Date {
  const mondayOffset = (at.getDay() + 6) % 7;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() - mondayOffset);
}

/** First letter upper-cased, for a locale's lower-case weekday at the start of a sentence. */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
