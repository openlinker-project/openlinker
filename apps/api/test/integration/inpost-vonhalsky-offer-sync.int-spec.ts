/**
 * InPost Von Halsky batch stock, price and status on real Postgres (#4693)
 *
 * Runs core's stock write, stock restore, price change and read-back services
 * through the real plugin wiring and the plugin's own table. Only InPost is a
 * fake, reached through `global.fetch`. It behaves as Stage did (#4658): a batch
 * item for an offer that does not exist still ends as `SUCCESS`.
 *
 * The SQL of the table is what a unit test cannot prove: the replace of an
 * expected quantity, the version check and two writes at the same time.
 *
 * @module apps/api/test/integration
 */
import { randomUUID } from 'crypto';
import {
  CORE_ENTITY_TYPE,
  IDENTIFIER_MAPPING_SERVICE_TOKEN,
  type IIdentifierMappingService,
} from '@openlinker/core/identifier-mapping';
import { INVENTORY_SYNC_SERVICE_TOKEN, type IInventorySyncService } from '@openlinker/core/inventory';
import { InventoryItemOrmEntity } from '@openlinker/core/inventory/orm-entities';
import {
  DESTINATION_CURRENCY_RESOLUTION_SERVICE_TOKEN,
  OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN,
  OFFER_STOCK_RESTORE_SERVICE_TOKEN,
  PRICE_CHANGE_APPLY_SERVICE_TOKEN,
  type IDestinationCurrencyResolutionService,
  type IOfferQuantityAckReconcileService,
  type IOfferStockRestoreService,
  type IPriceChangeApplyService,
} from '@openlinker/core/listings';
import { ProductOrmEntity, ProductVariantOrmEntity } from '@openlinker/core/products/orm-entities';
import { VONHALSKY_PLATFORM_TYPE } from '@openlinker/integrations-inpost-vonhalsky';
import { FakeInPostOffers } from '@openlinker/integrations-inpost-vonhalsky/__tests__/fake-inpost-offers';
import { ORGANIZATION_ID } from '@openlinker/integrations-inpost-vonhalsky/__tests__/vonhalsky-test.helper';
import type { VonHalskyExpectedStock } from '@openlinker/integrations-inpost-vonhalsky/domain/types/vonhalsky-stock-write.types';
import { VonHalskyPriceWriteOrmEntity } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/entities/vonhalsky-price-write.orm-entity';
import { VonHalskyStockWriteOrmEntity } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/entities/vonhalsky-stock-write.orm-entity';
import { VonHalskyPriceWriteRepository } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/repositories/vonhalsky-price-write.repository';
import { VonHalskyStockWriteRepository } from '@openlinker/integrations-inpost-vonhalsky/infrastructure/persistence/repositories/vonhalsky-stock-write.repository';
import { CreateInpostVonhalskyStockWrites1968501000000 } from '@openlinker/integrations-inpost-vonhalsky/migrations/1968501000000-create-inpost-vonhalsky-stock-writes';
import { CreateInpostVonhalskyPriceWrites1969100000000 } from '@openlinker/integrations-inpost-vonhalsky/migrations/1969100000000-create-inpost-vonhalsky-price-writes';
import type { DataSource } from 'typeorm';

import { createTestOrderRecord } from './fixtures/order.fixtures';
import { loginAsAdmin } from './helpers/test-auth.helper';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

const TABLE = 'inpost_vonhalsky_stock_writes';
const PRICE_TABLE = 'inpost_vonhalsky_price_writes';

