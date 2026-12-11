/**
 * Source Order Not Found Exception
 *
 * Thrown when the source positively knows no order for the reference an
 * operator pasted (#4458). Maps to 404.
 *
 * @module libs/core/src/orders/domain/exceptions
 */
export class SourceOrderNotFoundException extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly reference: string
  ) {
    super(`No order found for reference ${reference} on connection ${connectionId}`);
    this.name = 'SourceOrderNotFoundException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SourceOrderNotFoundException);
    }
  }
}
