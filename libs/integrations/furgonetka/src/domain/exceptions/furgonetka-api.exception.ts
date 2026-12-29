/**
 * Furgonetka API Exception
 *
 * A non-2xx answer the client could map to neither an auth problem nor a rate
 * limit: a validation 400 (`errors[]` with `path`, `message`, `details`,
 * `code`), a 404, a 409 such as `terms_and_conditions_not_valid`, or a 5xx on
 * a call that is safe to repeat. `errors` is always a list, normalised from
 * either error shape Furgonetka uses.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
import type { FurgonetkaApiError } from '../types/furgonetka-api.types';

export class FurgonetkaApiException extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errors: readonly FurgonetkaApiError[],
    message: string,
    /** Seconds from a `Retry-After` header, when the answer carried one. */
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'FurgonetkaApiException';
    Error.captureStackTrace(this, this.constructor);
  }

  /** The first error carrying this Furgonetka `code`, if any. */
  findError(code: string): FurgonetkaApiError | undefined {
    return this.errors.find((error) => error.code === code);
  }
}
