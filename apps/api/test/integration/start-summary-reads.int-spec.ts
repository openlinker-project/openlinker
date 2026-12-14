/**
 * Start Page Summary Reads Integration Test (#4552)
 *
 * The four counts the Start page reads, against real Postgres: the order
 * pipeline (`FILTER` arms plus the pack-bench EXISTS and the deadline scope),
 * the hourly sales trend (UTC hour buckets, current-era stamp only), the
 * customer `createdFrom` filter and the cross-connection document queue.
 * Unit specs mock the query builder, so none of this SQL runs there.
 *
 * @module apps/api/test/integration
 */
import {
  FULFILLMENT_WORK_REPOSITORY_TOKEN,
  type CreateFulfillmentWorkInput,
  type FulfillmentWork,
} from '@openlinker/core/fulfillment';
import {
  ORDER_RECORD_SERVICE_TOKEN,
  SALES_DOCUMENT_BATCH_SERVICE_TOKEN,
  type IOrderRecordService,
  type ISalesDocumentBatchService,
} from '@openlinker/core/orders';
import {
  CUSTOMER_PROJECTION_REPOSITORY_TOKEN,
  CustomerProjection,
  type CustomerProjectionFilters,
} from '@openlinker/core/customers';
import {
  REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN,
  type IReportingCurrencySettingsService,
} from '@openlinker/core/currency';
import { OrderLineItemOrmEntity } from '@openlinker/core/orders/orm-entities';
import { OMS_PLATFORM_TYPE } from '@openlinker/oms';

import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { createTestOrderRecord } from './fixtures/order.fixtures';

/** Repository ports are a deny shape across contexts; type what this spec calls. */
interface WorkFactoryView {
  create(input: CreateFulfillmentWorkInput): Promise<FulfillmentWork>;
}
interface CustomerRepositoryView {
  upsert(customer: CustomerProjection): Promise<CustomerProjection>;
  countMany(filters: CustomerProjectionFilters): Promise<number>;
}

const SOURCE = '11111111-1111-4111-8111-111111111111';
const CONNECTION_A = '33333333-3333-4333-8333-333333333333';
const CONNECTION_B = '44444444-4444-4444-8444-444444444444';
const DAY_START = new Date('2026-08-13T00:00:00.000Z');
const DAY_END = new Date('2026-08-14T00:00:00.000Z');
const IN_DAY = new Date('2026-08-13T09:00:00.000Z');

