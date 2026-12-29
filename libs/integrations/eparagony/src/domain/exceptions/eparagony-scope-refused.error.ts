/**
 * EparagonyScopeRefusedError
 *
 * The token endpoint refused a requested OAuth scope: `400
 * {"error":"invalid_scope","scope":"<name>"}`. The body names only the FIRST
 * refused scope in request order, so the connection tester drops it and asks
 * again to name the rest (#4459).
 *
 * A subclass of {@link EparagonyApiError} so every existing classifier treats it
 * exactly as before: a `400`, never an auth rejection, so it does not flag the
 * connection `needs_reauth` - the remedy is granting the scope, not new
 * credentials.
 *
 * @module libs/integrations/eparagony/src/domain/exceptions
 */
import { EparagonyApiError } from './eparagony-api.error';

export class EparagonyScopeRefusedError extends EparagonyApiError {
  constructor(
    message: string,
    /** The refused scope, as the vendor named it; validated to `[a-z_]` by the client. */
    readonly scope: string,
  ) {
    super(message, 400, null);
    this.name = 'EparagonyScopeRefusedError';
  }
}
