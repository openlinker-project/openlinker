/**
 * DHL Retry Classifier Adapter - unit tests
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import { DhlAmbiguousWriteException } from '../../../domain/exceptions/dhl-ambiguous-write.exception';
import { DhlConfigException } from '../../../domain/exceptions/dhl-config.exception';
import { DhlNetworkException } from '../../../domain/exceptions/dhl-network.exception';
import { DhlUnauthorizedException } from '../../../domain/exceptions/dhl-unauthorized.exception';
import { DhlRetryClassifierAdapter } from '../dhl-retry-classifier.adapter';

describe('DhlRetryClassifierAdapter', () => {
  const adapter = new DhlRetryClassifierAdapter();

  it('should classify an ambiguous write as non-retryable', () => {
    expect(adapter.isNonRetryable(new DhlAmbiguousWriteException('may have reached DHL'))).toBe(true);
  });

  it('should classify a config error as non-retryable', () => {
    expect(adapter.isNonRetryable(new DhlConfigException('no username', 'conn-1'))).toBe(true);
  });

  it('should find an ambiguous write wrapped in another error', () => {
    const wrapped = new Error('job failed', { cause: new DhlAmbiguousWriteException('lost') });
    expect(adapter.isNonRetryable(wrapped)).toBe(true);
  });

  it('should keep a plain network error retryable', () => {
    expect(adapter.isNonRetryable(new DhlNetworkException('timeout'))).toBe(false);
  });

  it('should leave an auth failure to the auth-failure classifier', () => {
    expect(adapter.isNonRetryable(new DhlUnauthorizedException('fault 100'))).toBe(false);
  });

  it('should keep an unrecognised error retryable', () => {
    expect(adapter.isNonRetryable(new Error('boom'))).toBe(false);
    expect(adapter.isNonRetryable(undefined)).toBe(false);
  });
});
