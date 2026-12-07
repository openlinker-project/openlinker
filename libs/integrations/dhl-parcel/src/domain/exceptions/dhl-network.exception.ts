/**
 * DHL Network Exception
 *
 * Thrown for transient DHL24 failures - transport errors, timeouts, `5xx`
 * without a SOAP fault, `429` - after the client's retry budget. Also thrown
 * for an indeterminate CREATE: `createShipments` is never retried (DHL does
 * not deduplicate on `reference`), so a lost response surfaces here and the
 * dispatch retry adopts the orphan through `findShipmentByReference`.
 *
 * @module libs/integrations/dhl-parcel/src/domain/exceptions
 */
export class DhlNetworkException extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'DhlNetworkException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, DhlNetworkException);
    }
  }
}
