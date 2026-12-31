/**
 * Parcel link verdict unit tests (#4739).
 */
import { isRefusedParcelLinkRoute, judgeParcelLink } from './parcel-link.types';

describe('parcel link verdicts', () => {
  const channel = { labelCarriers: ['inpost'], carrierOnlyDeliveryMethods: ['APM'] };

  describe('judgeParcelLink', () => {
    it('should say that the labels of a carrier the channel names link', () => {
      expect(judgeParcelLink(channel, { labelCarrier: 'inpost' })).toBe('links');
    });

    it('should say that the labels of another carrier do not link', () => {
      expect(judgeParcelLink(channel, { labelCarrier: 'dpd' })).toBe('does-not-link');
    });

    it('should read a carrier that declares nothing as another carrier', () => {
      expect(judgeParcelLink(channel, {})).toBe('does-not-link');
    });

    it('should say that the labels of a broker may not link', () => {
      expect(judgeParcelLink(channel, { shippingBroker: true })).toBe('may-not-link');
    });

    it('should prefer the declared carrier over the broker flag', () => {
      expect(judgeParcelLink(channel, { labelCarrier: 'inpost', shippingBroker: true })).toBe(
        'links',
      );
    });
  });

  describe('isRefusedParcelLinkRoute', () => {
    it('should refuse another carrier for a method only the channel carrier delivers', () => {
      expect(isRefusedParcelLinkRoute(channel, 'APM', 'does-not-link')).toBe(true);
    });

    it.each(['links', 'may-not-link'] as const)('should not refuse a %s carrier', (verdict) => {
      expect(isRefusedParcelLinkRoute(channel, 'APM', verdict)).toBe(false);
    });

    it('should not refuse another carrier for any other method', () => {
      expect(isRefusedParcelLinkRoute(channel, 'COURIER', 'does-not-link')).toBe(false);
    });
  });
});
