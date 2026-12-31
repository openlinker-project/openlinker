/**
 * Fakturownia Retry Classifier
 *
 * A refusal is terminal: repeating it gives the same answer. Everything else
 * (429, 5xx, no answer) may be retried, which is safe even for a create: `oid`
 * makes a second document impossible, and core never re-sends an in-doubt one.
 * Errors of other plugins are not ours to judge.
 *
 * @module libs/integrations/fakturownia/src/infrastructure/adapters
 * @implements {RetryClassifierPort}
 */
import type { RetryClassifierPort } from '@openlinker/core/sync';
import { FakturowniaApiError } from '../../domain/exceptions/fakturownia-api.error';
import { FakturowniaRefusedError } from '../../domain/exceptions/fakturownia-refused.error';

const RETRYABLE_CLIENT_STATUSES: readonly number[] = [408, 429];

export class FakturowniaRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    if (cause instanceof FakturowniaRefusedError) return true;
    return (
      cause instanceof FakturowniaApiError &&
      cause.statusCode !== null &&
      cause.statusCode >= 300 &&
      cause.statusCode < 500 &&
      !RETRYABLE_CLIENT_STATUSES.includes(cause.statusCode)
    );
  }
}
