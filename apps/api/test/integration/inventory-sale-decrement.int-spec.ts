/**
 * Inventory Sale Decrement — against a real database (#3453)
 *
 * **This must be an int-spec, not only a unit spec.** The at-most-once guarantee
 * is the UNIQUE index on `inventory_sale_decrements."idempotencyKey"` and the
 * conditional `ON CONFLICT … DO UPDATE … WHERE status = 'retryable'` that claims
 * against it. A mocked repository can prove the service CALLS `claim`, but only a
 * real database can prove N overlapping claims produce exactly ONE adapter call —
 * a `SELECT`-then-`INSERT` would pass every unit spec and enforce nothing at READ
 * COMMITTED, where the conflicting row is a phantom until it exists.
 *
 * The service is built from the app's REAL repositories and a REAL
 * `InventoryService`; only the product master adapter is faked, because what is
 * being proved is OpenLinker's side of the boundary. The job queue is spied on
 * rather than stubbed out of the graph, so the propagation enqueue asserted below
 * is the one `InventoryService.setInventory` really makes.
 *
 * @module apps/api/test/integration
 */
import type { DataSource } from 'typeorm';

import {
  buildUnroutedSaleWorkId,
  INVENTORY_REPOSITORY_TOKEN,
  INVENTORY_SALE_DECREMENT_REPOSITORY_TOKEN,
  INVENTORY_SERVICE_TOKEN,
  InventorySaleDecrementService,
  RESERVATION_SERVICE_TOKEN,
  type IInventoryService,
  type IReservationService,
  type InventoryAdjustmentResult,
} from '@openlinker/core/inventory';
import { InventoryItemOrmEntity } from '@openlinker/core/inventory/orm-entities';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import {
  SYNC_JOB_QUEUE_TOKEN,
  SYNC_LOCK_TOKEN,
  type SyncJobQueuePort,
  type SyncLockPort,
} from '@openlinker/core/sync';

import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

const SHOP = '11111111-1111-1111-1111-111111111111';
const ALLEGRO = '22222222-2222-2222-2222-222222222222';

async function seedPosition(
  dataSource: DataSource,
  available: number
): Promise<{ productId: string; variantId: string; inventoryItemId: string }> {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const productId = `ol_product_sale_${suffix}`;
  const variantId = `ol_variant_sale_${suffix}`;
  const inventoryItemId = `ol_inventory_sale_${suffix}`;

  const products = dataSource.getRepository(ProductOrmEntity);
  await products.save(
    products.create({ id: productId, name: `Sale ${suffix}`, sku: null, price: null })
  );
  const variants = dataSource.getRepository(ProductVariantOrmEntity);
  await variants.save(
    variants.create({ id: variantId, productId, sku: null, attributes: null, ean: null, gtin: null })
  );
  const inventory = dataSource.getRepository(InventoryItemOrmEntity);
  await inventory.save(
    inventory.create({
      id: inventoryItemId,
      productId,
      productVariantId: variantId,
      availableQuantity: available,
      reservedQuantity: 0,
      locationId: null,
      isStale: false,
      sourceConnectionId: SHOP,
    })
  );

  return { productId, variantId, inventoryItemId };
}

