/**
 * Throttle Streak
 *
 * Decides how long a bucket pauses when the remote answers `429`/`503` without
 * a usable `Retry-After`: 30 s, doubling per consecutive throttle, at most
 * 15 min. One instance belongs to one rate-limit bucket.
 *
 * Only a request sent AFTER the last counted throttle says anything about the
 * remote's current state. Requests that were already in flight are ignored, so
 * a burst of parallel `429`s counts once and a late success does not reset the
 * streak. {@link beginRequest} hands out the marker that makes this possible.
 *
 * The streak is in-process. The pause itself goes through the limiter and is
 * therefore shared by every process on the bucket.
 *
 * @module libs/shared/src/http
 */
const FIRST_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 15 * 60_000;

export class ThrottleStreak {
  private streak = 0;
  /** Number of throttles counted so far. Never reset, unlike the streak. */
  private counted = 0;

  /** Marker to pass back with the answer to the request about to be sent. */
  beginRequest(): number {
    return this.counted;
  }

  /** Returns the pause to apply, or `null` when this answer is already covered. */
  noteThrottled(marker: number): { streak: number; pauseMs: number } | null {
    if (marker !== this.counted) return null;
    this.counted += 1;
    this.streak += 1;
    return {
      streak: this.streak,
      pauseMs: Math.min(FIRST_PAUSE_MS * 2 ** (this.streak - 1), MAX_PAUSE_MS),
    };
  }

  noteAnswered(marker: number): void {
    if (marker === this.counted) this.streak = 0;
  }
}
