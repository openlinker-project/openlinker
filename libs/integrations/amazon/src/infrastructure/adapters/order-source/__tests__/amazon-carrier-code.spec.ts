/**
 * resolveAmazonCarrier unit tests (#4496)
 */
import { resolveAmazonCarrier } from '../amazon-carrier-code';

describe('resolveAmazonCarrier', () => {
  it('should map the DPD plugin platformType dpd to DPD', () => {
    expect(resolveAmazonCarrier({ platformType: 'dpd' })).toEqual({ carrierCode: 'DPD' });
  });

  it('should keep mapping the legacy dpd-polska key', () => {
    expect(resolveAmazonCarrier({ platformType: 'dpd-polska' })).toEqual({ carrierCode: 'DPD' });
  });

  it('should prefer the real carrier-of-record over a broker platformType', () => {
    expect(resolveAmazonCarrier({ platformType: 'furgonetka', carrier: 'inpost' })).toEqual({
      carrierCode: 'InPost',
    });
  });

  it('should send an unmapped real carrier as Other named after the carrier, not the broker', () => {
    expect(resolveAmazonCarrier({ platformType: 'furgonetka', carrier: 'poczta-polska' })).toEqual({
      carrierCode: 'Other',
      carrierName: 'poczta-polska',
    });
  });

  it.each([
    ['dhl', 'DHL'],
    ['ups', 'UPS'],
    ['gls', 'GLS'],
    ['fedex', 'FedEx'],
  ])('should send %s through a broker under its Amazon carrier code %s', (carrier, code) => {
    expect(resolveAmazonCarrier({ platformType: 'furgonetka', carrier })).toEqual({ carrierCode: code });
  });

  it('should keep the platformType fallback when no carrier is known', () => {
    expect(resolveAmazonCarrier({ platformType: 'meest' })).toEqual({
      carrierCode: 'Other',
      carrierName: 'meest',
    });
    expect(resolveAmazonCarrier(undefined)).toEqual({
      carrierCode: 'Other',
      carrierName: 'Carrier',
    });
  });
});
