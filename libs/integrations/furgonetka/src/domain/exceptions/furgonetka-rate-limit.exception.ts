/**
 * Furgonetka Rate Limit Exception
 *
 * HTTP 429. None was seen on the sandbox at ~80 req/s and the production limit
 * is undocumented, so the client does not wait inline: the job runner defers
 * the job penalty-free for the `Retry-After` the answer named.
 *
 * @module libs/integrations/furgonetka/src/domain/exceptions
 */
import type { FurgonetkaApiError } from '../types/furgonetka-api.types';
import { FurgonetkaApiException } from './furgonetka-api.exception';

export class FurgonetkaRateLimitException extends FurgonetkaApiException {
  constructor(message: string, retryAfterSeconds: number | null, errors: readonly FurgonetkaApiError[] = []) {
    super(429, errors, message, retryAfterSeconds);
    this.name = 'FurgonetkaRateLimitException';
  }
}
