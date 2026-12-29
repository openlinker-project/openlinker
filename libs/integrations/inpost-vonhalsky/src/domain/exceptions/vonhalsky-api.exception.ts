/**
 * InPost Von Halsky API Exception
 *
 * InPost answered with a status that is neither a login problem nor a missing
 * right: a refused request, an unknown id, a throttle, or a server error on a
 * call that is safe to repeat. The retry classifier decides by `statusCode`.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/exceptions
 */
import type { VonHalskyErrorDetail } from '../types/vonhalsky-api.types';

export interface VonHalskyApiExceptionDetails {
  readonly errorCode?: string | null;
  readonly details?: readonly VonHalskyErrorDetail[];
  /** Seconds from `Retry-After`, when the answer carried one. */
  readonly retryAfterSeconds?: number | null;
}

export class VonHalskyApiException extends Error {
  readonly errorCode: string | null;
  /** InPost's own words, unmasked. Do not log them. */
  readonly details: readonly VonHalskyErrorDetail[];
  readonly retryAfterSeconds: number | null;

  constructor(
    public readonly statusCode: number,
    message: string,
    extra: VonHalskyApiExceptionDetails = {},
  ) {
    super(message);
    this.name = 'VonHalskyApiException';
    this.errorCode = extra.errorCode ?? null;
    this.details = extra.details ?? [];
    this.retryAfterSeconds = extra.retryAfterSeconds ?? null;
    Error.captureStackTrace(this, this.constructor);
  }
}
