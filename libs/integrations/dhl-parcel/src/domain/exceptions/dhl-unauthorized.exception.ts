/**
 * DHL Unauthorized Exception
 *
 * Thrown for SOAP fault 100 ("Nieprawidlowe dane autoryzacyjne"): the API key
 * name or password was rejected. Not retryable.
 *
 * Extends the neutral core `ShippingProviderAuthException` so the HTTP
 * controller classifies it without importing this plugin-private type, and
 * the auth-failure classifier flips the connection to `needs_reauth`.
 *
 * @module libs/integrations/dhl-parcel/src/domain/exceptions
 */
import { ShippingProviderAuthException } from '@openlinker/core/shipping';

export class DhlUnauthorizedException extends ShippingProviderAuthException {
  constructor(message: string, connectionId?: string) {
    super('dhl', message, connectionId);
    this.name = 'DhlUnauthorizedException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, DhlUnauthorizedException);
    }
  }
}
