/**
 * BaselinkerNetworkError
 *
 * The call produced no usable answer: DNS, TLS, a timeout, a body over the size
 * cap, or a body that is not what Base sends. Distinct from
 * `BaselinkerApiError`, which means Base answered and refused.
 *
 * @module libs/integrations/baselinker/src/domain/exceptions
 */
export class BaselinkerNetworkError extends Error {
  constructor(
    message: string,
    readonly timedOut: boolean = false,
    readonly originalError?: Error,
  ) {
    super(message);
    this.name = 'BaselinkerNetworkError';
    Error.captureStackTrace(this, this.constructor);
  }
}
