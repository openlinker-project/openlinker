/**
 * The source refused to approve a return (#4624): a deterministic answer, such
 * as Shopify refusing a return that is no longer `REQUESTED`. Not retryable.
 *
 * @module libs/core/src/returns/domain/exceptions
 */
export class ReturnAuthorizeRejectedBySourceError extends Error {
  constructor(
    public readonly externalReturnId: string,
    public readonly reason: string
  ) {
    super(`Source refused to approve return ${externalReturnId}: ${reason}`);
    this.name = 'ReturnAuthorizeRejectedBySourceError';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ReturnAuthorizeRejectedBySourceError);
    }
  }
}
