/**
 * DHL Retry Classifier Adapter
 *
 * Implements `RetryClassifierPort` (#581) for DHL's own exceptions. Without
 * it every DHL failure is retryable at the job level, including a
 * `createShipments` the client already refused to re-send.
 *
 * Non-retryable:
 *   - `DhlAmbiguousWriteException` - a non-idempotent call lost on transport
 *     that may have reached DHL. Re-running the job could buy a second label.
 *   - `DhlConfigException` - the connection's config or credentials are
 *     missing or malformed; only an operator edit changes that.
 *
 * Left retryable on purpose: any other `DhlNetworkException` (transient),
 * `DhlUnauthorizedException` (owned by `DhlAuthFailureClassifierAdapter`,
 * which flips the connection to `needs_reauth`), and anything unrecognised.
 *
 * The `cause` chain is walked because the job layer wraps handler errors.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters
 * @implements {RetryClassifierPort}
 */
import type { RetryClassifierPort } from '@openlinker/core/sync';
import { DhlAmbiguousWriteException } from '../../domain/exceptions/dhl-ambiguous-write.exception';
import { DhlConfigException } from '../../domain/exceptions/dhl-config.exception';

const MAX_CAUSE_DEPTH = 5;

export class DhlRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    let current: unknown = cause;
    for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
      if (current instanceof DhlAmbiguousWriteException || current instanceof DhlConfigException) {
        return true;
      }
      current = current.cause;
    }
    return false;
  }
}
