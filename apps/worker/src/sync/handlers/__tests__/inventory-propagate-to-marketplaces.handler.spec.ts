/**
 * Inventory Propagate to Marketplaces Handler Tests
 *
 * Unit tests for InventoryPropagateToMarketplacesHandler. Tests inventory
 * propagation, offer mapping lookup, and job enqueueing.
 *
 * @module apps/worker/src/sync/handlers/__tests__
 */
import { InventoryPropagateToMarketplacesHandler } from '../inventory-propagate-to-marketplaces.handler';
import type {
  IIdentifierMappingService,
  ExternalIdMapping,
} from '@openlinker/core/identifier-mapping';
import type {
  IBundleStockWriteBackService,
  IInventoryService,
  IAvailabilityService,
} from '@openlinker/core/inventory';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import type { SyncJobEntity as SyncJob } from '@openlinker/core/sync';
import { InventoryItemEntity } from '@openlinker/core/inventory';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import type { IProductsService } from '@openlinker/core/products';
import type { IOrderRoutingRetryService } from '@openlinker/core/orders';
import type { IListingSaleStatusService, ListingSaleHold } from '@openlinker/core/listings';

/**
 * Build a lazy `listCapabilityAdapters` entry for the ShopProduct fan-out
 * eligibility set (#1498) — the handler reads only `connectionId` and
 * `connection.enabledCapabilities`.
 */
const makeWriteBackTarget = (
  connectionId: string,
  enabledCapabilities: string[]
): { connectionId: string; connection: { enabledCapabilities: string[] } } => ({
  connectionId,
  connection: { enabledCapabilities },
});

