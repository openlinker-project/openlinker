/**
 * DHL Auth Failure Classifier - unit tests
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/adapters/__tests__
 */
import { DhlNetworkException } from '../../../domain/exceptions/dhl-network.exception';
import { toDhlFaultException } from '../../../domain/exceptions/dhl-soap-fault.exception';
import { DhlUnauthorizedException } from '../../../domain/exceptions/dhl-unauthorized.exception';
import { DhlAuthFailureClassifierAdapter } from '../dhl-auth-failure-classifier.adapter';

describe('DhlAuthFailureClassifierAdapter', () => {
  const classifier = new DhlAuthFailureClassifierAdapter();

  it('should treat fault 100 as a rejected credential', () => {
    expect(classifier.isCredentialRejected(new DhlUnauthorizedException('fault 100'))).toBe(true);
  });

  it('should not treat business faults or transport errors as credential problems', () => {
    expect(classifier.isCredentialRejected(toDhlFaultException('106', 'validation'))).toBe(false);
    expect(classifier.isCredentialRejected(new DhlNetworkException('down'))).toBe(false);
    expect(classifier.isCredentialRejected(new Error('x'))).toBe(false);
  });
});
