/**
 * Return Refund Payment Retry Error (#4695)
 *
 * A declined refund payment was not tried again, or OpenLinker does not know
 * whether it was. `in-doubt` is the only reason after which the source may have
 * paid the buyer.
 *
 * @module libs/core/src/returns/domain/exceptions
 */
export const ReturnRefundPaymentRetryReasonValues = [
  /** The connection cannot send this, or the source has no such call for this refund. */
  'unsupported',
  /** The state of the payment could not be read, so a retry could pay twice. */
  'unreadable',
  /** The payment is not declined now. */
  'not-declined',
  /** A retry was sent for this decline, and the source did not answer it yet. */
  'already-sent',
  /** The source refused, and did nothing. */
  'refused',
  /** The answer got lost. The source may have paid. */
  'in-doubt',
] as const;
export type ReturnRefundPaymentRetryReason = (typeof ReturnRefundPaymentRetryReasonValues)[number];

export class ReturnRefundPaymentRetryError extends Error {
  constructor(
    public readonly returnId: string,
    public readonly reason: ReturnRefundPaymentRetryReason,
    /** The source's own words, when it refused. */
    public readonly providerMessage: string | null = null
  ) {
    super(`The refund payment of return ${returnId} was not retried: ${reason}`);
    this.name = 'ReturnRefundPaymentRetryError';
    Error.captureStackTrace(this, this.constructor);
  }
}
