/**
 * InPost Von Halsky Network Exception
 *
 * The request got no answer: DNS, TLS, a reset connection or the client's own
 * timeout. Transient, so the job runner retries it, except for the
 * `VonHalskyAmbiguousWriteException` subclass.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
export class VonHalskyNetworkException extends Error {
  constructor(
    message: string,
    public readonly timedOut: boolean = false,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'VonHalskyNetworkException';
    Error.captureStackTrace(this, this.constructor);
  }
}
