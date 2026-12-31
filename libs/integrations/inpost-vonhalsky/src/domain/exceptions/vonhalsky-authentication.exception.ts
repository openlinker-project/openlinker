/**
 * InPost Von Halsky Authentication Exception
 *
 * InPost rejected the application's keys: the token service refused the client
 * id or secret, or the API refused a token that was just issued. Only an
 * operator can fix it, so this, and only this, moves a connection to
 * `needs_reauth`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyAuthenticationException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VonHalskyAuthenticationException';
    Error.captureStackTrace(this, VonHalskyAuthenticationException);
  }
}
