/**
 * Write Outcome Unknown
 *
 * A carrier write that failed after the request may have been applied (a 5xx or
 * a dropped connection on a non-idempotent POST) leaves one question open: does
 * the label exist? "Refused" would be a false answer, because the label may be
 * bought and paid for. An adapter error says so with `writeOutcomeUnknown`, so
 * core can tell it from a refusal without knowing any carrier's error classes.
 *
 * @module libs/core/src/shipping/domain/types
 */

/** Implemented by an adapter error raised when a write may or may not have been applied. */
export interface WriteOutcomeUnknown {
  readonly writeOutcomeUnknown: true;
}

const MAX_CAUSE_DEPTH = 5;

/** Does the error, or anything in its `cause` chain, say the write may have been applied? */
export function isWriteOutcomeUnknown(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if ((current as Partial<WriteOutcomeUnknown>).writeOutcomeUnknown === true) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
