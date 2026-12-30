import type { OfferFeedItem } from '../../domain/types/offer-feed.types';
import { explainUnlinkedOffer } from './offer-linking.types';

describe('explainUnlinkedOffer', () => {
  const read: OfferFeedItem = { offerId: 'o', externalRef: null, sku: null, ean: null, gtin: null };
  const miss = 'no_deterministic_match';

  it.each([
    ['ambiguous_external_ref', 'ambiguous_sku'],
    ['ambiguous_sku', 'ambiguous_sku'],
    ['ambiguous_ean', 'ambiguous_barcode'],
    ['ambiguous_gtin', 'ambiguous_barcode'],
  ])('should name %s as %s', (linkReason, expected) => {
    expect(explainUnlinkedOffer(read, linkReason, true)).toBe(expected);
  });

  it('should say no product matches when there was a value to compare', () => {
    expect(explainUnlinkedOffer({ ...read, externalRef: 'SKU-1' }, miss, false)).toBe('no_match');
    expect(explainUnlinkedOffer({ ...read, ean: '5901234123457' }, miss, true)).toBe('no_match');
  });

  it('should say the catalogue is not set when a barcode was not compared', () => {
    expect(explainUnlinkedOffer({ ...read, ean: '5901234123457' }, miss, false)).toBe(
      'catalogue_not_set'
    );
  });

  it('should tell an offer without identifiers from one that could not be read', () => {
    expect(explainUnlinkedOffer(read, miss, true)).toBe('no_identifiers');
    expect(explainUnlinkedOffer({ offerId: 'o', externalRef: null }, miss, true)).toBe(
      'details_not_read'
    );
  });
});
