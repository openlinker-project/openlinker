/**
 * Erli Missing Scope Exception
 *
 * Thrown when Erli answers `403` with `errorCode: "SAI-12"`: the API key works
 * but was created without the scope this request needs (key scopes exist since
 * 2026-10-12, see the Shop API CHANGELOG). The scope name comes from the
 * `WWW-Authenticate: Bearer scope="<scope>"` header when Erli sends one.
 *
 * Deliberately NOT an `ErliAuthenticationException`: the remedy is to add the
 * scope to the key in the Erli panel, not to re-enter the key, so the auth
 * failure classifier must not flip the connection to `needs_reauth` (#4459).
 * A 403 without `SAI-12` (e.g. a key disabled after 90 days unused) stays on
 * the auth path. Non-retryable: a retry hits the same missing scope.
 *
 * @module libs/integrations/erli/src/domain/exceptions
 */
import { missingPermissionErrorText } from '@openlinker/core/integrations';

export class ErliMissingScopeException extends Error {
  constructor(
    message: string,
    /** The scope Erli named (`product`, `order:read`...), when it named one. */
    public readonly scope?: string,
    public readonly statusCode?: number,
    public readonly url?: string,
  ) {
    // Leads with core's form so the Health tab names the scope (#4459).
    super(scope === undefined ? message : missingPermissionErrorText({ label: scope, code: scope }, message));
    this.name = 'ErliMissingScopeException';
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ErliMissingScopeException);
    }
  }
}
