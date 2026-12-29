/**
 * Order label — unit spec (#3584)
 *
 * @module libs/core/src/orders/domain
 */
import { REDACTED_PLACEHOLDER } from './order-address-redaction';
import { redactAddress } from './order-address-redaction';
import { readOrderLabel, readShipTo } from './order-label';

describe('readOrderLabel', () => {
  it('should read the order number and the billing name', () => {
    expect(
      readOrderLabel({
        orderNumber: 'ALG-1',
        billingAddress: { firstName: 'Anna', lastName: 'Kowalska' },
        shippingAddress: { firstName: 'Jan', lastName: 'Nowak' },
      })
    ).toEqual({ orderNumber: 'ALG-1', buyerName: 'Anna Kowalska' });
  });

  it('should fall back to the shipping name when there is no billing name', () => {
    expect(readOrderLabel({ shippingAddress: { firstName: 'Jan', lastName: 'Nowak' } })).toEqual({
      orderNumber: null,
      buyerName: 'Jan Nowak',
    });
  });

  it('should read a redacted name as absent rather than the sentinel', () => {
    expect(
      readOrderLabel({
        billingAddress: { firstName: REDACTED_PLACEHOLDER, lastName: REDACTED_PLACEHOLDER },
      }).buyerName
    ).toBeNull();
  });

  it('should answer nothing for a snapshot that is not an object', () => {
    expect(readOrderLabel(null)).toEqual({ orderNumber: null, buyerName: null });
  });
});

describe('readShipTo', () => {
  it('should read the shipping name and city', () => {
    expect(
      readShipTo({ shippingAddress: { firstName: 'Norbert', lastName: 'Kulus', city: 'Gietrzwałd' } })
    ).toEqual({ name: 'Norbert Kulus', city: 'Gietrzwałd' });
  });

  it('should fall back to the company when the address carries no person', () => {
    expect(readShipTo({ shippingAddress: { company: 'Acme sp. z o.o.', city: 'Kraków' } })).toEqual({
      name: 'Acme sp. z o.o.',
      city: 'Kraków',
    });
  });

  it('should read a redacted (OL_STORE_PII=false) address as nulls, not the sentinel', () => {
    const shippingAddress = redactAddress({ address1: 'x', city: 'Kraków', postalCode: '30-001', country: 'PL' });
    expect(readShipTo({ shippingAddress })).toEqual({ name: null, city: null });
  });

  it('should answer nulls when there is no shipping address', () => {
    expect(readShipTo({ orderNumber: 'X' })).toEqual({ name: null, city: null });
    expect(readShipTo(undefined)).toEqual({ name: null, city: null });
  });
});
