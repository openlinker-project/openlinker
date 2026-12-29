/**
 * Orders list payment-state filter, integration (#4440)
 *
 * Runs the real `paymentStatus` predicate against Testcontainers Postgres:
 * the snapshot's jsonb `paymentStatus` with cash on delivery folded in from the
 * `paymentMethod` column, the way `isCashOnDeliveryOrder` reads it. Also pins
 * the "paid or COD, to fulfil" combination the filter exists for, and that the
 * paged rows and `countMany` agree.
 *
 * @module apps/api/test/integration/orders
 */
import type { IntegrationTestHarness } from '../setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';
import { createTestOrderRecord } from '../fixtures/order.fixtures';
import type { OrderRecordFilters, OrderRecordRepositoryPort } from '@openlinker/core/orders';
import { ORDER_RECORD_REPOSITORY_TOKEN } from '@openlinker/core/orders';

const SOURCE = '11111111-1111-4111-8111-111111111111';

describe('Orders list paymentStatus filter (integration)', () => {
  let harness: IntegrationTestHarness;
  let repository: OrderRecordRepositoryPort;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness.getApp().get<OrderRecordRepositoryPort>(ORDER_RECORD_REPOSITORY_TOKEN);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function seed(
    id: string,
    paymentStatus: string | undefined,
    extra: { paymentMethod?: string; packed?: boolean; cancelled?: boolean } = {}
  ): Promise<void> {
    await createTestOrderRecord(harness.getDataSource(), {
      internalOrderId: id,
      sourceConnectionId: SOURCE,
      recordStatus: 'ready',
      orderSnapshot: { items: [], ...(paymentStatus ? { paymentStatus } : {}) },
      paymentMethod: extra.paymentMethod ?? null,
      packedAt: extra.packed ? new Date() : null,
      cancelledAt: extra.cancelled ? new Date() : null,
    });
  }

  async function ids(filters: OrderRecordFilters): Promise<string[]> {
    const page = await repository.findMany(filters, { limit: 50, offset: 0 });
    expect(await repository.countMany(filters)).toBe(page.total);
    return page.items.map((r) => r.internalOrderId).sort();
  }

  beforeEach(async () => {
    await seed('ol_order_paid', 'paid');
    await seed('ol_order_cod', 'cod');
    // COD reported only as the payment METHOD: must still count as `cod`.
    await seed('ol_order_cod_method', 'awaiting', { paymentMethod: 'cash_on_delivery' });
    await seed('ol_order_awaiting', 'awaiting', { paymentMethod: 'online' });
    await seed('ol_order_refunded', 'refunded');
    await seed('ol_order_unknown', undefined);
    await seed('ol_order_paid_packed', 'paid', { packed: true });
    await seed('ol_order_cod_cancelled', 'cod', { cancelled: true });
  });

  it('should return paid and cash-on-delivery orders when filtering by paid,cod', async () => {
    expect(await ids({ paymentStatus: ['paid', 'cod'] })).toEqual([
      'ol_order_cod',
      'ol_order_cod_cancelled',
      'ol_order_cod_method',
      'ol_order_paid',
      'ol_order_paid_packed',
    ]);
  });

  it('should exclude cash on delivery reported by method when filtering by awaiting', async () => {
    expect(await ids({ paymentStatus: ['awaiting'] })).toEqual(['ol_order_awaiting']);
  });

  it('should not match an order whose source reported no payment state', async () => {
    const all = await ids({ paymentStatus: ['paid', 'cod', 'awaiting', 'refunded'] });
    expect(all).not.toContain('ol_order_unknown');
    expect(all).toHaveLength(7);
  });

  it('should leave the list unfiltered when the list is empty', async () => {
    expect(await ids({ paymentStatus: [] })).toHaveLength(8);
  });

  it('should keep only orders ready to fulfil when combined with packed=false and cancelled=false', async () => {
    expect(await ids({ paymentStatus: ['paid', 'cod'], packed: false, cancelled: false })).toEqual([
      'ol_order_cod',
      'ol_order_cod_method',
      'ol_order_paid',
    ]);
  });
});
