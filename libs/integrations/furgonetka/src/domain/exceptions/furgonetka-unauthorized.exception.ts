/**
 * Furgonetka Unauthorized Exception
 *
 * Furgonetka rejected the connection's tokens: the access token answered 401
 * after one forced refresh, or the refresh itself was refused (`invalid_grant`
 * - the single-use refresh token was already spent, revoked, or older than its
 * ~3 months). Only re-authorizing the connection fixes it, so the auth-failure
 * classifier maps this, and only this, to `needs_reauth`.
 *
 * Extends the neutral `ShippingProviderAuthException` so host code classifies
 * it without importing this plugin-private type.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
import { ShippingProviderAuthException } from '@openlinker/core/shipping';

export class FurgonetkaUnauthorizedException extends ShippingProviderAuthException {
  constructor(message: string, connectionId?: string) {
    super('furgonetka', message, connectionId);
    this.name = 'FurgonetkaUnauthorizedException';
    Error.captureStackTrace(this, FurgonetkaUnauthorizedException);
  }
}
