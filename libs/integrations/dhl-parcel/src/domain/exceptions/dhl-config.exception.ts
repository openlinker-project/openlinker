/**
 * DHL Config Exception
 *
 * Thrown when a connection's config or credentials are invalid or missing
 * required fields (no `username`/`password`, a non-7-digit SAP, …). Distinct
 * from the shared `ShippingProviderRejectionException`, which covers
 * per-shipment validation.
 *
 * @module libs/integrations/dhl-parcel/src/domain/exceptions
 */
export class DhlConfigException extends Error {
  constructor(
    message: string,
    public readonly connectionId?: string,
  ) {
    super(message);
    this.name = 'DhlConfigException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, DhlConfigException);
    }
  }
}
