import { buildShopifyTrackingInfo } from '../shopify-tracking.mapper';

describe('buildShopifyTrackingInfo', () => {
  it('should send a known carrier with its own tracking page', () => {
    expect(buildShopifyTrackingInfo(' 6200123456 ', { platformType: 'inpost' })).toEqual({
      number: '6200123456',
      company: 'Inpost',
      url: 'https://inpost.pl/sledzenie-przesylek?number=6200123456',
    });
    expect(buildShopifyTrackingInfo('0000123', { platformType: 'dpd' })).toMatchObject({
      company: 'DPD',
    });
  });

  it('should always send a url, so Shopify does not guess the carrier from the number (L-F3)', () => {
    for (const carrier of [undefined, { platformType: 'some-other-carrier' }]) {
      const info = buildShopifyTrackingInfo('ABC 123', carrier);

      expect(info).toEqual({
        number: 'ABC 123',
        company: 'Other',
        url: 'https://parcelsapp.com/en/tracking/ABC%20123',
      });
    }
  });

  it.each([
    ['ups', 'UPS'],
    ['gls', 'GLS'],
    ['fedex', 'FedEx'],
    ['dhl', 'DHL Express'],
    ['poczta-polska', 'Poczta Polska'],
  ])(
    'should send a broker shipment with carrier %s as Shopify company %s (#4496)',
    (carrier, company) => {
      const info = buildShopifyTrackingInfo('1Z999', { platformType: 'furgonetka', carrier });

      expect(info.company).toBe(company);
      expect(info.url).toContain('1Z999');
    }
  );

  it('should fall back to the platformType when the carrier has no Shopify company (#4496)', () => {
    expect(
      buildShopifyTrackingInfo('6200123456', { platformType: 'inpost', carrier: 'meest' })
    ).toMatchObject({ company: 'Inpost' });
    expect(
      buildShopifyTrackingInfo('ABC', { platformType: 'furgonetka', carrier: 'meest' })
    ).toMatchObject({ company: 'Other' });
  });
});
