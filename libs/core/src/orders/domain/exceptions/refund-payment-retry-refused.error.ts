/**
 * Refund Payment Retry Refused Error (#4695)
 *
 * The source refused to try a refund payment again, and certainly did nothing.
 * An adapter must not raise it for a lost or unclear answer: core lets the
 * operator try again after this error.
 *
 * @module domain/exceptions
 */
export class RefundPaymentRetryRefusedError extends Error {
  constructor(
    public readonly providerRefundId: string,
    /** The source's own words. */
    public readonly providerMessage: string
  ) {
    super(`The source refused to retry the payment of refund ${providerRefundId}: ${providerMessage}`);
    this.name = 'RefundPaymentRetryRefusedError';
    Error.captureStackTrace(this, this.constructor);
  }
}
