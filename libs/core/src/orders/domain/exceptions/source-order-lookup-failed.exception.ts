/**
 * Source Order Lookup Failed Exception
 *
 * Thrown when the source could not be asked about an order (network, auth,
 * 5xx), or when a source without a reference resolver failed to load it
 * (#4458). Kept apart from not-found on purpose: "could not check" must never
 * read as "no such order". Maps to 502.
 *
 * @module libs/core/src/orders/domain/exceptions
 */
export class SourceOrderLookupFailedException extends Error {
  constructor(
    public readonly connectionId: string,
    public readonly reference: string,
    public readonly causeMessage: string
  ) {
    super(`Could not look up order ${reference} on connection ${connectionId}: ${causeMessage}`);
    this.name = 'SourceOrderLookupFailedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SourceOrderLookupFailedException);
    }
  }
}
