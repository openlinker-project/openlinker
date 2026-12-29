/**
 * Fakturownia API Error
 *
 * Thrown for a non-2xx answer (`statusCode` set) or a transport failure
 * (`statusCode` null). Core reads `failureMode`, `reason`,
 * `reasonIsOperatorSafe` and `providerTaskRef` structurally:
 *
 *   - 3xx/4xx -> `'rejected'`: Fakturownia answered and created nothing.
 *   - 5xx or no answer -> `'in-doubt'`: a document may exist. The adapter looks
 *     it up by `oid` before letting this reach core.
 *
 * `message` never carries the response body: error bodies can echo buyer data.
 *
 * @module libs/integrations/fakturownia/src/domain/exceptions
 */
export interface FakturowniaApiErrorOptions {
  responseBody?: unknown;
  /** Operator-facing sentence built only from constants and Fakturownia's field names. */
  reason?: string;
  failureMode?: 'rejected' | 'in-doubt';
  providerTaskRef?: string;
  cause?: unknown;
}

export class FakturowniaApiError extends Error {
  readonly failureMode: 'rejected' | 'in-doubt';
  readonly responseBody: unknown;
  readonly reason?: string;
  readonly reasonIsOperatorSafe: boolean;
  readonly providerTaskRef?: string;

  constructor(
    message: string,
    public readonly statusCode: number | null,
    options: FakturowniaApiErrorOptions = {}
  ) {
    super(message, { cause: options.cause });
    this.name = 'FakturowniaApiError';
    this.failureMode =
      options.failureMode ?? (statusCode !== null && statusCode < 500 ? 'rejected' : 'in-doubt');
    this.responseBody = options.responseBody;
    this.reason = options.reason;
    this.reasonIsOperatorSafe = options.reason !== undefined;
    this.providerTaskRef = options.providerTaskRef;
    Error.captureStackTrace(this, this.constructor);
  }
}
