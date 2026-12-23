/**
 * Stock sync of a product the catalogue has not written yet (#4610)
 *
 * The catalogue sync creates a page's identifier mappings before it writes the
 * products, so the stock sweep can reach a mapping that has no `products` row.
 * `inventory_items.productId` references that row, so the stock cannot be
 * stored yet. These tests assert that the master is not asked for it and that a
 * later page stores it once the product exists.
 *
 * Runs against real Postgres because the foreign key is the subject.
 *
 * @module apps/worker/test/integration
 */
import { randomUUID } from 'crypto';
import type { DataSource } from 'typeorm';
import type { WorkerIntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import type { IMasterInventorySyncService, InventoryMasterPort } from '@openlinker/core/inventory';
import { MASTER_INVENTORY_SYNC_SERVICE_TOKEN } from '@openlinker/core/inventory';
import { IdentifierMappingOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { InventoryItemOrmEntity } from '@openlinker/core/inventory/orm-entities';
import { ProductOrmEntity } from '@openlinker/core/products/orm-entities';

describe('Stock sync of a product without a catalogue row (integration)', () => {
  let harness: WorkerIntegrationTestHarness;
  let dataSource: DataSource;
  let service: IMasterInventorySyncService;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
    service = harness.get<IMasterInventorySyncService>(MASTER_INVENTORY_SYNC_SERVICE_TOKEN);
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

  const seedMapping = async (connectionId: string, externalId: string): Promise<string> => {
    const repository = dataSource.getRepository(IdentifierMappingOrmEntity);
    const internalId = `ol_product_${randomUUID().replace(/-/g, '')}`;
    await repository.save(
      repository.create({
        entityType: 'Product',
        internalId,
        externalId,
        platformType: 'prestashop',
        connectionId,
        context: null,
      })
    );
    return internalId;
  };

  const seedProduct = async (id: string): Promise<void> => {
    const repository = dataSource.getRepository(ProductOrmEntity);
    await repository.save(repository.create({ id, name: `Product ${id}`, sku: null }));
  };

  const stubMaster = (): jest.Mock => {
    const listInventory = jest.fn().mockImplementation((productId: string) =>
      Promise.resolve([
        {
          id: `adapter-${productId}`,
          productId,
          quantity: 5,
          reserved: 0,
          available: 5,
          updatedAt: new Date(),
        },
      ])
    );
    jest
      .spyOn(
        harness.get<IIntegrationsService>(INTEGRATIONS_SERVICE_TOKEN),
        'getCapabilityAdapter'
      )
      .mockResolvedValue({ listInventory } as unknown as InventoryMasterPort);
    return listInventory;
  };

  it('should read the master only for the products that have a catalogue row, and store the rest once they do', async () => {
    const connection = await createTestConnection(dataSource, {
      platformType: 'prestashop',
      status: 'active',
      credentialsRef: 'x',
      adapterKey: 'prestashop.webservice.v1',
    });
    const catalogued = await seedMapping(connection.id, '1');
    const uncatalogued = await seedMapping(connection.id, '2');
    await seedProduct(catalogued);
    const listInventory = stubMaster();

    const first = await service.syncFromMasterByExternalIds(connection.id, ['1', '2']);

    expect(first.failures).toEqual([]);
    expect(first.skippedExternalIds).toEqual(['2']);
    expect(listInventory.mock.calls).toEqual([[catalogued]]);

    await seedProduct(uncatalogued);
    const second = await service.syncFromMasterByExternalIds(connection.id, ['1', '2']);

    expect(second.skippedExternalIds).toEqual([]);
    const stored = await dataSource
      .getRepository(InventoryItemOrmEntity)
      .findOneByOrFail({ productId: uncatalogued });
    expect(stored.availableQuantity).toBe(5);
  });

  it('should not read the master for a single product without a catalogue row', async () => {
    const connection = await createTestConnection(dataSource, {
      platformType: 'prestashop',
      status: 'active',
      credentialsRef: 'x',
      adapterKey: 'prestashop.webservice.v1',
    });
    await seedMapping(connection.id, '2');
    const listInventory = stubMaster();

    const result = await service.syncFromMasterByExternalId(connection.id, '2');

    expect(result.skipped).toBe('product-not-synced');
    expect(listInventory).not.toHaveBeenCalled();
  });
});
