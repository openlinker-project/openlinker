/**
 * Stock sending switched off on a channel (#4775)
 *
 * The propagation path end to end against a real database:
 *
 *  1. A channel with `config.sendStock: false` gets the ordinary
 *     `marketplace.offerQuantity.update` job from the fan-out, but the write
 *     choke point (`InventorySyncService.updateOfferQuantities`) reads the
 *     switch from the persisted connection row, calls no adapter, and records
 *     a `skipped` push with `errorCode: 'stock_sending_off'` in
 *     `channel_quantity_pushes`.
 *  2. A variant with no inventory position and no `InventoryMaster` claiming
 *     its product gets no quantity job at all: its zero was never reported.
 *
 * @module apps/worker/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { WorkerIntegrationTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { JOB_ENQUEUE_TOKEN } from '@openlinker/core/sync';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { INVENTORY_SYNC_SERVICE_TOKEN } from '@openlinker/core/inventory';
import type { IInventorySyncService } from '@openlinker/core/inventory';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { IdentifierMappingOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';

interface EnqueuedJob {
  jobType: string;
  connectionId: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}

describe('Stock sending switched off on a channel (#4775)', () => {
  let harness: WorkerIntegrationTestHarness;
  let dataSource: DataSource;
  let jobEnqueue: JobEnqueuePort;
  let integrationsService: IIntegrationsService;
  let inventorySync: IInventorySyncService;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
    jobEnqueue = harness.get(JOB_ENQUEUE_TOKEN);
    integrationsService = harness.get(INTEGRATIONS_SERVICE_TOKEN);
    inventorySync = harness.get(INVENTORY_SYNC_SERVICE_TOKEN);
  });

  beforeEach(async () => {
    await resetTestHarness();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function seedVariantWithOffer(destinationConnectionId: string): Promise<{
    productId: string;
    variantId: string;
  }> {
    const suffix = randomUUID().replace(/-/g, '');
    const productId = `ol_product_${suffix}`;
    const variantId = `ol_variant_${suffix}`;
    await dataSource
      .getRepository(ProductOrmEntity)
      .save({ id: productId, name: 'Switched channel' } as ProductOrmEntity);
    await dataSource
      .getRepository(ProductVariantOrmEntity)
      .save({ id: variantId, productId, sku: `SKU-${suffix.slice(0, 6)}` } as ProductVariantOrmEntity);
    const mappings = dataSource.getRepository(IdentifierMappingOrmEntity);
    await mappings.save(
      mappings.create({
        entityType: 'Offer',
        internalId: variantId,
        externalId: 'offer-1',
        platformType: 'allegro',
        connectionId: destinationConnectionId,
        context: null,
      })
    );
    return { productId, variantId };
  }

  it('should call no adapter and record a skipped push when the channel stock sending is off', async () => {
    const destination = await createTestConnection(dataSource, {
      platformType: 'allegro',
      adapterKey: 'allegro.publicapi.v1',
      status: 'active',
      config: { sendStock: false },
    });
    const adapterLookup = jest.spyOn(integrationsService, 'getCapabilityAdapter');

    const result = await inventorySync.updateOfferQuantities(destination.id, {
      items: [
        {
          offerId: 'offer-1',
          quantity: 7,
          observedAt: '2026-12-31T10:00:00.000Z',
          productVariantId: 'ol_variant_x',
        },
      ],
    });

    expect(result).toEqual({ succeeded: [], failed: [] });
    expect(adapterLookup).not.toHaveBeenCalled();
    const rows: Array<{ outcome: string; errorCode: string | null; quantity: number | null }> =
      await dataSource.query(
        `SELECT outcome, "errorCode", quantity FROM channel_quantity_pushes WHERE "connectionId" = $1`,
        [destination.id]
      );
    expect(rows).toEqual([{ outcome: 'skipped', errorCode: 'stock_sending_off', quantity: null }]);
  });

  it('should enqueue no quantity write for a variant nobody reports stock for', async () => {
    const destination = await createTestConnection(dataSource, {
      platformType: 'allegro',
      adapterKey: 'allegro.publicapi.v1',
      status: 'active',
      config: {},
    });
    const { productId, variantId } = await seedVariantWithOffer(destination.id);

    const captured: EnqueuedJob[] = [];
    jest.spyOn(jobEnqueue, 'enqueueJob').mockImplementation(async (request: unknown) => {
      captured.push(request as EnqueuedJob);
      return { jobId: `captured-${randomUUID()}`, isExisting: false };
    });
    const {
      InventoryPropagateToMarketplacesHandler,
    } = require('../../src/sync/handlers/inventory-propagate-to-marketplaces.handler');
    const outcome = await harness.get(InventoryPropagateToMarketplacesHandler).execute({
      id: `job-${randomUUID()}`,
      jobType: 'inventory.propagateToMarketplaces',
      connectionId: '',
      payload: { productId, variantId, inventoryUpdatedAt: '2026-12-31T12:00:00.000Z' },
      idempotencyKey: `propagate-${randomUUID()}`,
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

    expect(outcome).toEqual({ outcome: 'ok' });
    expect(captured.filter((j) => j.jobType === 'marketplace.offerQuantity.update')).toEqual([]);
  });
});
