/**
 * Furgonetka retry + auth-failure classifiers - unit tests
 */
import { AuthFailureClassifierRegistryService, RetryClassifierRegistryService } from '@openlinker/core/sync';

import { FURGONETKA_ADAPTER_KEY } from '../../../furgonetka.constants';
import { FurgonetkaAmbiguousWriteException } from '../../../domain/exceptions/furgonetka-ambiguous-write.exception';
import { FurgonetkaApiException } from '../../../domain/exceptions/furgonetka-api.exception';
import { FurgonetkaCompanyMismatchException } from '../../../domain/exceptions/furgonetka-company-mismatch.exception';
import { FurgonetkaConfigException } from '../../../domain/exceptions/furgonetka-config.exception';
import { FurgonetkaNetworkException } from '../../../domain/exceptions/furgonetka-network.exception';
import { FurgonetkaRateLimitException } from '../../../domain/exceptions/furgonetka-rate-limit.exception';
import { FurgonetkaUnauthorizedException } from '../../../domain/exceptions/furgonetka-unauthorized.exception';
import { FurgonetkaAuthFailureClassifierAdapter } from '../furgonetka-auth-failure-classifier.adapter';
import { FurgonetkaRetryClassifierAdapter } from '../furgonetka-retry-classifier.adapter';

const api = (status: number, retryAfter: number | null = null): FurgonetkaApiException =>
  new FurgonetkaApiException(status, [], `HTTP ${status}`, retryAfter);

describe('FurgonetkaRetryClassifierAdapter', () => {
  const classifier = new FurgonetkaRetryClassifierAdapter();

  it.each([
    ['an ambiguous write', new FurgonetkaAmbiguousWriteException('x', 'POST', '/packages', 502)],
    ['a config error', new FurgonetkaConfigException('x')],
    ['a company mismatch', new FurgonetkaCompanyMismatchException(1)],
    ['a rejected token', new FurgonetkaUnauthorizedException('x')],
    ['a validation 400', api(400)],
    ['terms not accepted (409)', api(409)],
    ['an unknown package (404)', api(404)],
  ])('should make %s terminal', (_label, error) => {
    expect(classifier.isNonRetryable(error)).toBe(true);
  });

  it.each([
    ['a network failure', new FurgonetkaNetworkException('x')],
    ['a 5xx on a read', api(500)],
    ['a 429', new FurgonetkaRateLimitException('x', 5)],
    ['a 408', api(408)],
    ['a foreign error', new Error('x')],
  ])('should leave %s retryable', (_label, error) => {
    expect(classifier.isNonRetryable(error)).toBe(false);
  });

  it('should find a Furgonetka error down the cause chain', () => {
    const wrapped = new Error('job failed', { cause: new FurgonetkaAmbiguousWriteException('x', 'PUT', '/c', null) });
    expect(classifier.isNonRetryable(wrapped)).toBe(true);
  });

  it('should defer a 429 for the Retry-After it named, bounded', () => {
    expect(classifier.getRetryDeferral(new FurgonetkaRateLimitException('x', 17))?.delaySeconds).toBe(17);
    expect(classifier.getRetryDeferral(new FurgonetkaRateLimitException('x', 99_999))?.delaySeconds).toBe(600);
    expect(classifier.getRetryDeferral(new FurgonetkaRateLimitException('x', null))?.delaySeconds).toBe(60);
  });

  it('should defer a 503 and nothing else', () => {
    expect(classifier.getRetryDeferral(api(503, 30))?.delaySeconds).toBe(30);
    expect(classifier.getRetryDeferral(api(503))?.delaySeconds).toBe(300);
    expect(classifier.getRetryDeferral(api(500))).toBeNull();
    expect(classifier.getRetryDeferral(new FurgonetkaNetworkException('x'))).toBeNull();
  });
});

describe('FurgonetkaAuthFailureClassifierAdapter', () => {
  const classifier = new FurgonetkaAuthFailureClassifierAdapter();

  it('should flag only a rejected token for re-authorization', () => {
    expect(classifier.isCredentialRejected(new FurgonetkaUnauthorizedException('x'))).toBe(true);
    expect(classifier.isCredentialRejected(new FurgonetkaCompanyMismatchException(1))).toBe(false);
    expect(classifier.isCredentialRejected(api(401))).toBe(false);
    expect(classifier.isCredentialRejected(new Error('x'))).toBe(false);
  });

  it('should find a rejected token down the cause chain', () => {
    const wrapped = new Error('job failed', { cause: new FurgonetkaUnauthorizedException('x') });
    expect(classifier.isCredentialRejected(wrapped)).toBe(true);
  });
});

/**
 * The job runner asks the auth-failure registry only about an error the retry
 * registry calls non-retryable, so the pair decides `needs_reauth` together.
 */
describe('Furgonetka classifiers together', () => {
  const retry = new RetryClassifierRegistryService();
  retry.register(FURGONETKA_ADAPTER_KEY, new FurgonetkaRetryClassifierAdapter());
  const authFailure = new AuthFailureClassifierRegistryService();
  authFailure.register(FURGONETKA_ADAPTER_KEY, new FurgonetkaAuthFailureClassifierAdapter());

  const outcome = (error: unknown): { dies: boolean; needsReauth: boolean } => {
    const dies = retry.isNonRetryable(error);
    return { dies, needsReauth: dies && authFailure.isCredentialRejected(error) };
  };

  it.each([
    ['a rejected token', new FurgonetkaUnauthorizedException('x'), { dies: true, needsReauth: true }],
    [
      'a wrapped rejected token',
      new Error('job failed', { cause: new FurgonetkaUnauthorizedException('x') }),
      { dies: true, needsReauth: true },
    ],
    ['a company mismatch', new FurgonetkaCompanyMismatchException(1), { dies: true, needsReauth: false }],
    ['a validation 400', api(400), { dies: true, needsReauth: false }],
    ['a network failure', new FurgonetkaNetworkException('x'), { dies: false, needsReauth: false }],
    ['a 429', new FurgonetkaRateLimitException('x', 5), { dies: false, needsReauth: false }],
    ['a 503', api(503), { dies: false, needsReauth: false }],
    ['a 500', api(500), { dies: false, needsReauth: false }],
  ])('should classify %s', (_label, error, expected) => {
    expect(outcome(error)).toEqual(expected);
  });
});
