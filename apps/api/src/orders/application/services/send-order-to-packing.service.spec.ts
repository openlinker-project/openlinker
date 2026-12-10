/**
 * SendOrderToPackingService tests (#4463)
 *
 * @module apps/api/src/orders/application/services
 */
import type { IOrderIngestionService } from '@openlinker/core/orders';
import type { IFulfillmentWorkQueryService } from '@openlinker/core/fulfillment';
import type { ILocationService } from '@openlinker/core/inventory';
import { SendOrderToPackingService } from './send-order-to-packing.service';

describe('SendOrderToPackingService (#4463)', () => {
  let ingestion: { sendOrderToPacking: jest.Mock };
  let works: { findWorkById: jest.Mock };
  let locations: { getLocationsByIds: jest.Mock };
  let service: SendOrderToPackingService;

  beforeEach(() => {
    ingestion = { sendOrderToPacking: jest.fn() };
    works = { findWorkById: jest.fn() };
    locations = { getLocationsByIds: jest.fn() };
    service = new SendOrderToPackingService(
      ingestion as unknown as IOrderIngestionService,
      works as unknown as IFulfillmentWorkQueryService,
      locations as unknown as ILocationService
    );
  });

  it('should name each distinct location a routed order went to', async () => {
    ingestion.sendOrderToPacking.mockResolvedValue({ status: 'routed', workIds: ['w1', 'w2', 'w3'] });
    works.findWorkById
      .mockResolvedValueOnce({ locationId: 'loc-a' })
      .mockResolvedValueOnce({ locationId: 'loc-b' })
      .mockResolvedValueOnce({ locationId: 'loc-a' });
    locations.getLocationsByIds.mockResolvedValue([
      { id: 'loc-b', name: 'Second' },
      { id: 'loc-a', name: 'Main warehouse' },
    ]);

    await expect(service.send('o1')).resolves.toEqual({
      status: 'routed',
      workIds: ['w1', 'w2', 'w3'],
      locationNames: ['Main warehouse', 'Second'],
    });
    expect(locations.getLocationsByIds).toHaveBeenCalledWith(['loc-a', 'loc-b']);
  });

  it('should still report the routing when the names cannot be read', async () => {
    ingestion.sendOrderToPacking.mockResolvedValue({ status: 'routed', workIds: ['w1'] });
    works.findWorkById.mockRejectedValue(new Error('db down'));

    await expect(service.send('o1')).resolves.toEqual({
      status: 'routed',
      workIds: ['w1'],
      locationNames: [],
    });
  });

  it('should pass every other outcome and the options through untouched', async () => {
    ingestion.sendOrderToPacking.mockResolvedValue({ status: 'skipped', reason: 'own-shop-order' });

    await expect(service.send('o1', { takeOverFromShop: true })).resolves.toEqual({
      status: 'skipped',
      reason: 'own-shop-order',
    });
    expect(ingestion.sendOrderToPacking).toHaveBeenCalledWith('o1', { takeOverFromShop: true });
    expect(works.findWorkById).not.toHaveBeenCalled();
  });
});
