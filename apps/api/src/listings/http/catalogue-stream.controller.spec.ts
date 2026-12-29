/**
 * Catalogue Stream Controller - unit tests (#4710)
 *
 * The wire shape: dates as ISO strings and an absent error field as `null`.
 *
 * @module apps/api/src/listings/http
 */
import type { ICatalogueStreamService } from '@openlinker/core/listings';

import { CatalogueStreamController } from './catalogue-stream.controller';

const REFUSED_AT = new Date('2026-12-29T10:00:00.000Z');

describe('CatalogueStreamController', () => {
  let stream: jest.Mocked<ICatalogueStreamService>;
  let controller: CatalogueStreamController;

  beforeEach(() => {
    stream = {
      run: jest.fn(),
      getOverview: jest.fn(),
      listAttention: jest.fn(),
      resendRefused: jest.fn(),
    };
    controller = new CatalogueStreamController(stream);
  });

  it('should return the overview with refusals ready for the wire', async () => {
    const refusal = { productId: 'p1', variantId: 'v1', productName: 'Shirt', sku: null };
    const overview = {
      enabled: true,
      status: 'published' as const,
      blocker: null,
      counts: { total: 3, sent: 1, waiting: 1, refused: 1 },
    };
    stream.getOverview.mockResolvedValue({
      ...overview,
      refusals: [
        { ...refusal, errors: [{ code: 'NO_PRICE', message: 'No price' }], refusedAt: REFUSED_AT },
      ],
    });

    expect(await controller.getOverview('shop')).toEqual({
      ...overview,
      refusals: [
        {
          ...refusal,
          errors: [{ field: null, code: 'NO_PRICE', message: 'No price' }],
          refusedAt: REFUSED_AT.toISOString(),
        },
      ],
    });
  });

  it('should list the shops that refused products', async () => {
    const shop = { connectionId: 'shop', connectionName: 'Shop', refused: 2 };
    stream.listAttention.mockResolvedValue([{ ...shop, lastRefusedAt: REFUSED_AT }]);

    expect(await controller.listAttention()).toEqual([
      { ...shop, lastRefusedAt: REFUSED_AT.toISOString() },
    ]);
  });

  it('should report how many products the next run sends again', async () => {
    stream.resendRefused.mockResolvedValue(2);

    expect(await controller.resendRefused('shop')).toEqual({ marked: 2 });
    expect(stream.resendRefused).toHaveBeenCalledWith('shop');
  });
});
