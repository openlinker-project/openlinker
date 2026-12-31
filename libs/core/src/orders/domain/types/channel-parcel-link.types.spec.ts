/**
 * Channel parcel link declaration unit tests (#4739).
 */
import { readChannelParcelLink } from './channel-parcel-link.types';

describe('readChannelParcelLink', () => {
  it('should read a well-formed declaration', () => {
    expect(
      readChannelParcelLink({ labelCarriers: ['inpost'], carrierOnlyDeliveryMethods: ['APM'] }),
    ).toEqual({ labelCarriers: ['inpost'], carrierOnlyDeliveryMethods: ['APM'] });
  });

  it.each([
    undefined,
    null,
    true,
    'inpost',
    { labelCarriers: 'inpost', carrierOnlyDeliveryMethods: [] },
    { labelCarriers: ['inpost'] },
    { labelCarriers: [1], carrierOnlyDeliveryMethods: [] },
  ])('should read %p as no declaration', (value) => {
    expect(readChannelParcelLink(value)).toBeNull();
  });
});
