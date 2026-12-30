/**
 * Fakturownia API Error
 *
 * Thrown for a non-2xx answer (`statusCode` set) or a transport failure
 * (`statusCode` null). Core reads `failureMode`, `failureCause`,
 * `reason`, `reasonIsOperatorSafe` and `providerTaskRef` structurally:
 *
 *   - 3xx/4xx -> `'rejected'`: Fakturownia answered and created nothing.
 *   - 5xx or no answer -> `'in-doubt'`: a document may exist. The adapter looks
 *     it up by `oid` before letting this reach core.
 *   - in doubt although Fakturownia answered -> `failureCause` says so, or core
 *     would tell the operator the request timed out.
 *
 * `message` never carries the response body: error bodies can echo buyer data.
 *
 * @module libs/integrations/fakturownia/src/domain/exceptions
 */
import { PROVIDER_ANSWER_INCONCLUSIVE_FAILURE_CAUSE } from '@openlinker/core/invoicing';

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
  readonly failureCause?: typeof PROVIDER_ANSWER_INCONCLUSIVE_FAILURE_CAUSE;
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
    if (this.failureMode === 'in-doubt' && statusCode !== null) {
      this.failureCause = PROVIDER_ANSWER_INCONCLUSIVE_FAILURE_CAUSE;
    }
    this.responseBody = options.responseBody;
    this.reason = options.reason;
    this.reasonIsOperatorSafe = options.reason !== undefined;
    this.providerTaskRef = options.providerTaskRef;
    Error.captureStackTrace(this, this.constructor);
  }
}
