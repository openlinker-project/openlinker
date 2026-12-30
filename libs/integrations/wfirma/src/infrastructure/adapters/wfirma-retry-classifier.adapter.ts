/**
 * wFirma Retry Classifier
 *
 * A refusal is terminal: repeating it gives the same answer. A temporary refusal
 * (limits, maintenance) or no answer may be retried: core never re-sends an
 * in-doubt document, and the adapter looks one up by its key before creating.
 * Errors of other plugins are not ours to judge.
 *
 * @module libs/integrations/wfirma/src/infrastructure/adapters
 * @implements {RetryClassifierPort}
 */
import type { RetryClassifierPort } from '@openlinker/core/sync';
import { WfirmaApiError } from '../../domain/exceptions/wfirma-api.error';
import { WfirmaRefusedError } from '../../domain/exceptions/wfirma-refused.error';

export class WfirmaRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    return (
      cause instanceof WfirmaRefusedError ||
      (cause instanceof WfirmaApiError && cause.isPermanent)
    );
  }
}