describe('InPost Von Halsky offer sync (#4693)', () => {
  let harness: IntegrationTestHarness;
  let dataSource: DataSource;
  let inpost: FakeInPostOffers;
  const originalFetch = global.fetch;

  beforeAll(async () => {
    harness = await getTestHarness();
    dataSource = harness.getDataSource();
  });

  beforeEach(() => {
    inpost = new FakeInPostOffers();
    global.fetch = inpost.fetch as unknown as typeof fetch;
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  function get<T>(token: symbol): T {
    return harness.getApp().get<T>(token, { strict: false });
  }

  async function createConnection(): Promise<string> {
    const token = await loginAsAdmin(harness.getHttp(), dataSource);
    const response = await harness
      .getHttp()
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Von Halsky Stage',
        platformType: VONHALSKY_PLATFORM_TYPE,
        config: { environment: 'stage', organizationId: ORGANIZATION_ID },
        credentials: { clientId: 'client-id', clientSecret: 'client-secret' },
      })
      .expect(201);
    return (response.body as { id: string }).id;
  }

  function rows(connectionId: string): Promise<VonHalskyStockWriteOrmEntity[]> {
    return dataSource
      .getRepository(VonHalskyStockWriteOrmEntity)
      .find({ where: { connectionId }, order: { offerId: 'ASC' } });
  }

  async function row(connectionId: string, offerId: string): Promise<VonHalskyStockWriteOrmEntity> {
    return dataSource
      .getRepository(VonHalskyStockWriteOrmEntity)
      .findOneByOrFail({ connectionId, offerId });
  }

  function writeStock(
    connectionId: string,
    items: Array<{ offerId: string; quantity: number }>,
  ): ReturnType<IInventorySyncService['updateOfferQuantities']> {
    return get<IInventorySyncService>(INVENTORY_SYNC_SERVICE_TOKEN).updateOfferQuantities(connectionId, {
      items,
    });
  }

  function readBack(connectionId: string): ReturnType<IOfferQuantityAckReconcileService['reconcile']> {
    return get<IOfferQuantityAckReconcileService>(OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN).reconcile(
      connectionId,
      50,
    );
  }

  const letTimePass = (connectionId: string): Promise<unknown> =>
    dataSource.query(
      `UPDATE "${TABLE}" SET "sentAt" = "sentAt" - interval '5 minutes' WHERE "connectionId" = $1`,
      [connectionId],
    );

  describe('batch stock', () => {
    it('should confirm written offers and fail lost ones, although InPost reports success', async () => {
      const connectionId = await createConnection();
      inpost.add('a').add('b').add('lost', { stock: { quantity: 9, unit: 'UNIT' } });
      inpost.ignored.add('lost');

      const result = await writeStock(connectionId, [
        { offerId: 'a', quantity: 7 },
        { offerId: 'ghost', quantity: 4 },
        { offerId: 'lost', quantity: 2 },
        { offerId: 'b', quantity: 0 },
      ]);
      expect(result.succeeded).toEqual(['a', 'lost', 'b']);
      expect(result.failed).toMatchObject([{ offerId: 'ghost', errorCode: 'offer_not_found' }]);
      expect((await rows(connectionId)).map(({ offerId, status }) => [offerId, status])).toEqual([
        ['a', 'pending'],
        ['b', 'pending'],
        ['lost', 'pending'],
      ]);

      expect(await readBack(connectionId)).toEqual({ reconciled: 2, stillPending: 1 });
      await letTimePass(connectionId);
      expect(await readBack(connectionId)).toEqual({ reconciled: 1, stillPending: 0 });

      expect(await rows(connectionId)).toMatchObject([
        { offerId: 'a', status: 'confirmed', quantityRead: 7, commandId: 'command-a' },
        { offerId: 'b', status: 'confirmed', quantityRead: 0 },
        {
          offerId: 'lost',
          status: 'failed',
          quantityRead: 9,
          reason: expect.stringContaining('InPost shows 9, but OpenLinker wrote 2') as string,
        },
      ]);
    });

    it('should record a quantity that a sale lowered as lower, not as failed', async () => {
      const connectionId = await createConnection();
      inpost.add('a').add('b');
      await writeStock(connectionId, [
        { offerId: 'a', quantity: 7 },
        { offerId: 'b', quantity: 3 },
      ]);
      inpost.sell('a', 1);
      await letTimePass(connectionId);
      await readBack(connectionId);
      expect(await row(connectionId, 'a')).toMatchObject({ status: 'lower', quantityRead: 6 });
    });
  });

  describe('the table', () => {
    const repository = (): VonHalskyStockWriteRepository =>
      new VonHalskyStockWriteRepository(dataSource.getRepository(VonHalskyStockWriteOrmEntity));
    const expectation = (offerId: string, quantity: number): VonHalskyExpectedStock => ({
      offerId,
      quantity,
      quantityBefore: null,
    });

    it('should replace the expected quantity and everything known about the old one', async () => {
      const connectionId = randomUUID();
      const [first] = await repository().expect(connectionId, [
        { offerId: 'a', quantity: 5, quantityBefore: 1 },
      ]);
      await repository().markSent([{ id: first.id, version: first.version, commandId: 'command-1' }]);
      await repository().settle([
        { id: first.id, version: first.version, status: 'failed', quantityRead: 9, reason: 'old' },
      ]);

      const [second] = await repository().expect(connectionId, [expectation('a', 6)]);
      expect(second).toMatchObject({
        id: first.id,
        version: 2,
        quantity: 6,
        quantityBefore: null,
        status: 'pending',
        commandId: null,
        sentAt: null,
        quantityRead: null,
        reason: null,
      });
      expect(await rows(connectionId)).toHaveLength(1);
    });

    it('should ignore a late answer or read of a replaced write', async () => {
      const connectionId = randomUUID();
      const [old] = await repository().expect(connectionId, [expectation('a', 5)]);
      const [current] = await repository().expect(connectionId, [expectation('a', 6)]);

      await repository().markSent([{ id: old.id, version: old.version, commandId: 'late' }]);
      expect(
        await repository().settle([
          { id: old.id, version: old.version, status: 'failed', quantityRead: 1, reason: 'late' },
        ]),
      ).toEqual([]);
      expect(await row(connectionId, 'a')).toMatchObject({ status: 'pending', quantity: 6, commandId: null });

      const outcome = {
        id: current.id,
        version: current.version,
        status: 'confirmed' as const,
        quantityRead: 6,
        reason: null,
      };
      // Two passes read the same offer. Only one of them settles it.
      const settled = await Promise.all([repository().settle([outcome]), repository().settle([outcome])]);
      expect(settled.flat()).toEqual([current.id]);
    });

    it('should keep one row per offer when writes run at the same time', async () => {
      const connectionId = randomUUID();
      const offers = ['a', 'b', 'c', 'd'];
      // Every second batch names the offers in the opposite order. Without a
      // fixed lock order, Postgres ends such a pair with a deadlock.
      const stored = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          repository().expect(
            connectionId,
            (index % 2 === 0 ? offers : [...offers].reverse()).map((id) => expectation(id, index)),
          ),
        ),
      );
      const saved = await rows(connectionId);
      expect(saved.map(({ offerId, version }) => [offerId, version])).toEqual(
        offers.map((offerId) => [offerId, 20]),
      );
      for (const current of saved) {
        const winner = stored
          .flat()
          .find(({ offerId, version }) => offerId === current.offerId && version === 20);
        expect(winner?.quantity).toBe(current.quantity);
      }
    });

    it('should not deadlock when a settle names the offers in the opposite order', async () => {
      const connectionId = randomUUID();
      const offers = Array.from({ length: 50 }, (_, index) => `offer-${String(index).padStart(2, '0')}`);
      for (let round = 0; round < 10; round += 1) {
        const current = await repository().expect(connectionId, offers.map((id) => expectation(id, round)));
        const backwards = [...current].sort((a, b) => (a.offerId < b.offerId ? 1 : -1));
        await Promise.all([
          repository().expect(connectionId, offers.map((id) => expectation(id, round))),
          repository().markSent(backwards.map(({ id, version }) => ({ id, version, commandId: null }))),
          repository().settle(
            backwards.map(({ id, version }) => ({
              id,
              version,
              status: 'confirmed' as const,
              quantityRead: round,
              reason: null,
            })),
          ),
        ]);
      }
      expect(await rows(connectionId)).toHaveLength(offers.length);
    });

    it('should list only the pending writes of the connection, oldest first', async () => {
      const [connectionId, other] = [randomUUID(), randomUUID()];
      await repository().expect(connectionId, [expectation('first', 1)]);
      const [done] = await repository().expect(connectionId, [expectation('done', 1)]);
      await repository().expect(connectionId, [expectation('second', 1)]);
      await repository().expect(other, [expectation('foreign', 1)]);
      await repository().settle([
        { id: done.id, version: done.version, status: 'confirmed', quantityRead: 1, reason: null },
      ]);
      const pending = await repository().findPending(connectionId, 10);
      expect(pending.map(({ offerId }) => offerId)).toEqual(['first', 'second']);
      expect(await repository().findPending(connectionId, 1)).toHaveLength(1);
    });

    it('should get the same shape from the migration as from the entity', async () => {
      const schema = 'vonhalsky_migration_check';
      const migration = new CreateInpostVonhalskyStockWrites1968501000000();
      const runner = dataSource.createQueryRunner();
      const shapeOf = async (name: string): Promise<unknown> => ({
        columns: (await runner.query(
          `SELECT column_name, data_type, is_nullable, column_default
             FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = $2 ORDER BY column_name`,
          [name, TABLE],
        )) as unknown[],
        indexes: (
          (await runner.query(
            `SELECT indexdef FROM pg_indexes
              WHERE schemaname = $1 AND tablename = $2 AND indexname NOT LIKE 'PK_%' ORDER BY indexname`,
            [name, TABLE],
          )) as Array<{ indexdef: string }>
        ).map(({ indexdef }) => indexdef.replace(`${name}.`, '')),
      });
      try {
        await runner.query(`CREATE SCHEMA "${schema}"`);
        await runner.query(`SET search_path TO "${schema}", public`);
        await migration.up(runner);
        const migrated = (await shapeOf(schema)) as { columns: unknown[]; indexes: string[] };
        expect(migrated.columns).toHaveLength(13);
        expect(migrated).toEqual(await shapeOf('public'));
        await migration.down(runner);
        expect(await shapeOf(schema)).toEqual({ columns: [], indexes: [] });
      } finally {
        await runner.query(`SET search_path TO DEFAULT`);
        await runner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await runner.release();
      }
    });
  });

  describe('the price table (#4764)', () => {
    const repository = (): VonHalskyPriceWriteRepository =>
      new VonHalskyPriceWriteRepository(dataSource.getRepository(VonHalskyPriceWriteOrmEntity));

    it('should replace the expected price, and ignore a late answer or read of the old one', async () => {
      const connectionId = randomUUID();
      const [old] = await repository().expect(connectionId, [
        { offerId: 'a', amountMinor: 1250, amountBeforeMinor: 1000 },
      ]);
      const [current] = await repository().expect(connectionId, [
        { offerId: 'a', amountMinor: 1300, amountBeforeMinor: null },
      ]);
      expect(current).toMatchObject({ id: old.id, version: 2, amountMinor: 1300, status: 'pending' });

      await repository().markSent([{ id: old.id, version: old.version, commandId: 'late' }]);
      expect(
        await repository().settle([
          { id: old.id, version: old.version, status: 'failed', amountReadMinor: 1, reason: 'late' },
        ]),
      ).toEqual([]);

      const outcome = {
        id: current.id,
        version: current.version,
        status: 'confirmed' as const,
        amountReadMinor: 1300,
        reason: null,
      };
      const settled = await Promise.all([repository().settle([outcome]), repository().settle([outcome])]);
      expect(settled.flat()).toEqual([current.id]);
      expect(
        await dataSource.getRepository(VonHalskyPriceWriteOrmEntity).find({ where: { connectionId } }),
      ).toMatchObject([{ offerId: 'a', status: 'confirmed', amountReadMinor: 1300, commandId: null }]);
    });

    it('should keep one row per offer when writes run at the same time', async () => {
      const connectionId = randomUUID();
      const offers = ['a', 'b', 'c'];
      await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          repository().expect(
            connectionId,
            (index % 2 === 0 ? offers : [...offers].reverse()).map((offerId) => ({
              offerId,
              amountMinor: 100 + index,
              amountBeforeMinor: null,
            })),
          ),
        ),
      );
      const saved = await dataSource
        .getRepository(VonHalskyPriceWriteOrmEntity)
        .find({ where: { connectionId }, order: { offerId: 'ASC' } });
      expect(saved.map(({ offerId, version }) => [offerId, version])).toEqual(
        offers.map((offerId) => [offerId, 10]),
      );
    });

    it('should get the same shape from the migration as from the entity', async () => {
      const schema = 'vonhalsky_price_migration_check';
      const migration = new CreateInpostVonhalskyPriceWrites1969100000000();
      const runner = dataSource.createQueryRunner();
      const shapeOf = async (name: string): Promise<unknown> => ({
        columns: (await runner.query(
          `SELECT column_name, data_type, is_nullable, column_default
             FROM information_schema.columns
            WHERE table_schema = $1 AND table_name = $2 ORDER BY column_name`,
          [name, PRICE_TABLE],
        )) as unknown[],
        indexes: (
          (await runner.query(
            `SELECT indexdef FROM pg_indexes
              WHERE schemaname = $1 AND tablename = $2 AND indexname NOT LIKE 'PK_%' ORDER BY indexname`,
            [name, PRICE_TABLE],
          )) as Array<{ indexdef: string }>
        ).map(({ indexdef }) => indexdef.replace(`${name}.`, '')),
      });
      try {
        await runner.query(`CREATE SCHEMA "${schema}"`);
        await runner.query(`SET search_path TO "${schema}", public`);
        await migration.up(runner);
        const migrated = (await shapeOf(schema)) as { columns: unknown[]; indexes: string[] };
        expect(migrated.columns).toHaveLength(13);
        expect(migrated).toEqual(await shapeOf('public'));
        await migration.down(runner);
        expect(await shapeOf(schema)).toEqual({ columns: [], indexes: [] });
      } finally {
        await runner.query(`SET search_path TO DEFAULT`);
        await runner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await runner.release();
      }
    });
  });

  describe('with a linked offer', () => {
    async function linkOffer(
      connectionId: string,
      offerId: string,
      stock: number,
      existingVariantId?: string,
    ): Promise<{ variantId: string }> {
      if (existingVariantId !== undefined) {
        await get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN).createMapping(
          CORE_ENTITY_TYPE.Offer,
          offerId,
          connectionId,
          existingVariantId,
        );
        return { variantId: existingVariantId };
      }
      const suffix = randomUUID().replace(/-/g, '');
      const [productId, variantId] = [`ol_product_${suffix}`, `ol_variant_${suffix}`];
      const products = dataSource.getRepository(ProductOrmEntity);
      await products.save(products.create({ id: productId, name: 'Shoes', sku: null, price: null }));
      const variants = dataSource.getRepository(ProductVariantOrmEntity);
      await variants.save(
        variants.create({ id: variantId, productId, sku: null, attributes: null, ean: null, gtin: null }),
      );
      const items = dataSource.getRepository(InventoryItemOrmEntity);
      await items.save(
        items.create({
          id: `ol_inventoryitem_${suffix}`,
          productId,
          productVariantId: variantId,
          availableQuantity: stock,
          reservedQuantity: 0,
          olReservedQuantity: 0,
          locationId: null,
          sourceConnectionId: randomUUID(),
          isStale: false,
        }),
      );
      await get<IIdentifierMappingService>(IDENTIFIER_MAPPING_SERVICE_TOKEN).createMapping(
        CORE_ENTITY_TYPE.Offer,
        offerId,
        connectionId,
        variantId,
      );
      return { variantId };
    }

    it('should put the units of a closed order back on the offer', async () => {
      const connectionId = await createConnection();
      const { variantId } = await linkOffer(connectionId, 'offer-1', 12);
      // Two units were sold and refunded. InPost kept the lower number.
      inpost.add('offer-1', { stock: { quantity: 10, unit: 'PAIR' } });
      const order = await createTestOrderRecord(dataSource, {
        sourceConnectionId: connectionId,
        orderSnapshot: { items: [{ id: 'line-1', variantId, quantity: 2, price: 10 }] },
      });

      const result = await get<IOfferStockRestoreService>(
        OFFER_STOCK_RESTORE_SERVICE_TOKEN,
      ).restoreStockForCancelledOrder(connectionId, order.internalOrderId);

      expect(result).toMatchObject({ outcome: 'restored', offersRestored: 1 });
      expect(inpost.offer('offer-1').stock).toEqual({ quantity: 12, unit: 'PAIR' });
      expect(await row(connectionId, 'offer-1')).toMatchObject({ status: 'confirmed', quantity: 12 });
    });

    it('should carry a price change to the offer and change nothing else', async () => {
      const connectionId = await createConnection();
      const { variantId } = await linkOffer(connectionId, 'offer-1', 5);
      inpost.add('offer-1', {
        price: { grossPrice: { amount: 10, currency: 'PLN' }, taxRateInfo: '8%' },
      });

      expect(
        await get<IDestinationCurrencyResolutionService>(
          DESTINATION_CURRENCY_RESOLUTION_SERVICE_TOKEN,
        ).resolveForConnection(connectionId),
      ).toBe('PLN');
      expect(
        await get<IPriceChangeApplyService>(PRICE_CHANGE_APPLY_SERVICE_TOKEN).applyPriceChange({
          productVariantId: variantId,
          destinationConnectionId: connectionId,
          sourceConnectionId: randomUUID(),
          amount: 24.99,
          currency: 'PLN',
          automatic: false,
        }),
      ).toEqual({ outcome: 'ok' });

      expect(inpost.offer('offer-1')).toMatchObject({
        price: { grossPrice: { amount: 24.99, currency: 'PLN' }, taxRateInfo: '8%' },
        stock: { quantity: 5, unit: 'PAIR' },
      });
    });

    it.each([
      ['a closed one next to it', true, 'ok'],
      ['only a closed one', false, 'business_failure'],
    ])('should end a price change for a product with %s without a failed job', async (_name, live, outcome) => {
      const connectionId = await createConnection();
      const { variantId } = await linkOffer(connectionId, 'offer-old', 5);
      inpost.add('offer-old', { status: 'CLOSED' });
      if (live) {
        await linkOffer(connectionId, 'offer-new', 5, variantId);
        inpost.add('offer-new');
      }

      const result = await get<IPriceChangeApplyService>(PRICE_CHANGE_APPLY_SERVICE_TOKEN).applyPriceChange({
        productVariantId: variantId,
        destinationConnectionId: connectionId,
        sourceConnectionId: randomUUID(),
        amount: 24.99,
        currency: 'PLN',
        automatic: false,
      });

      expect(result).toMatchObject({ outcome });
      expect(inpost.callsTo('PATCH').map(({ path }) => path)).toEqual(live ? ['/offers/offer-new'] : []);
    });

    it('should send the prices of many changes in one call and settle each by a read-back (#4764)', async () => {
      const connectionId = await createConnection();
      const one = await linkOffer(connectionId, 'offer-1', 5);
      const two = await linkOffer(connectionId, 'offer-2', 5);
      inpost.add('offer-1').add('offer-2');
      inpost.ignored.add('offer-2');
      const service = get<IPriceChangeApplyService>(PRICE_CHANGE_APPLY_SERVICE_TOKEN);
      const change = (productVariantId: string, amount: number): Parameters<typeof service.applyPriceChanges>[0][number] => ({
        productVariantId,
        destinationConnectionId: connectionId,
        sourceConnectionId: randomUUID(),
        amount,
        currency: 'PLN',
        automatic: false,
      });

      expect(await service.supportsBatchedApply(connectionId)).toBe(true);
      expect(await service.applyPriceChanges([change(one.variantId, 12.5), change(two.variantId, 30)])).toEqual([
        { outcome: 'ok' },
        { outcome: 'ok' },
      ]);
      expect(inpost.callsTo('PATCH').map(({ path }) => path)).toEqual(['/offers/prices']);

      await dataSource.query(
        `UPDATE "${PRICE_TABLE}" SET "sentAt" = "sentAt" - interval '5 minutes' WHERE "connectionId" = $1`,
        [connectionId],
      );
      expect(await readBack(connectionId)).toMatchObject({ reconciled: 2 });
      const settled = await dataSource
        .getRepository(VonHalskyPriceWriteOrmEntity)
        .find({ where: { connectionId }, order: { offerId: 'ASC' } });
      expect(settled.map(({ offerId, status, amountReadMinor }) => [offerId, status, amountReadMinor])).toEqual([
        ['offer-1', 'confirmed', 1250],
        ['offer-2', 'failed', 1000],
      ]);
    });
  });
});