describe('Start page summary reads (#4552, integration)', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  const orderRecords = (): IOrderRecordService =>
    harness.getApp().get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN);

  async function seedOrder(
    internalOrderId: string,
    overrides: Record<string, unknown> = {}
  ): Promise<void> {
    await createTestOrderRecord(harness.getDataSource(), {
      internalOrderId,
      sourceConnectionId: SOURCE,
      recordStatus: 'ready',
      syncStatus: [],
      placedAt: IN_DAY,
      ...overrides,
    });
  }

  async function seedWork(orderId: string): Promise<void> {
    const oms = await createTestConnection(harness.getDataSource(), {
      platformType: OMS_PLATFORM_TYPE,
      name: `Warehouse packing ${orderId}`,
      status: 'active',
      adapterKey: null as unknown as undefined,
      credentialsRef: '',
      enabledCapabilities: ['FulfillmentExecutor'],
      config: {},
    });
    await harness
      .getApp()
      .get<WorkFactoryView>(FULFILLMENT_WORK_REPOSITORY_TOKEN)
      .create({
        orderId,
        locationId: 'ol_location_1',
        deliveryMethod: 'courier',
        assignedConnectionId: oms.id,
        lines: [{ orderLineId: 'l-1', productVariantId: 'ol_variant_1', totalQuantity: 1 }],
      });
  }

  describe('order pipeline', () => {
    it('should count each step once, scope by placement and count dueToday by deadline', async () => {
      await seedOrder('ol_order_new');
      await seedOrder('ol_order_to_pack');
      await seedWork('ol_order_to_pack');
      await seedOrder('ol_order_packed', { packedAt: IN_DAY });
      await seedOrder('ol_order_shipped', { fulfillmentState: 'dispatched', packedAt: IN_DAY });
      await seedOrder('ol_order_delivered', { fulfillmentState: 'delivered' });
      await seedOrder('ol_order_failed', { recordStatus: 'awaiting_mapping' });
      // A failed shipment has not shipped: still new.
      await seedOrder('ol_order_shipment_failed', { fulfillmentState: 'failed' });
      // Deleted at the source and never shipped: in no step.
      await seedOrder('ol_order_source_deleted', { recordStatus: 'source_deleted' });
      // Out of every step: cancelled, hidden, placed outside the window.
      await seedOrder('ol_order_cancelled', { cancelledAt: IN_DAY });
      await seedOrder('ol_order_hidden', { hiddenAt: IN_DAY });
      await seedOrder('ol_order_yesterday', {
        placedAt: new Date('2026-08-12T09:00:00.000Z'),
        dispatchByAt: new Date('2026-08-13T15:00:00.000Z'),
      });
      // No placedAt: falls back to the ingestion time, which is now - outside.
      await seedOrder('ol_order_no_placed_at', { placedAt: null });
      // No placedAt, ingested inside the window (`createdAt` is a UTC `timestamp`): new.
      await seedOrder('ol_order_no_placed_at_in_day', { placedAt: null });
      await harness
        .getDataSource()
        .query(`UPDATE "order_records" SET "createdAt" = $1 WHERE "internalOrderId" = $2`, [
          '2026-08-13 10:00:00',
          'ol_order_no_placed_at_in_day',
        ]);
      // Due today but already shipped, or due tomorrow: not dueToday.
      await seedOrder('ol_order_due_shipped', {
        fulfillmentState: 'dispatched',
        dispatchByAt: new Date('2026-08-13T12:00:00.000Z'),
      });
      await seedOrder('ol_order_due_tomorrow', {
        dispatchByAt: new Date('2026-08-14T08:00:00.000Z'),
      });

      const summary = await orderRecords().getOrderPipelineSummary({
        from: DAY_START,
        to: DAY_END,
      });

      expect(summary).toEqual({
        // ol_order_new, ol_order_due_tomorrow, ol_order_shipment_failed, ol_order_no_placed_at_in_day
        new: 4,
        toPack: 1,
        packed: 1,
        shipped: 2, // ol_order_shipped + ol_order_due_shipped
        delivered: 1,
        failed: 1,
        dueToday: 1, // ol_order_yesterday, placed out of the window
      });
    });
  });

  describe('hourly sales trend', () => {
    async function seedSale(
      placedAt: Date,
      amount: number,
      reportingCurrency: string | null
    ): Promise<void> {
      const id = `ol_order_sale_${placedAt.getTime()}_${amount}`;
      await seedOrder(id, {
        placedAt,
        totalAmount: amount,
        currency: 'EUR',
        taxTreatment: 'inclusive',
        reportingCurrency,
        reportingTotalAmount: reportingCurrency === null ? null : amount,
      });
      const repo = harness.getDataSource().getRepository(OrderLineItemOrmEntity);
      await repo.save(
        repo.create({
          orderRecordId: id,
          lineNumber: 0,
          productId: 'ol_product_placeholder',
          variantId: null,
          quantity: 1,
          unitPrice: amount,
          sourceConnectionId: SOURCE,
          placedAt,
        })
      );
    }

    it('should bucket stamped orders by UTC hour and zero-fill the empty hours', async () => {
      // Stamp in whatever the harness resolves as the current reporting currency.
      const harnessCurrency = await harness
        .getApp()
        .get<IReportingCurrencySettingsService>(REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN)
        .resolve();
      await seedSale(new Date('2026-08-13T09:10:00.000Z'), 40, harnessCurrency);
      await seedSale(new Date('2026-08-13T09:50:00.000Z'), 60, harnessCurrency);
      await seedSale(new Date('2026-08-13T11:05:00.000Z'), 25, harnessCurrency);
      // Unstamped: out of revenue and the order count, like the daily trend.
      await seedSale(new Date('2026-08-13T10:30:00.000Z'), 999, null);

      const trend = await orderRecords().getHourlySalesTrend({
        from: new Date('2026-08-13T09:00:00.000Z'),
        to: new Date('2026-08-13T12:00:00.000Z'),
      });

      expect(trend).toEqual([
        { hour: '2026-08-13T09:00:00.000Z', revenue: 100, orderCount: 2 },
        { hour: '2026-08-13T10:00:00.000Z', revenue: 0, orderCount: 0 },
        { hour: '2026-08-13T11:00:00.000Z', revenue: 25, orderCount: 1 },
      ]);
    });
  });

  describe('customers createdFrom', () => {
    it('should count only customers first projected at or after the bound', async () => {
      const repository = harness
        .getApp()
        .get<CustomerRepositoryView>(CUSTOMER_PROJECTION_REPOSITORY_TOKEN);
      const at = new Date('2026-12-01T00:00:00.000Z');
      for (const id of ['ol_customer_old', 'ol_customer_new_1', 'ol_customer_new_2']) {
        await repository.upsert(
          new CustomerProjection(id, `hash-${id}`, null, null, null, at, SOURCE, at, at)
        );
      }
      // Set the creation time directly: the column is written by the database.
      const setCreated = (id: string, iso: string): Promise<unknown> =>
        harness
          .getDataSource()
          .query(
            `UPDATE "customer_projections" SET "createdAt" = $1 WHERE "internalCustomerId" = $2`,
            [iso, id]
          );
      await setCreated('ol_customer_old', '2026-12-01 10:00:00');
      await setCreated('ol_customer_new_1', '2026-12-07 00:00:00');
      await setCreated('ol_customer_new_2', '2026-12-10 10:00:00');

      await expect(
        repository.countMany({ createdFrom: new Date('2026-12-07T00:00:00.000Z') })
      ).resolves.toBe(2);
      await expect(repository.countMany({})).resolves.toBe(3);
    });
  });

  describe('document queue summary', () => {
    const queueOrder = async (
      internalOrderId: string,
      connectionId: string,
      documentKind: string
    ): Promise<void> => {
      await createTestOrderRecord(harness.getDataSource(), { internalOrderId, buyerTaxId: null });
      await orderRecords().markSalesDocumentBlock(
        internalOrderId,
        { reason: 'trigger-model-batched', connectionId, documentKind },
        { action: 'set', matchedRuleId: null }
      );
    };

    it('should sum every connection queue in one read, largest first', async () => {
      await createTestConnection(harness.getDataSource(), { id: CONNECTION_A, name: 'Queue A' });
      await createTestConnection(harness.getDataSource(), { id: CONNECTION_B, name: 'Queue B' });
      await queueOrder('ol_order_q1', CONNECTION_A, 'invoice');
      await queueOrder('ol_order_q2', CONNECTION_B, 'invoice');
      await queueOrder('ol_order_q3', CONNECTION_B, 'fiscal-receipt');

      const summary = await harness
        .getApp()
        .get<ISalesDocumentBatchService>(SALES_DOCUMENT_BATCH_SERVICE_TOKEN)
        .getQueueSummary();

      expect(summary).toEqual({
        waiting: 3,
        byConnection: [
          { connectionId: CONNECTION_B, waiting: 2 },
          { connectionId: CONNECTION_A, waiting: 1 },
        ],
      });
    });

    it('should leave out a connection that was archived', async () => {
      await createTestConnection(harness.getDataSource(), { id: CONNECTION_A, name: 'Queue A' });
      await createTestConnection(harness.getDataSource(), {
        id: CONNECTION_B,
        name: 'Queue B',
        status: 'archived',
      });
      await queueOrder('ol_order_q4', CONNECTION_A, 'invoice');
      await queueOrder('ol_order_q5', CONNECTION_B, 'invoice');

      const summary = await harness
        .getApp()
        .get<ISalesDocumentBatchService>(SALES_DOCUMENT_BATCH_SERVICE_TOKEN)
        .getQueueSummary();

      expect(summary).toEqual({
        waiting: 1,
        byConnection: [{ connectionId: CONNECTION_A, waiting: 1 }],
      });
    });
  });
});
