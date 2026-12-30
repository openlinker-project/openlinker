import { BaselinkerApiError } from '../../../domain/exceptions/baselinker-api.error';
import { BaselinkerConfigException } from '../../../domain/exceptions/baselinker-config.exception';
import { BaselinkerNetworkError } from '../../../domain/exceptions/baselinker-network.error';
import { BaselinkerNotMappedException } from '../../../domain/exceptions/baselinker-not-mapped.exception';
import { BaselinkerNotSupportedException } from '../../../domain/exceptions/baselinker-not-supported.exception';
import { BaselinkerAuthFailureClassifierAdapter } from '../baselinker-auth-failure-classifier.adapter';
import { BaselinkerRetryClassifierAdapter } from '../baselinker-retry-classifier.adapter';

const refused = (code?: string, status = 200, detail?: string): BaselinkerApiError =>
  new BaselinkerApiError('getInventories', status, code, detail);

describe('Base failure classification', () => {
  const retry = new BaselinkerRetryClassifierAdapter();
  const auth = new BaselinkerAuthFailureClassifierAdapter();

  it.each([
    ['a rejected token', refused('ERROR_BAD_TOKEN')],
    ['a blocked account', refused('ERROR_USER_ACCOUNT_BLOCKED')],
    ['an unknown catalogue', refused('ERROR_STORAGE_ID')],
    ['a broken config', new BaselinkerConfigException('c', 'x')],
    ['an unsupported method', new BaselinkerNotSupportedException('x')],
    ['a missing mapping', new BaselinkerNotMappedException('p', 'c')],
  ])('should not retry %s', (_case, error) => {
    expect(retry.isNonRetryable(error)).toBe(true);
    expect(retry.getRetryDeferral(error)).toBeNull();
  });

  it.each([
    ['a network failure', new BaselinkerNetworkError('x')],
    ['a code this build does not know', refused('ERROR_SOMETHING_NEW')],
    ['a bare HTTP error', refused(undefined, 502)],
  ])('should retry %s', (_case, error) => {
    expect(retry.isNonRetryable(error)).toBe(false);
    expect(retry.getRetryDeferral(error)).toBeNull();
  });

  it.each([
    refused('ERROR_TOKEN_BLOCKED'),
    refused('ERROR_TOO_MANY_REQUESTS'),
    refused('ERROR_X', 200, 'Query limit exceeded, token blocked until 12:00'),
    refused(undefined, 429),
  ])('should wait out an exceeded request limit without spending an attempt (%s)', (error) => {
    expect(retry.isNonRetryable(error)).toBe(false);
    expect(retry.getRetryDeferral(error)?.delaySeconds).toBe(60);
    expect(auth.isCredentialRejected(error)).toBe(false);
  });

  it('should tell the operator what to do about a blocked account in the job error', () => {
    const { message } = refused(
      'ERROR_USER_ACCOUNT_BLOCKED',
      200,
      'The account related to provided token is blocked',
    );

    expect(message).toMatch(/^Base has blocked this account\. Unblock it in the Base panel\./);
    expect(message).toContain('ERROR_USER_ACCOUNT_BLOCKED');
  });

  it('should wait longer while Base is unavailable', () => {
    expect(retry.getRetryDeferral(refused(undefined, 503))?.delaySeconds).toBe(300);
  });

  it('should ask for a new token only when Base refused the token', () => {
    expect(auth.isCredentialRejected(refused('ERROR_BAD_TOKEN'))).toBe(true);
    expect(auth.isCredentialRejected(refused('ERROR_USER_ACCOUNT_BLOCKED'))).toBe(false);
    expect(auth.isCredentialRejected(refused('ERROR_STORAGE_ID'))).toBe(false);
    expect(auth.isCredentialRejected(new Error('x'))).toBe(false);
  });
});
