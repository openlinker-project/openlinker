/**
 * DHL Network Exception
 *
 * Thrown for transient DHL24 failures - transport errors, timeouts, `5xx`
 * without a SOAP fault, `429` - after the client's retry budget. A lost
 * non-idempotent call (`createShipments`, `deleteShipments`) is the
 * `DhlAmbiguousWriteException` subclass, which the retry classifier makes
 * terminal at the job level.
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