describe('Inventory sale decrement (#3453)', () => {
  let harness: IntegrationTestHarness;
  let service: InventorySaleDecrementService;
  let reservations: IReservationService;
  let adjustInventory: jest.Mock;
  let enqueueSpy: jest.SpyInstance;

  beforeAll(async () => {
    harness = await getTestHarness();
  }, 180000);

  afterAll(async () => {
    await teardownTestHarness();
  });

  beforeEach(async () => {
    await resetTestHarness();
    const app = harness.getApp();

    // The product master: `available` counts down like a real shop's stock.
    let masterStock = 1;
    adjustInventory = jest.fn(({ quantity }: { quantity: number }) => {
      masterStock = Math.max(0, masterStock + quantity);
      return Promise.resolve({
        id: 'master',
        productId: 'x',
        quantity: masterStock,
        reserved: 0,
        available: masterStock,
        // The adapter admits it CANNOT dedupe — the Postgres claim is the only guard.
        adjustmentOutcome: { disposition: 'applied', idempotency: 'unsupported', appliedAt: null },
      } satisfies InventoryAdjustmentResult);
    });
    const integrations = {
      getCapabilityAdapter: jest.fn(() =>
        Promise.resolve({
          adjustInventory,
          listInventory: jest.fn(() => Promise.resolve([])),
        })
      ),
    } as unknown as IIntegrationsService;

    const queue = app.get<SyncJobQueuePort>(SYNC_JOB_QUEUE_TOKEN);
    enqueueSpy = jest.spyOn(queue, 'enqueue').mockResolvedValue('job-id');

    // Typed through the constructor rather than by importing the ports:
    // `*RepositoryPort` is an intra-context contract the cross-context guard denies.
    type Deps = ConstructorParameters<typeof InventorySaleDecrementService>;
    reservations = app.get<IReservationService>(RESERVATION_SERVICE_TOKEN);
    service = new InventorySaleDecrementService(
      app.get<Deps[0]>(INVENTORY_REPOSITORY_TOKEN),
      app.get<Deps[1]>(INVENTORY_SALE_DECREMENT_REPOSITORY_TOKEN, { strict: false }),
      app.get<IInventoryService>(INVENTORY_SERVICE_TOKEN),
      integrations,
      app.get<SyncLockPort>(SYNC_LOCK_TOKEN),
      reservations,
      // No master here composes a bundle natively.
      { isNativeBundleInMaster: jest.fn(() => Promise.resolve(false)) } as unknown as Deps[6]
    );
  });

  afterEach(() => {
    enqueueSpy.mockRestore();
  });

  const decrement = (productId: string, variantId: string, workId = 'ol_work_sale') =>
    service.decrementForWork({
      orderId: 'ol_order_sale',
      workId,
      orderSourceConnectionId: ALLEGRO,
      locationId: null,
      lines: [{ orderLineId: 'line-1', productId, productVariantId: variantId, quantity: 1 }],
    });

  // The issue's regression: the last unit sells on Allegro with the OMS on.
  it('should take the product master to 0 and propagate it when the last unit sells', async () => {
    const dataSource = harness.getDataSource();
    const { productId, variantId, inventoryItemId } = await seedPosition(dataSource, 1);

    const result = await decrement(productId, variantId);

    expect(result.lines[0]).toMatchObject({ status: 'applied', ownerConnectionId: SHOP });
    expect(adjustInventory).toHaveBeenCalledWith(
      expect.objectContaining({
        productId,
        variantId,
        quantity: -1,
        reason: 'order_sale',
        idempotencyKey: `sale:${SHOP}:ol_work_sale:line-1`,
      })
    );

    const row = await dataSource
      .getRepository(InventoryItemOrmEntity)
      .findOneOrFail({ where: { id: inventoryItemId } });
    expect(row.availableQuantity).toBe(0);

    // Straight away, from the owner — the marketplaces are told the unit is gone.
    const propagations = (
      enqueueSpy.mock.calls as [
        { type: string; connectionId: string; payload: Record<string, unknown> },
      ][]
    )
      .map(([request]) => request)
      .filter((request) => request.type === 'inventory.propagateToMarketplaces');
    expect(propagations).toHaveLength(1);
    expect(propagations[0].connectionId).toBe(SHOP);
    expect(propagations[0].payload).toMatchObject({ productId, variantId });
  });

  it('should never decrement twice on replays, even though the adapter cannot dedupe', async () => {
    const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

    await decrement(productId, variantId);
    await decrement(productId, variantId);
    await decrement(productId, variantId);

    expect(adjustInventory).toHaveBeenCalledTimes(1);
  });

  it('should cross the boundary exactly once across N overlapping runs', async () => {
    const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

    // Deterministic without a lock-step harness because the guarantee is the
    // database's: whichever INSERT commits second conflicts. `1`, not `>= 1`.
    await Promise.all(Array.from({ length: 8 }, () => decrement(productId, variantId)));

    expect(adjustInventory).toHaveBeenCalledTimes(1);
    const rows = await harness
      .getDataSource()
      .query<{ status: string }[]>(
        `SELECT "status" FROM "inventory_sale_decrements" WHERE "workId" = 'ol_work_sale'`
      );
    expect(rows).toHaveLength(1);
  });

  it('should decrement a different work for the same line independently', async () => {
    const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

    await decrement(productId, variantId, 'ol_work_a');
    await decrement(productId, variantId, 'ol_work_b');

    expect(adjustInventory).toHaveBeenCalledTimes(2);
  });

  it('should persist the skip when the order came from the product master itself', async () => {
    const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

    const result = await service.decrementForWork({
      orderId: 'ol_order_sale',
      workId: 'ol_work_sale',
      orderSourceConnectionId: SHOP,
      locationId: null,
      lines: [{ orderLineId: 'line-1', productId, productVariantId: variantId, quantity: 1 }],
    });

    expect(result.lines[0]).toMatchObject({ status: 'skipped', reason: 'source-is-owner' });
    expect(adjustInventory).not.toHaveBeenCalled();
    const [row] = await harness
      .getDataSource()
      .query<{ status: string; reason: string }[]>(
        `SELECT "status", "reason" FROM "inventory_sale_decrements"`
      );
    expect(row).toEqual({ status: 'skipped', reason: 'source-is-owner' });
  });

  // The cross-path rule reads what `findByOrderId` returns: a bundle component
  // lowered while the order was unrouted (OMS off) must not be lowered again by
  // the routed work of the same order, and the other way round.
  describe('the same order lowered once unrouted and once routed', () => {
    const mirror = (productId: string, variantId: string) =>
      service.decrementForWork({
        orderId: 'ol_order_sale',
        workId: buildUnroutedSaleWorkId('mirror', SHOP),
        orderSourceConnectionId: ALLEGRO,
        bundleLineOwners: [SHOP],
        onlyOwnerConnectionId: SHOP,
        locationId: null,
        lines: [
          {
            orderLineId: 'line-1',
            productId,
            productVariantId: variantId,
            quantity: 1,
            bundleProductId: 'ol_product_bundle',
          },
        ],
      });

    it('should skip the routed work when the unrouted path already lowered the line', async () => {
      const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

      expect((await mirror(productId, variantId)).lines[0]).toMatchObject({ status: 'applied' });
      const routed = await decrement(productId, variantId);

      expect(routed.lines[0]).toMatchObject({ status: 'skipped', reason: 'order-in-owner' });
      expect(adjustInventory).toHaveBeenCalledTimes(1);
    });

    it('should skip the unrouted path when the routed work already lowered the line', async () => {
      const { productId, variantId } = await seedPosition(harness.getDataSource(), 5);

      expect((await decrement(productId, variantId)).lines[0]).toMatchObject({ status: 'applied' });
      const unrouted = await mirror(productId, variantId);

      expect(unrouted.lines[0]).toMatchObject({ status: 'skipped', reason: 'order-in-owner' });
      expect(adjustInventory).toHaveBeenCalledTimes(1);
    });
  });

  // #3480 — the routed order's hold is `published` from the moment it is routed,
  // and must stop counting exactly when the master itself is lower.
  describe('the routed order\'s hold (#3480)', () => {
    const holdFor = async (productId: string, variantId: string): Promise<void> => {
      await reservations.reserveForOrder({
        orderRecordId: 'ol_order_sale',
        atpEffect: 'published',
        lines: [{ orderLineId: 'line-1', productId, productVariantId: variantId, quantity: 1 }],
      });
    };

    const holdState = async (
      inventoryItemId: string
    ): Promise<{ status: string; olReserved: number }> => {
      const [reservation] = await harness
        .getDataSource()
        .query<{ status: string }[]>(
          `SELECT "status" FROM "reservations" WHERE "orderRecordId" = 'ol_order_sale'`
        );
      const [position] = await harness
        .getDataSource()
        .query<{ olReservedQuantity: number }[]>(
          `SELECT "olReservedQuantity" FROM "inventory_items" WHERE "id" = $1`,
          [inventoryItemId]
        );
      return { status: reservation.status, olReserved: Number(position.olReservedQuantity) };
    };

    it('should consume the hold and clear the reserved count once the decrement lands', async () => {
      const { productId, variantId, inventoryItemId } = await seedPosition(
        harness.getDataSource(),
        1
      );
      await holdFor(productId, variantId);
      expect(await holdState(inventoryItemId)).toEqual({ status: 'held', olReserved: 1 });

      await decrement(productId, variantId);

      // Counted once: the master is at 0 and nothing is reserved on top of it,
      // so no shortfall (reserved > available) can open for this order.
      expect(await holdState(inventoryItemId)).toEqual({ status: 'consumed', olReserved: 0 });
    });

    it('should keep the hold while a failed decrement is in doubt', async () => {
      const { productId, variantId, inventoryItemId } = await seedPosition(
        harness.getDataSource(),
        1
      );
      await holdFor(productId, variantId);
      adjustInventory.mockRejectedValueOnce(new Error('PrestaShop answered 500'));

      await decrement(productId, variantId);

      expect(await holdState(inventoryItemId)).toEqual({ status: 'held', olReserved: 1 });
    });

    // #3491 review: a failed hold-close must be REACHABLE by a retry, not just
    // described as one — the decrement already landed, so the only thing left
    // to heal is the hold, and only a replay of a SETTLED row can heal it.
    it('should report a failed hold-close, and heal it on the very next run', async () => {
      const { productId, variantId, inventoryItemId } = await seedPosition(
        harness.getDataSource(),
        1
      );
      await holdFor(productId, variantId);
      const closeSpy = jest
        .spyOn(reservations, 'closeForOrder')
        .mockRejectedValueOnce(new Error('lock timeout'));

      const first = await decrement(productId, variantId);

      // The decrement is durable and NOT re-sent, even though the run is
      // reported as needing a retry.
      expect(first.lines[0]).toMatchObject({ status: 'applied' });
      expect(first.holdCloseFailedLineIds).toEqual(['line-1']);
      expect(await holdState(inventoryItemId)).toEqual({ status: 'held', olReserved: 1 });

      closeSpy.mockRestore();
      const second = await decrement(productId, variantId);

      expect(adjustInventory).toHaveBeenCalledTimes(1);
      expect(second.holdCloseFailedLineIds).toEqual([]);
      expect(await holdState(inventoryItemId)).toEqual({ status: 'consumed', olReserved: 0 });
    });
  });

  it('should store a positive quantity only', async () => {
    await expect(
      harness.getDataSource().query(
        `INSERT INTO "inventory_sale_decrements"
           ("idempotencyKey","orderId","workId","orderLineId","productId","quantity","status")
         VALUES ('k','o','w','l','p',0,'pending')`
      )
    ).rejects.toThrow();
  });
});
