/**
 * Furgonetka Network Exception
 *
 * The request did not get an answer: DNS, TLS, connection reset or the
 * client's own timeout. Transient, so the job layer retries it - except the
 * `FurgonetkaAmbiguousWriteException` subclass.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
export class FurgonetkaNetworkException extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'FurgonetkaNetworkException';
    Error.captureStackTrace(this, this.constructor);
  }
}
