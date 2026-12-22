import { ConnectionDisabledException } from '@openlinker/core/identifier-mapping';
import {
  CapabilityNotSupportedException,
  type IIntegrationsService,
} from '@openlinker/core/integrations';
import {
  MasterProductNotFoundError,
  type IBundleDefinitionService,
  type IBundleMasterSyncService,
} from '@openlinker/core/products';
import type { IRetryClassifierRegistry, SyncJobQueuePort, SyncLockPort } from '@openlinker/core/sync';

import type { InventoryItem } from '../../../domain/entities/inventory-item.entity';
import type { InventoryRepositoryPort } from '../../../domain/ports/inventory-repository.port';
import type { InventoryOwnerPosition } from '../../../domain/types/inventory.types';
import { BundleStockWriteBackService } from '../bundle-stock-write-back.service';
import type { IInventoryService } from '../inventory.service.interface';

const position = (overrides: Partial<InventoryOwnerPosition> = {}): InventoryOwnerPosition => ({
  inventoryItemId: 'inv-set',
  productId: 'ol_product_set',
  productVariantId: 'ol_variant_set',
  locationId: null,
  sourceConnectionId: 'conn-shop',
  availableQuantity: 40,
  reservedQuantity: 0,
  ...overrides,
});

describe('BundleStockWriteBackService', () => {
  let positions: InventoryOwnerPosition[];
  let adapter: { listInventory: jest.Mock; adjustInventory: jest.Mock };
  let inventoryService: { setInventory: jest.Mock };
  let bundles: { get: jest.Mock };
  let bundleMasters: { isNativeBundleInMaster: jest.Mock };
  let syncLock: { acquire: jest.Mock; release: jest.Mock };
  let jobQueue: { enqueue: jest.Mock };
  let integrations: { getCapabilityAdapter: jest.Mock };
  let retryClassifiers: { isNonRetryable: jest.Mock };
  let service: BundleStockWriteBackService;

  const input = { productId: 'ol_product_set', variantId: 'ol_variant_set', quantity: 93 };

  beforeEach(() => {
    positions = [position()];
    adapter = {
      listInventory: jest
        .fn()
        .mockResolvedValue([{ id: 'x', productId: 'ol_product_set', variantId: 'ol_variant_set', quantity: 39, reserved: 0, available: 39 }]),
      adjustInventory: jest.fn().mockResolvedValue({ available: 93 }),
    };
    inventoryService = { setInventory: jest.fn().mockResolvedValue(undefined) };
    bundles = { get: jest.fn().mockResolvedValue({ variantId: 'ol_variant_set', components: [], version: 1 }) };
    bundleMasters = { isNativeBundleInMaster: jest.fn().mockResolvedValue(false) };
    jobQueue = { enqueue: jest.fn().mockResolvedValue('job-1') };
    syncLock = { acquire: jest.fn().mockResolvedValue('t'), release: jest.fn().mockResolvedValue(true) };
    integrations = { getCapabilityAdapter: jest.fn().mockResolvedValue(adapter) };
    retryClassifiers = { isNonRetryable: jest.fn().mockReturnValue(false) };
    service = new BundleStockWriteBackService(
      { findLiveOwnerPositions: jest.fn(() => Promise.resolve(positions)) } as unknown as InventoryRepositoryPort,
      inventoryService as unknown as IInventoryService,
      integrations as unknown as IIntegrationsService,
      syncLock as unknown as SyncLockPort,
      bundles as unknown as IBundleDefinitionService,
      bundleMasters as unknown as IBundleMasterSyncService,
      jobQueue as unknown as SyncJobQueuePort,
      retryClassifiers as unknown as IRetryClassifierRegistry
    );
  });

  it('should set the master to the computed number by the delta from what the master holds now', async () => {
    await expect(service.writeBack(input)).resolves.toBe('written');

    expect(adapter.adjustInventory).toHaveBeenCalledWith(
      expect.objectContaining({ variantId: 'ol_variant_set', quantity: 54, reason: 'bundle_stock' })
    );
    const [item, owner, movement] = inventoryService.setInventory.mock.calls[0] as [
      InventoryItem,
      string,
      unknown,
    ];
    expect(item.availableQuantity).toBe(93);
    expect(owner).toBe('conn-shop');
    expect(movement).toEqual({ reason: 'bundle_stock', sourceKind: 'master_sync' });
    expect(syncLock.release).toHaveBeenCalled();
  });

  it('should write the same correction again when the shop drifts back to the same number', async () => {
    await service.writeBack(input);
    await service.writeBack(input);

    expect(adapter.adjustInventory).toHaveBeenCalledTimes(2);
    // No key: a master that remembers keys would skip the repeat (PrestaShop for 7 days).
    const calls = adapter.adjustInventory.mock.calls as [{ idempotencyKey?: string }][];
    expect(calls.map(([adjustment]) => adjustment.idempotencyKey)).toEqual([undefined, undefined]);
  });

  it('should not call the shop when the mirror already holds the number', async () => {
    positions = [position({ availableQuantity: 93 })];

    await expect(service.writeBack(input)).resolves.toBe('unchanged');
    expect(adapter.listInventory).not.toHaveBeenCalled();
  });

  it('should leave a bundle the shop composes itself alone', async () => {
    bundleMasters.isNativeBundleInMaster.mockResolvedValue(true);

    await expect(service.writeBack(input)).resolves.toBe('native-bundle');
    expect(adapter.adjustInventory).not.toHaveBeenCalled();
  });

  it('should do nothing for a variant that is not a bundle', async () => {
    bundles.get.mockResolvedValue(null);

    await expect(service.writeBack(input)).resolves.toBe('not-a-bundle');
    expect(adapter.listInventory).not.toHaveBeenCalled();
  });

  it('should write nothing when no single master owns the bundle stock', async () => {
    positions = [];

    await expect(service.writeBack(input)).resolves.toBe('no-owner');
  });

  it('should never publish a negative number', async () => {
    await service.writeBack({ ...input, quantity: -3 });

    expect(adapter.adjustInventory).toHaveBeenCalledWith(expect.objectContaining({ quantity: -39 }));
  });

  it('should report a failure instead of throwing', async () => {
    adapter.adjustInventory.mockRejectedValue(new Error('shop 500'));

    await expect(service.writeBack(input)).resolves.toBe('failed');
    expect(syncLock.release).toHaveBeenCalled();
  });

  it.each([
    new CapabilityNotSupportedException('shoper', 'InventoryMaster'),
    new ConnectionDisabledException('conn-shop'),
    new MasterProductNotFoundError('ol_product_set', 'conn-shop'),
  ])('should reject, not fail, when the owner cannot be written to: $name', async (error) => {
    integrations.getCapabilityAdapter.mockRejectedValue(error);

    await expect(service.writeBack(input)).resolves.toBe('rejected');
    expect(syncLock.release).toHaveBeenCalled();
  });

  describe('when the write fails with an error its plugin calls non-retryable', () => {
    beforeEach(() => {
      adapter.adjustInventory.mockRejectedValue(new Error('refused or timed out'));
      retryClassifiers.isNonRetryable.mockReturnValue(true);
    });

    it('should reject when the master still holds the old number', async () => {
      await expect(service.writeBack(input)).resolves.toBe('rejected');
      expect(inventoryService.setInventory).not.toHaveBeenCalled();
    });

    it('should count the write as done when the master already holds the target', async () => {
      const row = { id: 'x', productId: 'ol_product_set', variantId: 'ol_variant_set', quantity: 39, reserved: 0, available: 39 };
      adapter.listInventory
        .mockResolvedValueOnce([row])
        .mockResolvedValueOnce([{ ...row, quantity: 93, available: 93 }]);

      await expect(service.writeBack(input)).resolves.toBe('written');
      expect((inventoryService.setInventory.mock.calls[0] as [InventoryItem])[0].availableQuantity).toBe(93);
    });

    it('should keep retrying when the master cannot be read to settle it', async () => {
      const first: unknown = await adapter.listInventory();
      adapter.listInventory.mockReset().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('timeout'));

      await expect(service.writeBack(input)).resolves.toBe('failed');
    });
  });

  it('should back off while another write holds the position', async () => {
    syncLock.acquire.mockResolvedValue(null);

    await expect(service.writeBack(input)).resolves.toBe('contended');
    expect(adapter.listInventory).not.toHaveBeenCalled();
  });

  it('should queue one bundle propagation keyed on the composition change', async () => {
    await service.requestRepublish({ productId: 'p', variantId: 'v', changeRef: 'v3' });

    expect(jobQueue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'inventory.propagateToMarketplaces',
        payload: { productId: 'p', variantId: 'v' },
        options: { dedupeKey: 'bundle:republish:v:v3' },
      })
    );
  });

  it('should not throw when the queue is down', async () => {
    jobQueue.enqueue.mockRejectedValue(new Error('redis down'));

    await expect(service.requestRepublish({ productId: 'p', variantId: 'v', changeRef: 'v3' })).resolves.toBeUndefined();
  });
});
