/**
 * InPost Forbidden Exception (#4459)
 *
 * Thrown when ShipX answers `403` - the token is valid but not allowed to use
 * this resource (e.g. "Access forbidden for this token" on another
 * organization's shipments). A subclass of `InpostUnauthorizedException`, so
 * every caller that already treats it as a non-retryable auth failure keeps
 * doing so; only the re-auth classifier tells it apart, because a fresh token
 * is not the remedy for a missing grant.
 *
 * @module libs/integrations/inpost/src/domain/exceptions
 */
import { InpostUnauthorizedException } from './inpost-unauthorized.exception';

export class InpostForbiddenException extends InpostUnauthorizedException {
  constructor(message: string, connectionId?: string) {
    super(message, connectionId);
    this.name = 'InpostForbiddenException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, InpostForbiddenException);
    }
  }
}