describe('InventoryPropagateToMarketplacesHandler', () => {
  let handler: InventoryPropagateToMarketplacesHandler;
  let stockSource: { findVariantsWithoutStockSource: jest.Mock };
  let identifierMapping: jest.Mocked<IIdentifierMappingService>;
  let inventoryService: jest.Mocked<IInventoryService>;
  let jobEnqueue: jest.Mocked<JobEnqueuePort>;
  let integrationsService: jest.Mocked<IIntegrationsService>;
  let productsService: jest.Mocked<Pick<IProductsService, 'getVariant' | 'getVariantsByIds'>>;
  let bundleDefinitions: { findCurrentContainingComponents: jest.Mock };
  let availabilityService: jest.Mocked<IAvailabilityService>;
  let orderRoutingRetry: {
    rerouteHeldOrdersForVariant: jest.Mock;
    retryRouting: jest.Mock;
  };
  let listingSaleStatus: { findActiveHolds: jest.Mock };
  let bundleStockWriteBack: { writeBack: jest.Mock };

  /**
   * #2324 — the variant-keyed path now reads the AGGREGATE through the
   * availability seam. Helper mirrors the seam's contract: a real number with
   * `provenance: 'computed'`, or the batch-wide `'unknown'` answer.
   */
  const mockAvailability = (
    quantity: number | null,
    provenance: 'computed' | 'authority' | 'unknown' = quantity === null ? 'unknown' : 'computed',
    observedAt: Date | null = quantity === null ? null : new Date('2026-01-01T09:00:00.000Z')
  ): void => {
    availabilityService.getPromisableQuantities.mockImplementation((input) =>
      Promise.resolve(
        input.variantIds.map((productVariantId) => ({
          productVariantId,
          quantity,
          provenance,
          observedAt,
          stalenessMs: observedAt === null ? null : 0,
          // #2345: the computed path reflects its holds inside `quantity`.
          olHeldNotReflected: null,
        }))
      )
    );
  };

  /** Route getExternalIds by entityType so the two fan-out branches are independent. */
  const mockMappings = (byEntityType: Partial<Record<string, ExternalIdMapping[]>>): void => {
    identifierMapping.getExternalIds.mockImplementation((entityType: string) =>
      Promise.resolve(byEntityType[entityType] ?? [])
    );
  };

  beforeEach(() => {
    identifierMapping = {
      getOrCreateInternalId: jest.fn(),
      getInternalId: jest.fn(),
      getExternalIds: jest.fn().mockResolvedValue([]),
      createMapping: jest.fn(),
      batchGetOrCreateInternalIds: jest.fn(),
      getOrCreateExactMapping: jest.fn(),
      deleteMapping: jest.fn(),
    } as unknown as jest.Mocked<IIdentifierMappingService>;

    inventoryService = {
      setInventory: jest.fn(),
      getInventory: jest.fn(),
    } as unknown as jest.Mocked<IInventoryService>;

    jobEnqueue = {
      enqueueJob: jest.fn(),
    } as unknown as jest.Mocked<JobEnqueuePort>;

    integrationsService = {
      listCapabilityAdapters: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IIntegrationsService>;

    productsService = {
      getVariant: jest.fn().mockResolvedValue(null),
      getVariantsByIds: jest.fn().mockResolvedValue([]),
    };
    bundleDefinitions = { findCurrentContainingComponents: jest.fn().mockResolvedValue([]) };

    availabilityService = {
      getPromisableQuantities: jest.fn(),
      applyPublishControls: jest.fn(),
      getAppliedReserve: jest.fn(),
    } as unknown as jest.Mocked<IAvailabilityService>;
    mockAvailability(100);

    orderRoutingRetry = {
      rerouteHeldOrdersForVariant: jest.fn().mockResolvedValue({ candidates: 0, enqueued: 0 }),
      retryRouting: jest.fn(),
    };

    listingSaleStatus = { findActiveHolds: jest.fn().mockResolvedValue([]) };
    bundleStockWriteBack = { writeBack: jest.fn().mockResolvedValue('not-a-bundle') };
    stockSource = { findVariantsWithoutStockSource: jest.fn().mockResolvedValue(new Set()) };

    handler = new InventoryPropagateToMarketplacesHandler(
      identifierMapping,
      inventoryService,
      jobEnqueue,
      integrationsService,
      productsService as unknown as IProductsService,
      availabilityService,
      orderRoutingRetry as unknown as IOrderRoutingRetryService,
      bundleDefinitions as never,
      listingSaleStatus as unknown as IListingSaleStatusService,
      bundleStockWriteBack as unknown as IBundleStockWriteBackService,
      stockSource as never
    );
  });

  describe('execute', () => {
    const createJob = (payload: {
      productId: string;
      variantId?: string | null;
      inventoryUpdatedAt?: string | null;
    }): SyncJob => ({
      id: 'job-id',
      jobType: 'inventory.propagateToMarketplaces',
      connectionId: '', // Empty for inventory propagation jobs
      payload: payload as unknown as Record<string, unknown>,
      idempotencyKey: 'key',
      status: 'queued',
      attempts: 0,
      maxAttempts: 10,
      nextRunAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    describe('bundles fed by the changed component (#3931)', () => {
      it('should enqueue one propagation per bundle containing the component', async () => {
        bundleDefinitions.findCurrentContainingComponents.mockResolvedValue([
          { variantId: 'set-variant', version: 1, components: [] },
        ]);
        productsService.getVariantsByIds.mockResolvedValue([
          { id: 'set-variant', productId: 'set-product' } as never,
        ]);

        await handler.execute(
          createJob({
            productId: 'product-id',
            variantId: 'variant-id',
            inventoryUpdatedAt: '2026-10-27T10:00:00.000Z',
          })
        );

        expect(bundleDefinitions.findCurrentContainingComponents).toHaveBeenCalledWith(['variant-id']);
        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            jobType: 'inventory.propagateToMarketplaces',
            payload: {
              productId: 'set-product',
              variantId: 'set-variant',
              inventoryUpdatedAt: '2026-10-27T10:00:00.000Z',
            },
            idempotencyKey:
              'inventory:propagate:set-product:set-variant:2026-10-27T10:00:00.000Z',
          })
        );
      });

      it("should hand the variant's published quantity to the bundle stock write-back", async () => {
        await handler.execute(createJob({ productId: 'set-product', variantId: 'set-variant' }));

        expect(bundleStockWriteBack.writeBack).toHaveBeenCalledWith({
          productId: 'set-product',
          variantId: 'set-variant',
          quantity: expect.any(Number),
        });
      });

      it.each(['contended', 'failed'])(
        'should retry the job when the bundle stock write-back is %s, after the rest of the fan-out',
        async (outcome) => {
          bundleStockWriteBack.writeBack.mockResolvedValue(outcome);

          await expect(
            handler.execute(createJob({ productId: 'set-product', variantId: 'set-variant' }))
          ).rejects.toBeInstanceOf(SyncJobExecutionError);
          expect(orderRoutingRetry.rerouteHeldOrdersForVariant).toHaveBeenCalled();
        }
      );

      it('should not retry the job when the master rejects the bundle stock for good', async () => {
        bundleStockWriteBack.writeBack.mockResolvedValue('rejected');

        await expect(
          handler.execute(createJob({ productId: 'set-product', variantId: 'set-variant' }))
        ).resolves.toEqual({ outcome: 'ok' });
      });

      it('should enqueue nothing extra for a variant that feeds no bundle', async () => {
        await handler.execute(createJob({ productId: 'product-id', variantId: 'variant-id' }));
        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should still propagate bundles when the changed component is stale (known zero pauses them)', async () => {
        productsService.getVariant.mockResolvedValue({ isStale: true } as never);
        bundleDefinitions.findCurrentContainingComponents.mockResolvedValue([
          { variantId: 'set-variant', version: 1, components: [] },
        ]);
        productsService.getVariantsByIds.mockResolvedValue([
          { id: 'set-variant', productId: 'set-product' } as never,
        ]);

        await handler.execute(createJob({ productId: 'product-id', variantId: 'variant-id' }));

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({ payload: expect.objectContaining({ variantId: 'set-variant' }) })
        );
      });
    });

    describe('re-routing held orders on a stock change (#3558)', () => {
      it('should ask the routing retry service about the variant whose stock changed', async () => {
        await handler.execute(
          createJob({
            productId: 'product-id',
            variantId: 'variant-id',
            inventoryUpdatedAt: '2026-10-27T10:00:00.000Z',
          })
        );

        expect(orderRoutingRetry.rerouteHeldOrdersForVariant).toHaveBeenCalledWith({
          variantId: 'variant-id',
          observedAt: '2026-10-27T10:00:00.000Z',
        });
      });

      it('should re-route only after the channel fan-out was enqueued', async () => {
        mockMappings({
          Offer: [
            {
              entityType: 'Offer',
              platformType: 'allegro',
              connectionId: 'connection-id',
              externalId: 'offer-id',
            },
          ],
        });
        jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

        await handler.execute(createJob({ productId: 'product-id', variantId: 'variant-id' }));

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
        expect(orderRoutingRetry.rerouteHeldOrdersForVariant).toHaveBeenCalledTimes(1);
        expect(jobEnqueue.enqueueJob.mock.invocationCallOrder[0]).toBeLessThan(
          orderRoutingRetry.rerouteHeldOrdersForVariant.mock.invocationCallOrder[0]
        );
      });

      it('should not re-route anything for a product-level payload with no variant', async () => {
        inventoryService.getInventory.mockResolvedValue(
          new InventoryItemEntity('inventory-id', 'product-id', null, 5, 0, null, new Date())
        );

        await handler.execute(createJob({ productId: 'product-id' }));

        expect(orderRoutingRetry.rerouteHeldOrdersForVariant).not.toHaveBeenCalled();
      });

      it('should not re-route when the available-to-promise could not be resolved', async () => {
        availabilityService.getPromisableQuantities.mockResolvedValue([
          {
            variantId: 'variant-id',
            quantity: null,
            provenance: 'unknown',
            observedAt: null,
            olHeldNotReflected: null,
          } as never,
        ]);

        await expect(
          handler.execute(createJob({ productId: 'product-id', variantId: 'variant-id' }))
        ).rejects.toBeInstanceOf(SyncJobExecutionError);
        expect(orderRoutingRetry.rerouteHeldOrdersForVariant).not.toHaveBeenCalled();
      });
    });

    it('should propagate inventory to Allegro offers', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(inventoryService.getInventory).toHaveBeenCalledWith('product-id', null, null);
      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Offer', 'product-id');
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'marketplace.offerQuantity.update',
          connectionId: 'connection-id',
          payload: expect.objectContaining({
            schemaVersion: 1,
            offerId: 'offer-id',
            quantity: 100,
          }),
        })
      );
    });

    it('should not enqueue an offer-quantity update when the variant is stale (#1689)', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        'variant-id',
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      productsService.getVariant.mockResolvedValue({
        id: 'variant-id',
        productId: 'product-id',
        sku: null,
        attributes: null,
        ean: null,
        gtin: null,
        isStale: true,
        staleAt: new Date(),
      });

      await handler.execute(job);

      expect(productsService.getVariant).toHaveBeenCalledWith('variant-id');
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalledWith('Offer', 'variant-id');
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'marketplace.offerQuantity.update' })
      );
    });

    it('should skip propagation if no inventory found', async () => {
      const job = createJob({ productId: 'product-id' });
      inventoryService.getInventory.mockResolvedValue(null);

      await handler.execute(job);

      expect(identifierMapping.getExternalIds).not.toHaveBeenCalled();
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should skip propagation if no mappings found', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([]);

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should enqueue jobs for every offer mapping regardless of platform (#582)', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );
      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'allegro-connection',
          externalId: 'allegro-offer',
        },
        {
          entityType: 'Offer',
          platformType: 'amazon',
          connectionId: 'amazon-connection',
          externalId: 'amazon-offer',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      // Per-platform capability narrowing happens downstream via
      // `IntegrationsService.getCapabilityAdapter`, not here.
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(2);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'allegro-connection',
          payload: expect.objectContaining({ offerId: 'allegro-offer' }),
        })
      );
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          connectionId: 'amazon-connection',
          payload: expect.objectContaining({ offerId: 'amazon-offer' }),
        })
      );
    });

    // #2324 — the variant-keyed read is the LOCATION-BLIND aggregate from the
    // availability seam, asked in the GLOBAL scope (the channel buffer is
    // applied exactly once downstream by InventorySyncService, #2323).
    it('should read the variant aggregate from the availability seam in the global scope', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockAvailability(50);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(availabilityService.getPromisableQuantities).toHaveBeenCalledWith({
        variantIds: ['variant-id'],
        scope: { kind: 'global' },
      });
      // The single-row, location-scoped read is gone from the variant path.
      expect(inventoryService.getInventory).not.toHaveBeenCalled();
      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Offer', 'variant-id');
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            quantity: 50,
            // Recorded with the push so the history can say what was sent (#4062).
            productVariantId: 'variant-id',
          }),
        })
      );
    });

    it('should throw and enqueue nothing on either branch when availability is unknown', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockAvailability(null);
      mockMappings({
        Offer: [
          {
            entityType: 'Offer',
            platformType: 'allegro',
            connectionId: 'connection-id',
            externalId: 'offer-id',
          },
        ],
        ShopProduct: [
          {
            entityType: 'ShopProduct',
            platformType: 'woocommerce',
            connectionId: 'wc-connection',
            externalId: '123',
          },
        ],
      });
      const errorSpy = jest.spyOn(
        (handler as unknown as { logger: { error: (m: string) => void } }).logger,
        'error'
      );

      await expect(handler.execute(job)).rejects.toThrow(SyncJobExecutionError);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      expect(errorSpy.mock.calls.flat().join(' ')).toContain(
        'inventory_propagation_suppressed_availability_unknown'
      );
    });

    it('should publish a known zero for a variant with no observed positions', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockAvailability(0, 'computed', null);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ quantity: 0 }) })
      );
    });

    it('should write nothing for a variant with no stock source at all (#4775)', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockAvailability(0, 'computed', null);
      stockSource.findVariantsWithoutStockSource.mockResolvedValue(new Set(['variant-id']));
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);

      const result = await handler.execute(job);

      expect(result).toEqual({ outcome: 'ok' });
      expect(stockSource.findVariantsWithoutStockSource).toHaveBeenCalledWith(['variant-id']);
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalledWith(
        expect.objectContaining({ jobType: 'marketplace.offerQuantity.update' })
      );
      expect(bundleStockWriteBack.writeBack).not.toHaveBeenCalled();
    });

    it('should not ask about the stock source when the variant has an observed position (#4775)', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      identifierMapping.getExternalIds.mockResolvedValue([]);

      await handler.execute(job);

      expect(stockSource.findVariantsWithoutStockSource).not.toHaveBeenCalled();
    });

    it('should keep the legacy product-level arm on the single-row read', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        42,
        0,
        null,
        new Date()
      );
      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(inventoryService.getInventory).toHaveBeenCalledWith('product-id', null, null);
      expect(availabilityService.getPromisableQuantities).not.toHaveBeenCalled();
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ quantity: 42 }) })
      );
    });

    it('should generate idempotency key correctly', async () => {
      const job = createJob({
        productId: 'product-id',
        inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
      });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'inventory:connection-id:product-id:base:100:2026-01-01T12:00:00.000Z:offer:offer-id',
        })
      );
    });

    it('should carry the inventory write stamp as the write-order token (#2617)', async () => {
      const job = createJob({
        productId: 'product-id',
        inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
      });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({ observedAt: '2026-01-01T12:00:00.000Z' }),
        })
      );
    });

    it('should omit the write-order token when the propagation carries no stamp', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      const enqueued = jobEnqueue.enqueueJob.mock.calls[0][0];
      expect(enqueued.payload).not.toHaveProperty('observedAt');
    });

    it('should keep backward compatibility when inventoryUpdatedAt is missing', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId: 'offer-id',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotencyKey: 'inventory:connection-id:product-id:base:100:legacy:offer:offer-id',
        })
      );
    });

    it('should throw SyncJobExecutionError on failure', async () => {
      const job = createJob({ productId: 'product-id' });
      inventoryService.getInventory.mockRejectedValue(new Error('Database error'));

      await expect(handler.execute(job)).rejects.toThrow(SyncJobExecutionError);
    });

    it('should validate payload productId', async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test mock: explicit any narrows the dynamic spy / fixture shape
      const job = createJob({ productId: '' as any });

      await expect(handler.execute(job)).rejects.toThrow(SyncJobExecutionError);
    });

    it('should enqueue one update per offer when two offers map to the same variant', async () => {
      const job = createJob({
        productId: 'product-id',
        variantId: 'variant-id',
        inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
      });
      mockMappings({
        Offer: ['offer-a', 'offer-b'].map((externalId) => ({
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-id',
          externalId,
        })),
      });

      await handler.execute(job);

      const keys = jobEnqueue.enqueueJob.mock.calls.map(
        ([request]) => (request as { idempotencyKey: string }).idempotencyKey
      );
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(2);
    });

    it('should handle multiple mappings across mixed platforms', async () => {
      const job = createJob({ productId: 'product-id' });
      const inventory = new InventoryItemEntity(
        'inventory-id',
        'product-id',
        null,
        100,
        0,
        null,
        new Date()
      );

      inventoryService.getInventory.mockResolvedValue(inventory);
      // Mix platforms across connections so the multi-mapping path explicitly
      // exercises the capability-agnostic loop, not just multiple Allegro
      // connections (#582).
      identifierMapping.getExternalIds.mockResolvedValue([
        {
          entityType: 'Offer',
          platformType: 'allegro',
          connectionId: 'connection-1',
          externalId: 'offer-1',
        },
        {
          entityType: 'Offer',
          platformType: 'shopify',
          connectionId: 'connection-2',
          externalId: 'offer-2',
        },
      ]);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(2);
    });
  });

  describe('execute — ShopProduct write-back fan-out (#1498)', () => {
    const createJob = (payload: {
      productId: string;
      variantId?: string | null;
      inventoryUpdatedAt?: string | null;
    }): SyncJob => ({
      id: 'job-id',
      jobType: 'inventory.propagateToMarketplaces',
      connectionId: '',
      payload: payload as unknown as Record<string, unknown>,
      idempotencyKey: 'key',
      status: 'queued',
      attempts: 0,
      maxAttempts: 10,
      nextRunAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const variantInventory = new InventoryItemEntity(
      'inventory-id',
      'product-id',
      'variant-id',
      25,
      0,
      null,
      new Date()
    );

    const shopMapping = (connectionId: string, externalId: string): ExternalIdMapping => ({
      entityType: 'ShopProduct',
      platformType: 'woocommerce',
      connectionId,
      externalId,
    });

    beforeEach(() => {
      inventoryService.getInventory.mockResolvedValue(variantInventory);
      // #2324 — the variant-keyed path reads the seam; keep the same number the
      // legacy single-row fixture carried so the key assertions are unchanged.
      mockAvailability(25);
      jobEnqueue.enqueueJob.mockResolvedValue({ jobId: 'enqueued-job-id', isExisting: false });
    });

    it('should enqueue a quantity update for a ShopProduct mapping when the connection has OfferManager enabled', async () => {
      const job = createJob({
        productId: 'product-id',
        variantId: 'variant-id',
        inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
      });
      mockMappings({ ShopProduct: [shopMapping('wc-connection', '123')] });
      integrationsService.listCapabilityAdapters.mockResolvedValue([
        makeWriteBackTarget('wc-connection', ['OfferManager', 'ProductPublisher']),
      ] as never);

      await handler.execute(job);

      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('ShopProduct', 'variant-id');
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          jobType: 'marketplace.offerQuantity.update',
          connectionId: 'wc-connection',
          payload: expect.objectContaining({ schemaVersion: 1, offerId: '123', quantity: 25 }),
          idempotencyKey:
            'inventory:wc-connection:product-id:variant-id:25:2026-01-01T12:00:00.000Z:shop:123',
        })
      );
    });

    it('should enqueue both branches with distinct idempotency keys when Offer and ShopProduct mappings share a connection', async () => {
      const job = createJob({
        productId: 'product-id',
        variantId: 'variant-id',
        inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
      });
      mockMappings({
        Offer: [
          {
            entityType: 'Offer',
            platformType: 'woocommerce',
            connectionId: 'wc-connection',
            externalId: '123',
          },
        ],
        ShopProduct: [shopMapping('wc-connection', '123')],
      });
      integrationsService.listCapabilityAdapters.mockResolvedValue([
        makeWriteBackTarget('wc-connection', ['OfferManager']),
      ] as never);

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(2);
      const keys = jobEnqueue.enqueueJob.mock.calls.map(
        ([request]) => (request as { idempotencyKey: string }).idempotencyKey
      );
      expect(new Set(keys).size).toBe(2);
      expect(keys).toContain(
        'inventory:wc-connection:product-id:variant-id:25:2026-01-01T12:00:00.000Z:offer:123'
      );
      expect(keys).toContain(
        'inventory:wc-connection:product-id:variant-id:25:2026-01-01T12:00:00.000Z:shop:123'
      );
    });

    it('should skip ShopProduct mappings when the connection does not have OfferManager enabled', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockMappings({ ShopProduct: [shopMapping('publish-only-connection', '123')] });
      // publish-only connection: not returned by listCapabilityAdapters at all
      integrationsService.listCapabilityAdapters.mockResolvedValue([] as never);

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should never target the inventory-master connection even when OfferManager is enabled (authority guard)', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockMappings({
        ShopProduct: [
          shopMapping('master-connection', '111'),
          shopMapping('destination-connection', '222'),
        ],
      });
      integrationsService.listCapabilityAdapters.mockResolvedValue([
        makeWriteBackTarget('master-connection', ['OfferManager', 'InventoryMaster']),
        makeWriteBackTarget('destination-connection', ['OfferManager']),
      ] as never);

      await handler.execute(job);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'destination-connection' })
      );
    });

    it('should skip the ShopProduct branch entirely for legacy product-level rows (variantId null)', async () => {
      const job = createJob({ productId: 'product-id' });
      mockMappings({ ShopProduct: [shopMapping('wc-connection', '123')] });

      await handler.execute(job);

      expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('Offer', 'product-id');
      expect(identifierMapping.getExternalIds).not.toHaveBeenCalledWith(
        'ShopProduct',
        expect.anything()
      );
      expect(integrationsService.listCapabilityAdapters).not.toHaveBeenCalled();
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should not query connections when there are no ShopProduct mappings', async () => {
      const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
      mockMappings({});

      await handler.execute(job);

      expect(integrationsService.listCapabilityAdapters).not.toHaveBeenCalled();
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });
    describe('sale holds and grouped shop products (#3962)', () => {
      /** Route getExternalIds by entityType AND internal id, so the parent lookup is distinct. */
      const mockMappingsById = (
        byKey: Partial<Record<string, ExternalIdMapping[]>>
      ): void => {
        identifierMapping.getExternalIds.mockImplementation((entityType: string, id: string) =>
          Promise.resolve(byKey[`${entityType}:${id}`] ?? [])
        );
      };

      const heldListing = (connectionId: string, externalId: string): ListingSaleHold =>
        ({ connectionId, externalId }) as unknown as ListingSaleHold;

      const offerMapping = (connectionId: string, externalId: string): ExternalIdMapping => ({
        entityType: 'Offer',
        platformType: 'allegro',
        connectionId,
        externalId,
      });

      const enqueuedOfferIds = (): string[] =>
        jobEnqueue.enqueueJob.mock.calls.map(
          ([request]) => (request.payload as { offerId: string }).offerId
        );

      it('should skip the ShopProduct branch when the variant is stale', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        productsService.getVariant.mockResolvedValue({
          id: 'variant-id',
          productId: 'product-id',
          sku: null,
          attributes: null,
          ean: null,
          gtin: null,
          isStale: true,
          staleAt: new Date(),
        });
        mockMappingsById({ 'ShopProduct:variant-id': [shopMapping('wc-connection', '123')] });
        integrationsService.listCapabilityAdapters.mockResolvedValue([
          makeWriteBackTarget('wc-connection', ['OfferManager']),
        ] as never);

        await handler.execute(job);

        expect(identifierMapping.getExternalIds).not.toHaveBeenCalledWith(
          'ShopProduct',
          'variant-id'
        );
        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should skip an offer with an active sale hold and still write the others when holds exist', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        mockMappingsById({
          'Offer:variant-id': [
            offerMapping('allegro-1', 'offer-held'),
            offerMapping('allegro-1', 'offer-live'),
          ],
        });
        listingSaleStatus.findActiveHolds.mockImplementation(
          (refs: { entityType: string; externalId: string; connectionId: string }[]) =>
            Promise.resolve(
              refs
                .filter((r) => r.externalId === 'offer-held')
                .map((r) => heldListing(r.connectionId, r.externalId))
            )
        );

        await handler.execute(job);

        expect(listingSaleStatus.findActiveHolds).toHaveBeenCalledWith([
          { connectionId: 'allegro-1', entityType: 'Offer', externalId: 'offer-held' },
          { connectionId: 'allegro-1', entityType: 'Offer', externalId: 'offer-live' },
        ]);
        expect(enqueuedOfferIds()).toEqual(['offer-live']);
      });

      it('should skip a shop product with an active sale hold when holds exist on the shop branch', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        mockMappingsById({
          'ShopProduct:variant-id': [
            shopMapping('wc-connection', '123'),
            shopMapping('wc-connection', '456'),
          ],
        });
        integrationsService.listCapabilityAdapters.mockResolvedValue([
          makeWriteBackTarget('wc-connection', ['OfferManager']),
        ] as never);
        listingSaleStatus.findActiveHolds.mockImplementation(
          (refs: { entityType: string; externalId: string; connectionId: string }[]) =>
            Promise.resolve(
              refs
                .filter((r) => r.entityType === 'ShopProduct' && r.externalId === '123')
                .map((r) => heldListing(r.connectionId, r.externalId))
            )
        );

        await handler.execute(job);

        expect(listingSaleStatus.findActiveHolds).toHaveBeenCalledWith([
          { connectionId: 'wc-connection', entityType: 'ShopProduct', externalId: '123' },
          { connectionId: 'wc-connection', entityType: 'ShopProduct', externalId: '456' },
        ]);
        expect(enqueuedOfferIds()).toEqual(['456']);
      });

      it('should enqueue nothing on the shop branch when every shop listing is held', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        mockMappingsById({ 'ShopProduct:variant-id': [shopMapping('wc-connection', '123')] });
        listingSaleStatus.findActiveHolds.mockResolvedValue([heldListing('wc-connection', '123')]);

        await handler.execute(job);

        expect(integrationsService.listCapabilityAdapters).not.toHaveBeenCalled();
        expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
      });

      it('should carry the parent product id as externalParentId when the shop listing is a variation', async () => {
        const job = createJob({
          productId: 'product-id',
          variantId: 'variant-id',
          inventoryUpdatedAt: '2026-01-01T12:00:00.000Z',
        });
        mockMappingsById({
          'ShopProduct:variant-id': [shopMapping('wc-connection', '123')],
          'ShopProduct:product-id': [
            shopMapping('other-connection', '900'),
            shopMapping('wc-connection', '100'),
          ],
        });
        integrationsService.listCapabilityAdapters.mockResolvedValue([
          makeWriteBackTarget('wc-connection', ['OfferManager']),
        ] as never);

        await handler.execute(job);

        expect(identifierMapping.getExternalIds).toHaveBeenCalledWith('ShopProduct', 'product-id');
        expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
          expect.objectContaining({
            connectionId: 'wc-connection',
            payload: expect.objectContaining({
              offerId: '123',
              quantity: 25,
              externalParentId: '100',
            }),
          })
        );
      });

      it('should omit externalParentId when the shop listing has no parent mapping on its connection', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        mockMappingsById({
          'ShopProduct:variant-id': [shopMapping('wc-connection', '123')],
          'ShopProduct:product-id': [shopMapping('other-connection', '900')],
        });
        integrationsService.listCapabilityAdapters.mockResolvedValue([
          makeWriteBackTarget('wc-connection', ['OfferManager']),
        ] as never);

        await handler.execute(job);

        expect(jobEnqueue.enqueueJob).toHaveBeenCalledTimes(1);
        const [request] = jobEnqueue.enqueueJob.mock.calls[0];
        expect((request as { payload: Record<string, unknown> }).payload).not.toHaveProperty(
          'externalParentId'
        );
      });

      it('should not ask for sale holds when there are no mappings', async () => {
        const job = createJob({ productId: 'product-id', variantId: 'variant-id' });
        mockMappingsById({});

        await handler.execute(job);

        expect(listingSaleStatus.findActiveHolds).not.toHaveBeenCalled();
      });
    });
  });
});
