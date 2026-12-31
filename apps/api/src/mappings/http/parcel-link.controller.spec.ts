/**
 * Parcel Link Controller unit tests (#4739).
 */

import type { IFulfillmentRoutingService } from '@openlinker/core/mappings';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import { ParcelLinkController } from './parcel-link.controller';

describe('ParcelLinkController', () => {
  let routing: jest.Mocked<Pick<IFulfillmentRoutingService, 'getParcelLink'>>;
  let controller: ParcelLinkController;

  beforeEach(() => {
    routing = { getParcelLink: jest.fn() };
    controller = new ParcelLinkController(routing as unknown as IFulfillmentRoutingService);
  });

  it('should return the verdict of each carrier', async () => {
    routing.getParcelLink.mockResolvedValue({
      linksParcelsByItself: true,
      carrierOnlyDeliveryMethods: ['APM'],
      carriers: [
        { connectionId: 'conn-inpost', verdict: 'links' },
        { connectionId: 'conn-dpd', verdict: 'does-not-link' },
      ],
    });

    await expect(controller.getParcelLink('conn-buy')).resolves.toEqual({
      linksParcelsByItself: true,
      carrierOnlyDeliveryMethods: ['APM'],
      carriers: [
        { connectionId: 'conn-inpost', verdict: 'links' },
        { connectionId: 'conn-dpd', verdict: 'does-not-link' },
      ],
    });
    expect(routing.getParcelLink).toHaveBeenCalledWith('conn-buy');
  });

  it('should propagate ConnectionNotFoundException to the global filter (→ 404)', async () => {
    routing.getParcelLink.mockRejectedValue(new ConnectionNotFoundException('conn-buy'));

    await expect(controller.getParcelLink('conn-buy')).rejects.toBeInstanceOf(
      ConnectionNotFoundException,
    );
  });
});
