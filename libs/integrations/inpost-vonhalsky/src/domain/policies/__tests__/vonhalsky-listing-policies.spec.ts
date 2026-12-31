/**
 * InPost Von Halsky listing policies - unit tests
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies/__tests__
 */
import { isSameVonHalskyEan } from '../vonhalsky-ean.policy';
import { readSkuFromVonHalskyExternalId } from '../vonhalsky-external-id.policy';
import { toVonHalskyAddress, toVonHalskyGpsr } from '../vonhalsky-gpsr.policy';
import {
  checkVonHalskyDescription,
  isPublicVonHalskyImageUrl,
  toVonHalskyTaxRate,
} from '../vonhalsky-listing-rules.policy';

describe('listing rules', () => {
  it('should count the description without the spaces around it', () => {
    expect(checkVonHalskyDescription('a'.repeat(100))).toBeNull();
    expect(checkVonHalskyDescription(`${'a'.repeat(99)}   `)).toMatchObject({ code: 'DESCRIPTION_TOO_SHORT' });
    expect(checkVonHalskyDescription('a'.repeat(100_001))).toMatchObject({ code: 'DESCRIPTION_TOO_LONG' });
  });

  it.each([
    ['23', '23%'],
    ['0', '0%'],
    ['5.5', '5.5%'],
    ['zw', null],
    ['np', null],
    ['', null],
    ['123', null],
  ])('should write the tax rate "%s" as %s', (rate, expected) => {
    expect(toVonHalskyTaxRate(rate)).toBe(expected);
  });

  it.each([
    ['https://shop.example.com/a.jpg', true],
    ['http://shop.example.com/a.jpg', false],
    ['https://localhost/a.jpg', false],
    ['https://10.0.0.5/a.jpg', false],
    ['https://[::1]/a.jpg', false],
    ['https://shop.internal/a.jpg', false],
    ['https://user:pass@shop.example.com/a.jpg', false],
    ['/a.jpg', false],
  ])('should say whether InPost can download %s: %s', (url, expected) => {
    expect(isPublicVonHalskyImageUrl(url)).toBe(expected);
  });
});

describe('externalId and EAN', () => {
  it('should not show an OpenLinker variant id as a SKU', () => {
    expect(readSkuFromVonHalskyExternalId('ol_variant_0123456789abcdef0123456789abcdef')).toBeNull();
    expect(readSkuFromVonHalskyExternalId('SHOE-42')).toBe('SHOE-42');
    expect(readSkuFromVonHalskyExternalId(null)).toBeNull();
  });

  it('should ignore the leading zeros of a GTIN', () => {
    expect(isSameVonHalskyEan('05904959447006', '5904959447006')).toBe(true);
    expect(isSameVonHalskyEan('5904959447006', '5904959447007')).toBe(false);
  });
});

describe('GPSR', () => {
  const address = { street: 'Lipowa 5', city: 'Kraków', postalCode: '30-001', countryCode: 'PL' };

  it('should split a street only when the building number is certain', () => {
    expect(toVonHalskyAddress(address)).toEqual({
      street: 'Lipowa',
      building: '5',
      city: 'Kraków',
      postCode: '30-001',
      countryCode: 'PL',
    });
    expect(toVonHalskyAddress({ ...address, street: '3 Maja 5' })).toBeNull();
    expect(toVonHalskyAddress({ ...address, street: 'Lipowa 5/7' })).toBeNull();
    expect(toVonHalskyAddress({ ...address, city: undefined })).toBeNull();
  });

  it('should send an uncertain address as one line', () => {
    expect(
      toVonHalskyGpsr({
        producer: {
          name: 'Acme',
          email: 'kontakt@example.com',
          phone: '+48 123-456-789',
          address: { ...address, street: '3 Maja 5' },
        },
        responsiblePerson: { name: 'Acme EU' },
      }),
    ).toEqual({
      manufacturer: {
        name: 'Acme',
        email: 'kontakt@example.com',
        phone: '+48123456789',
        countryCode: 'PL',
        unstructuredAddress: '3 Maja 5, 30-001 Kraków, PL',
        responsiblePersonDetails: { name: 'Acme EU' },
      },
    });
  });

  it('should leave out a producer that InPost would refuse, and never claim an exemption', () => {
    expect(toVonHalskyGpsr({ producer: { name: 'Acme' } })).toBeNull();
    expect(toVonHalskyGpsr({ producer: { name: 'Acme' }, safetyInformation: { text: 'Uwaga' } })).toEqual({
      safetyInformation: 'Uwaga',
    });
    expect(toVonHalskyGpsr(undefined)).toBeNull();
  });
});
