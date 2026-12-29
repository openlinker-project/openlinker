/**
 * Furgonetka Retry Classifier
 *
 * Tells the job runner which Furgonetka failures are deterministic and which
 * are throttles to defer without spending an attempt.
 *
 * Terminal:
 *   - `FurgonetkaAmbiguousWriteException` - a create or order that may have
 *     committed (orders are paid from the account balance); re-sending could
 *     buy a second label;
 *   - `FurgonetkaConfigException` and `FurgonetkaCompanyMismatchException` -
 *     the connection settings must change first;
 *   - `FurgonetkaApiException` with a 4xx other than 408 / 429 - a validation
 *     refusal, an unknown package, terms not accepted (409).
 *
 * Deferred, penalty-free: 429 and 503, for the `Retry-After` the answer named.
 *
 * Left retryable: network failures, 5xx on idempotent calls, and
 * `FurgonetkaUnauthorizedException`, which the auth-failure classifier turns
 * into `needs_reauth` (answering it here would pre-empt that path).
 *
 * The registry asks every classifier about every failure, so only
 * Furgonetka's own exceptions are recognised, down a short `cause` chain.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/adapters
 */
import type { RetryClassifierPort, RetryDeferral } from '@openlinker/core/sync';

import { FurgonetkaAmbiguousWriteException } from '../../domain/exceptions/furgonetka-ambiguous-write.exception';
import { FurgonetkaApiException } from '../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaConfigException } from '../../domain/exceptions/furgonetka-config.exception';

const RETRYABLE_CLIENT_ERRORS: ReadonlySet<number> = new Set([408, 429]);
const RATE_LIMIT_DEFERRAL_SECONDS = 60;
const UNAVAILABLE_DEFERRAL_SECONDS = 300;
/** A server-supplied wait is honoured but bounded, so one odd header cannot park a job for hours. */
const MAX_RETRY_AFTER_SECONDS = 600;
const MAX_CAUSE_DEPTH = 5;

export class FurgonetkaRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    return firstInCauseChain(cause, terminalityOf) ?? false;
  }

  getRetryDeferral(cause: unknown): RetryDeferral | null {
    return firstInCauseChain(cause, deferralFor);
  }
}

function firstInCauseChain<T>(cause: unknown, pick: (error: unknown) => T | null): T | null {
  let current: unknown = cause;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    const answer = pick(current);
    if (answer !== null) {
      return answer;
    }
    if (!(current instanceof Error)) {
      return null;
    }
    current = current.cause;
  }
  return null;
}

function terminalityOf(cause: unknown): boolean | null {
  if (
    cause instanceof FurgonetkaAmbiguousWriteException ||
    cause instanceof FurgonetkaConfigException ||
    cause instanceof FurgonetkaCompanyMismatchException
  ) {
    return true;
  }
  if (cause instanceof FurgonetkaApiException) {
    return cause.statusCode >= 400 && cause.statusCode < 500 && !RETRYABLE_CLIENT_ERRORS.has(cause.statusCode);
  }
  return null;
}

function deferralFor(cause: unknown): RetryDeferral | null {
  if (!(cause instanceof FurgonetkaApiException)) {
    return null;
  }
  if (cause.statusCode === 429) {
    return {
      delaySeconds: honouredRetryAfter(cause, RATE_LIMIT_DEFERRAL_SECONDS),
      reason: 'Furgonetka rate-limited the request (429)',
    };
  }
  if (cause.statusCode === 503) {
    return {
      delaySeconds: honouredRetryAfter(cause, UNAVAILABLE_DEFERRAL_SECONDS),
      reason: 'Furgonetka unavailable (503)',
    };
  }
  return null;
}

function honouredRetryAfter(error: FurgonetkaApiException, fallbackSeconds: number): number {
  const asked = error.retryAfterSeconds;
  return asked === null ? fallbackSeconds : Math.min(Math.max(Math.ceil(asked), 1), MAX_RETRY_AFTER_SECONDS);
}
