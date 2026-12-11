/**
 * Unmatched Line Exceptions (#4461)
 *
 * Domain errors of the unmatched-order-line write paths: matching an offer to a
 * catalogue product, processing a line without a product, and undoing that.
 * Each carries a stable `code` the HTTP layer returns, so a client never parses
 * a message.
 *
 * @module libs/core/src/orders/domain/exceptions
 */

export const UnmatchedLineErrorCodeValues = [
  'order-not-awaiting-mapping',
  'line-not-unmatched',
  'line-has-no-offer',
  'offer-already-matched',
  'variant-not-found',
  'tax-rate-required',
  'tax-rate-invalid',
  'no-acceptance',
  'document-exists',
] as const;
export type UnmatchedLineErrorCode = (typeof UnmatchedLineErrorCodeValues)[number];

/** A refused unmatched-line write; `code` says why. */
export class UnmatchedLineWriteRefusedError extends Error {
  constructor(
    public readonly code: UnmatchedLineErrorCode,
    message: string,
    public readonly lineId: string | null = null
  ) {
    super(message);
    this.name = 'UnmatchedLineWriteRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
