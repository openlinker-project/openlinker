/**
 * ShippingServiceCatalogReader type-guard unit tests (#4497).
 */

import { isShippingServiceCatalogReader } from './shipping-service-catalog-reader.capability';

describe('isShippingServiceCatalogReader', () => {
  it('should return true when the adapter implements listShippingServices', () => {
    expect(
      isShippingServiceCatalogReader({ generateLabel: jest.fn(), listShippingServices: jest.fn() }),
    ).toBe(true);
  });

  it('should return false when the adapter does not implement listShippingServices', () => {
    expect(isShippingServiceCatalogReader({ generateLabel: jest.fn() })).toBe(false);
  });

  it('should return false when the value is not an object', () => {
    expect(isShippingServiceCatalogReader(null)).toBe(false);
    expect(isShippingServiceCatalogReader(undefined)).toBe(false);
    expect(isShippingServiceCatalogReader('adapter')).toBe(false);
  });
});
