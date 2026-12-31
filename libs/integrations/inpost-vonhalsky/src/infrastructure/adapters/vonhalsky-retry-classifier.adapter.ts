/**
 * InPost Von Halsky Retry Classifier
 *
 * Tells the job runner which failures no retry can fix, and which ones only
 * need time.
 *
 * Terminal:
 *   - an ambiguous write: InPost may have applied it, and has no idempotency
 *     key to catch a repeat;
 *   - rejected keys. The runner asks the auth-failure classifier ONLY about a
 *     terminal error, so without this the connection never becomes
 *     `needs_reauth`;
 *   - a missing scope, a wrong organization, an unusable config;
 *   - an offer write that the plugin refused to send;
 *   - every refusal below 500, except 408 and 429.
 *
 * Deferred without spending an attempt: 429 and 503, for `Retry-After` when
 * InPost sent one.
 *
 * Retryable: a network failure, an unreadable answer, 408 and the other 5xx.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { RetryClassifierPort, RetryDeferral } from '@openlinker/core/sync';

import { VonHalskyAmbiguousWriteException } from '../../domain/exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyConfigException } from '../../domain/exceptions/vonhalsky-config.exception';
import { VonHalskyMissingScopeException } from '../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyOfferWriteRefusedException } from '../../domain/exceptions/vonhalsky-offer-write-refused.exception';
import { VonHalskyOrganizationAccessException } from '../../domain/exceptions/vonhalsky-organization-access.exception';
import { findInCauseChain } from '../../domain/policies/vonhalsky-cause-chain.policy';

const RETRYABLE_REFUSALS: ReadonlySet<number> = new Set([408, 429]);

const THROTTLE_DEFERRAL_SECONDS = 60;
const UNAVAILABLE_DEFERRAL_SECONDS = 300;
/** One odd header must not park a job for days. */
const MAX_DEFERRAL_SECONDS = 3_600;

export class VonHalskyRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    return findInCauseChain(cause, isTerminal) !== null;
  }

  getRetryDeferral(cause: unknown): RetryDeferral | null {
    const error = findInCauseChain(cause, isApiException);
    if (error?.statusCode === 429) {
      return {
        delaySeconds: readDelay(error, THROTTLE_DEFERRAL_SECONDS),
        reason: 'InPost Von Halsky rate-limited the request (429)',
      };
    }
    if (error?.statusCode === 503) {
      return {
        delaySeconds: readDelay(error, UNAVAILABLE_DEFERRAL_SECONDS),
        reason: 'InPost Von Halsky unavailable (503)',
      };
    }
    return null;
  }
}

function isApiException(error: unknown): error is VonHalskyApiException {
  return error instanceof VonHalskyApiException;
}

function isTerminal(error: unknown): error is Error {
  return (
    error instanceof VonHalskyAmbiguousWriteException ||
    error instanceof VonHalskyAuthenticationException ||
    error instanceof VonHalskyMissingScopeException ||
    error instanceof VonHalskyOrganizationAccessException ||
    error instanceof VonHalskyConfigException ||
    error instanceof VonHalskyOfferWriteRefusedException ||
    (error instanceof VonHalskyApiException &&
      error.statusCode < 500 &&
      !RETRYABLE_REFUSALS.has(error.statusCode))
  );
}

function readDelay(error: VonHalskyApiException, fallbackSeconds: number): number {
  const asked = error.retryAfterSeconds;
  return asked === null
    ? fallbackSeconds
    : Math.min(Math.max(Math.ceil(asked), 1), MAX_DEFERRAL_SECONDS);
}
