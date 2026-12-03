/**
 * Payment status filter — Integration Test (#4439)
 *
 * `order_records.paymentStatus` is a copy of the snapshot value written by the
 * repository's own upsert, and `?paymentStatus=` reads it together with
 * `paymentMethod` so a cash-on-delivery order the courier already collected is
 * listed under `cod` only. Both halves are SQL, so only real Postgres proves
 * them: the column is written on re-ingestion, the COD rule holds, and the
 * paged total agrees with the rows.
 *
 * @module apps/api/test/integration/orders
 */
import { ORDER_RECORD_REPOSITORY_TOKEN, OrderRecord } from '@openlinker/core/orders';
import type { PaymentStatus } from '@openlinker/core/orders';

import type { IntegrationTestHarness } from '../setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from '../setup';

/**
 * The slice of the repository this spec drives, declared locally: a
 * `*RepositoryPort` is an intra-context contract (see oms-attention.int-spec).
 */
interface PaymentStatusRepository {
  upsert(record: OrderRecord): Promise<unknown>;
  findMany(
    filters: { paymentStatus?: readonly PaymentStatus[]; sort?: 'payment'; dir?: 'asc' | 'desc' },
    pagination: { limit: number; offset: number }
  ): Promise<{ items: Array<{ internalOrderId: string }>; total: number }>;
  countMany(filters: { paymentStatus?: readonly PaymentStatus[] }): Promise<number>;
}

const SOURCE_CONNECTION = '22222222-2222-4222-8222-222222222222';

function makeOrder(internalOrderId: string, snapshot: Record<string, unknown>): OrderRecord {
  return new OrderRecord(
    internalOrderId,
    null,
    SOURCE_CONNECTION,
    null,
    { items: [], ...snapshot },
    [],
    'ready',
    new Date('2026-12-01T10:00:00Z'),
    new Date('2026-12-01T10:00:00Z')
  );
}

describe('Payment status filter (integration, #4439)', () => {
  let harness: IntegrationTestHarness;
  let repository: PaymentStatusRepository;

  beforeAll(async () => {
    harness = await getTestHarness();
    repository = harness.getApp().get(ORDER_RECORD_REPOSITORY_TOKEN);
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function storedStatus(internalOrderId: string): Promise<string | null> {
    const rows = await harness
      .getDataSource()
      .query<Array<{ paymentStatus: string | null }>>(
        `SELECT "paymentStatus" FROM "order_records" WHERE "internalOrderId" = $1`,
        [internalOrderId]
      );
    return rows[0]?.paymentStatus ?? null;
  }

  async function idsFor(paymentStatus: readonly PaymentStatus[]): Promise<string[]> {
    const page = await repository.findMany({ paymentStatus }, { limit: 50, offset: 0 });
    return page.items.map((o) => o.internalOrderId).sort();
  }

  it('should write the snapshot payment status to the column and update it on re-ingestion', async () => {
    await repository.upsert(makeOrder('ol_order_pay_1', { paymentStatus: 'awaiting' }));
    expect(await storedStatus('ol_order_pay_1')).toBe('awaiting');

    await repository.upsert(makeOrder('ol_order_pay_1', { paymentStatus: 'paid' }));
    expect(await storedStatus('ol_order_pay_1')).toBe('paid');
  });

  it('should store NULL for a missing or unknown payment status', async () => {
    await repository.upsert(makeOrder('ol_order_pay_none', {}));
    await repository.upsert(makeOrder('ol_order_pay_odd', { paymentStatus: 'partially_paid' }));

    expect(await storedStatus('ol_order_pay_none')).toBeNull();
    expect(await storedStatus('ol_order_pay_odd')).toBeNull();
  });

  it('should keep only the requested statuses, with the paged total matching the rows', async () => {
    await repository.upsert(makeOrder('ol_order_paid', { paymentStatus: 'paid' }));
    await repository.upsert(makeOrder('ol_order_cod', { paymentStatus: 'cod' }));
    await repository.upsert(makeOrder('ol_order_awaiting', { paymentStatus: 'awaiting' }));
    await repository.upsert(makeOrder('ol_order_refunded', { paymentStatus: 'refunded' }));

    expect(await idsFor(['paid', 'cod'])).toEqual(['ol_order_cod', 'ol_order_paid']);
    expect(await repository.countMany({ paymentStatus: ['paid', 'cod'] })).toBe(2);
    expect(await idsFor(['awaiting'])).toEqual(['ol_order_awaiting']);
  });

  it('should list a collected cash-on-delivery order under cod only, never under paid', async () => {
    await repository.upsert(makeOrder('ol_order_cod_collected', { paymentStatus: 'paid' }));
    // `paymentMethod` is written on the ready path only (#3294), so the spec
    // sets it the way that path would have.
    await harness
      .getDataSource()
      .query(`UPDATE "order_records" SET "paymentMethod" = 'cash_on_delivery' WHERE "internalOrderId" = $1`, [
        'ol_order_cod_collected',
      ]);

    expect(await idsFor(['cod'])).toEqual(['ol_order_cod_collected']);
    expect(await idsFor(['paid'])).toEqual([]);
  });

  it('should sort by the payment status column', async () => {
    await repository.upsert(makeOrder('ol_order_s_paid', { paymentStatus: 'paid' }));
    await repository.upsert(makeOrder('ol_order_s_awaiting', { paymentStatus: 'awaiting' }));
    await repository.upsert(makeOrder('ol_order_s_none', {}));

    const page = await repository.findMany({ sort: 'payment', dir: 'asc' }, { limit: 50, offset: 0 });

    expect(page.items.map((o) => o.internalOrderId)).toEqual([
      'ol_order_s_awaiting',
      'ol_order_s_paid',
      'ol_order_s_none',
    ]);
  });
});
