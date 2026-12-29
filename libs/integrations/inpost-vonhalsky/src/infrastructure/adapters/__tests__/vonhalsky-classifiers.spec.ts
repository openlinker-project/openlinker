/**
 * InPost Von Halsky Classifiers - unit tests
 *
 * Every error goes through BOTH classifiers. The runner asks about rejected
 * keys only when the retry classifier calls the error terminal, so the two
 * answers belong in one table.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters/__tests__
 */
import { VonHalskyAmbiguousWriteException } from '../../../domain/exceptions/vonhalsky-ambiguous-write.exception';
import { VonHalskyApiException } from '../../../domain/exceptions/vonhalsky-api.exception';
import { VonHalskyAuthenticationException } from '../../../domain/exceptions/vonhalsky-authentication.exception';
import { VonHalskyConfigException } from '../../../domain/exceptions/vonhalsky-config.exception';
import { VonHalskyMissingScopeException } from '../../../domain/exceptions/vonhalsky-missing-scope.exception';
import { VonHalskyNetworkException } from '../../../domain/exceptions/vonhalsky-network.exception';
import { VonHalskyOrganizationAccessException } from '../../../domain/exceptions/vonhalsky-organization-access.exception';
import { VonHalskyUnreadableAnswerException } from '../../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import { VonHalskyAuthFailureClassifierAdapter } from '../vonhalsky-auth-failure-classifier.adapter';
import { VonHalskyRetryClassifierAdapter } from '../vonhalsky-retry-classifier.adapter';

const retry = new VonHalskyRetryClassifierAdapter();
const auth = new VonHalskyAuthFailureClassifierAdapter();
const api = (status: number, retryAfterSeconds: number | null = null): VonHalskyApiException =>
  new VonHalskyApiException(status, 'x', { retryAfterSeconds });

const cases: Array<[string, unknown, { terminal: boolean; lostLogin: boolean; waits: number | null }]> = [
  ['rejected keys', new VonHalskyAuthenticationException('x'), { terminal: true, lostLogin: true, waits: null }],
  ['a missing scope', new VonHalskyMissingScopeException('x', 'api:orders:read'), { terminal: true, lostLogin: false, waits: null }],
  ['a wrong organization', new VonHalskyOrganizationAccessException('id'), { terminal: true, lostLogin: false, waits: null }],
  ['a bad config', new VonHalskyConfigException('x'), { terminal: true, lostLogin: false, waits: null }],
  ['an ambiguous write', new VonHalskyAmbiguousWriteException('x', 503), { terminal: true, lostLogin: false, waits: null }],
  ['HTTP 302', api(302), { terminal: true, lostLogin: false, waits: null }],
  ['HTTP 400', api(400), { terminal: true, lostLogin: false, waits: null }],
  ['HTTP 404', api(404), { terminal: true, lostLogin: false, waits: null }],
  ['HTTP 408', api(408), { terminal: false, lostLogin: false, waits: null }],
  ['HTTP 429', api(429), { terminal: false, lostLogin: false, waits: 60 }],
  ['HTTP 429 with Retry-After', api(429, 12.2), { terminal: false, lostLogin: false, waits: 13 }],
  ['HTTP 429 with a zero wait', api(429, 0), { terminal: false, lostLogin: false, waits: 1 }],
  ['HTTP 429 with an absurd wait', api(429, 9_999_999), { terminal: false, lostLogin: false, waits: 3_600 }],
  ['HTTP 500', api(500), { terminal: false, lostLogin: false, waits: null }],
  ['HTTP 503', api(503), { terminal: false, lostLogin: false, waits: 300 }],
  ['no answer', new VonHalskyNetworkException('x'), { terminal: false, lostLogin: false, waits: null }],
  ['an unreadable answer', new VonHalskyUnreadableAnswerException('x'), { terminal: false, lostLogin: false, waits: null }],
  ["another plugin's error", new Error('x'), { terminal: false, lostLogin: false, waits: null }],
  ['a value that is not an error', 'x', { terminal: false, lostLogin: false, waits: null }],
];

describe('Von Halsky classifiers', () => {
  it.each(cases)('should judge %s', (_name, error, expected) => {
    expect({
      terminal: retry.isNonRetryable(error),
      lostLogin: auth.isCredentialRejected(error),
      waits: retry.getRetryDeferral(error)?.delaySeconds ?? null,
    }).toEqual(expected);
  });

  it.each(cases)('should judge %s the same when an adapter wrapped it', (_name, error, expected) => {
    const wrapped = new Error('adapter', { cause: error });
    expect(retry.isNonRetryable(wrapped)).toBe(expected.terminal);
    expect(auth.isCredentialRejected(wrapped)).toBe(expected.lostLogin);
  });
});
