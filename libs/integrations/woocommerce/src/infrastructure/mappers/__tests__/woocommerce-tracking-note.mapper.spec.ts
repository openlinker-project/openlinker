import { buildWooCommerceTrackingNote } from '../woocommerce-tracking-note.mapper';

describe('buildWooCommerceTrackingNote', () => {
  it('should name the real carrier, not the broker, and add its tracking link', () => {
    expect(buildWooCommerceTrackingNote(' 682300856631154023549178 ', { platformType: 'furgonetka', carrier: 'inpost' })).toBe(
      'InPost: 682300856631154023549178\nhttps://inpost.pl/sledzenie-przesylek?number=682300856631154023549178',
    );
  });

  it('should keep an unknown carrier by name, with no link', () => {
    expect(buildWooCommerceTrackingNote('M1', { platformType: 'furgonetka', carrier: 'meest' })).toBe('meest: M1');
  });

  it('should give the bare number when no carrier is known', () => {
    expect(buildWooCommerceTrackingNote('T1', undefined)).toBe('T1');
  });
});
