/**
 * Base Retry Classifier Adapter
 *
 * Non-retryable: an unusable config, a method Base does not offer here, a missing
 * mapping, and the refusals Base will repeat (a bad token, a blocked account, an
 * unknown catalogue).
 *
 * Deferred without spending an attempt: an exceeded request limit (60 s) and an
 * unavailable Base (300 s). The limit is shared with every other integration on the
 * account, so it is not this job's fault. Base names no wait in a form this build
 * knows, so the delays are ours.
 *
 * Everything else is retried on the ordinary ladder.
 *
 * @module libs/integrations/baselinker/src/infrastructure/adapters
 * @implements {RetryClassifierPort}
 */
import type { RetryClassifierPort, RetryDeferral } from '@openlinker/core/sync';

import { BaselinkerApiError } from '../../domain/exceptions/baselinker-api.error';
import { BaselinkerConfigException } from '../../domain/exceptions/baselinker-config.exception';
import { BaselinkerNotMappedException } from '../../domain/exceptions/baselinker-not-mapped.exception';
import { BaselinkerNotSupportedException } from '../../domain/exceptions/baselinker-not-supported.exception';

const THROTTLE_DEFERRAL_SECONDS = 60;
const UNAVAILABLE_DEFERRAL_SECONDS = 300;

export class BaselinkerRetryClassifierAdapter implements RetryClassifierPort {
  isNonRetryable(cause: unknown): boolean {
    return (
      cause instanceof BaselinkerConfigException ||
      cause instanceof BaselinkerNotSupportedException ||
      cause instanceof BaselinkerNotMappedException ||
      (cause instanceof BaselinkerApiError && cause.isDeterministic())
    );
  }

  getRetryDeferral(cause: unknown): RetryDeferral | null {
    if (!(cause instanceof BaselinkerApiError)) {
      return null;
    }
    if (cause.isThrottled()) {
      return { delaySeconds: THROTTLE_DEFERRAL_SECONDS, reason: 'Base request limit exceeded' };
    }
    return cause.isUnavailable()
      ? { delaySeconds: UNAVAILABLE_DEFERRAL_SECONDS, reason: 'Base unavailable (503)' }
      : null;
  }
}
