/**
 * OrderReferenceResolver capability guard tests (#4458)
 *
 * @module libs/core/src/orders/domain/ports/capabilities/__tests__
 */
import { isOrderReferenceResolver } from '../order-reference-resolver.capability';

describe('isOrderReferenceResolver', () => {
  it('should return true when resolveExternalOrderId is a function', () => {
    expect(isOrderReferenceResolver({ resolveExternalOrderId: jest.fn() })).toBe(true);
  });

  it('should return false when resolveExternalOrderId is absent', () => {
    expect(isOrderReferenceResolver({ getOrder: jest.fn() })).toBe(false);
  });

  it('should return false when resolveExternalOrderId is not a function', () => {
    expect(isOrderReferenceResolver({ resolveExternalOrderId: 'x' })).toBe(false);
  });
});
