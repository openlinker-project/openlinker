/**
 * Rate Limiter Errors
 *
 * Distinguishable rejection reasons for a queued `acquire()` call, so a
 * caller (or its own retry/circuit-breaker logic) can tell "gave up
 * waiting" apart from "caller cancelled" apart from an ordinary I/O error.
 *
 * @module libs/shared/src/rate-limit
 */
export class RateLimitTimeoutError extends Error {
  constructor(waitedMs: number) {
    super(`Timed out after waiting ${waitedMs}ms for a rate-limit slot`);
    this.name = 'RateLimitTimeoutError';
    Error.captureStackTrace(this, this.constructor);
  }
}

export class RateLimitAbortedError extends Error {
  constructor() {
    super('Rate-limit wait was aborted');
    this.name = 'RateLimitAbortedError';
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * True when a request ended while it was still queued for a slot, so it was
 * never sent. An HTTP client must let this error through unwrapped: reported as
 * a network failure, a queued create reads as an ambiguous write and its job
 * dies for good, although nothing reached the remote.
 */
export function isRateLimitWaitError(
  error: unknown
): error is RateLimitTimeoutError | RateLimitAbortedError {
  return error instanceof RateLimitTimeoutError || error instanceof RateLimitAbortedError;
}

const MAX_CAUSE_DEPTH = 5;

/**
 * The rate-limit wait error in this error or its `cause` chain, or null.
 *
 * It says why the failure happened, not that nothing was sent: a wrapper may
 * cover several requests, and an earlier one may have reached the remote.
 */
export function findRateLimitWaitError(
  error: unknown
): RateLimitTimeoutError | RateLimitAbortedError | null {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (isRateLimitWaitError(current)) {
      return current;
    }
    if (!(current instanceof Error)) {
      return null;
    }
    current = current.cause;
  }
  return null;
}
