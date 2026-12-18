/**
 * Sales-Document Order Check Int-Spec (#4489)
 *
 * The filters of `GET /sales-documents/order-check` are SQL predicates over
 * `order_records` (jsonb country, the three-state tax id, the waiting /
 * issued EXISTS against both record tables), so whether each one narrows
 * correctly is a property of the statement Postgres runs, not of mocks.
 * Rows are seeded through the ORM entities with exactly the columns the
 * predicates read.
 *
 * @module apps/api/test/integration/sales-documents
 */
import { OrderRecordOrmEntity } from '@openlinker/core/orders/orm-entities';
import { InvoiceRecordOrmEntity } from '@openlinker/core/invoicing/orm-entities';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';
import { createTestConnection } from '../helpers/test-connection.helper';
import { loginAsAdmin } from '../helpers/test-auth.helper';

interface SeedRow {
  id: string;
  country?: string | null;
  total?: number | null;
  currency?: string;
  buyerTaxId?: string | null;
  wants?: boolean | null;
  payment?: string | null;
  cancelled?: boolean;
  daysAgo?: number;
  searchText?: string;
  sourceConnectionId?: string;
}

describe('GET /sales-documents/order-check (#4489)', () => {
  let harness: IntegrationTestHarness;
  let token: string;
  let sourceId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  beforeEach(async () => {
    const source = await createTestConnection(harness.getDataSource(), {
      platformType: 'allegro',
      name: 'Allegro source',
      adapterKey: 'allegro.test.unused',
    });
    sourceId = source.id;
    // loginAsAdmin plain-INSERTs a fixed admin user - once per test.
    token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  async function seed(rows: SeedRow[]): Promise<void> {
    const repo = harness.getDataSource().getRepository(OrderRecordOrmEntity);
    for (const row of rows) {
      const placedAt = new Date(Date.now() - (row.daysAgo ?? 1) * 24 * 60 * 60 * 1000);
      await repo.save(
        repo.create({
          internalOrderId: row.id,
          sourceConnectionId: row.sourceConnectionId ?? sourceId,
          orderSnapshot:
            row.country === null ? {} : { orderNumber: row.id, shippingAddress: { country: row.country ?? 'PL' } },
          totalAmount: row.total === undefined ? 100 : row.total,
          currency: row.currency ?? 'PLN',
          placedAt,
          buyerTaxId: row.buyerTaxId === undefined ? null : row.buyerTaxId,
          buyerWantsInvoice: row.wants === undefined ? null : row.wants,
          paymentMethod: row.payment === undefined ? null : row.payment,
          cancelledAt: row.cancelled ? placedAt : null,
          searchText: row.searchText ?? row.id,
        } as Partial<OrderRecordOrmEntity>),
      );
    }
  }

  async function issueInvoice(
    orderId: string,
    failure?: 'rejected' | 'in-doubt',
  ): Promise<void> {
    await harness.getDataSource().getRepository(InvoiceRecordOrmEntity).insert({
      connectionId: sourceId,
      orderId,
      providerType: 'ksef',
      documentType: 'VAT',
      status: failure === undefined ? 'issued' : 'failed',
      failureMode: failure ?? null,
      documentNumber: failure === undefined ? `FA/${orderId}` : null,
    } as Partial<InvoiceRecordOrmEntity>);
  }

  interface CheckPage {
    items: { orderId: string; issued: { number: string | null } | null; trace: { tier: string } }[];
    summary: { waiting: number; issued: number; outcomes: { count: number }[] };
    nextCursor: string | null;
  }

  async function check(query: string): Promise<CheckPage> {
    const response = await harness
      .getHttp()
      .get(`/v1/sales-documents/order-check${query}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return response.body as CheckPage;
  }

  const ids = (page: { items: { orderId: string }[] }): string[] => page.items.map((item) => item.orderId).sort();

  it('should list waiting orders by default, leaving out cancelled, unevaluable and out-of-window ones', async () => {
    await seed([
      { id: 'o-wait' },
      { id: 'o-issued' },
      { id: 'o-cancelled', cancelled: true },
      { id: 'o-no-country', country: null },
      { id: 'o-no-total', total: null },
      { id: 'o-old', daysAgo: 45 },
    ]);
    await issueInvoice('o-issued');

    const waiting = await check('');
    expect(ids(waiting)).toEqual(['o-wait']);
    expect(waiting.items[0].issued).toBeNull();
    expect(waiting.items[0].trace.tier).toEqual(expect.any(String));
    expect(waiting.summary).toEqual(expect.objectContaining({ waiting: 1, issued: 1 }));
    expect(waiting.summary.outcomes.reduce((sum, outcome) => sum + outcome.count, 0)).toBe(1);

    const issued = await check('?tab=issued');
    expect(ids(issued)).toEqual(['o-issued']);
    expect(issued.items[0].issued?.number).toBe('FA/o-issued');

    expect(ids(await check('?tab=all'))).toEqual(['o-issued', 'o-wait']);
  });

  it('should narrow by every fact filter', async () => {
    await seed([
      { id: 'o-de', country: 'DE', currency: 'EUR', total: 500 },
      { id: 'o-tax', buyerTaxId: '5252556107', wants: true, payment: 'bank_transfer', total: 40 },
      { id: 'o-notax', buyerTaxId: '', wants: false, payment: 'cash_on_delivery', total: 450 },
      { id: 'o-unknown', searchText: 'anna kowalska' },
      { id: 'o-system', sourceConnectionId: '00000000-0000-0000-0000-000000000000' },
    ]);

    expect(ids(await check('?country=de'))).toEqual(['o-de']);
    expect(ids(await check('?currency=EUR'))).toEqual(['o-de']);
    expect(ids(await check('?tax=yes'))).toEqual(['o-tax']);
    expect(ids(await check('?tax=no'))).toEqual(['o-notax']);
    expect(ids(await check('?tax=unknown'))).toEqual(['o-de', 'o-system', 'o-unknown']);
    expect(ids(await check('?wants=yes'))).toEqual(['o-tax']);
    expect(ids(await check('?wants=no'))).toEqual(['o-notax']);
    expect(ids(await check('?payment=cash_on_delivery'))).toEqual(['o-notax']);
    expect(ids(await check('?payment=unknown'))).toEqual(['o-de', 'o-system', 'o-unknown']);
    expect(ids(await check('?amountFrom=100&amountBelow=450&currency=PLN'))).toEqual(['o-system', 'o-unknown']);
    expect(ids(await check('?amountFrom=450'))).toEqual(['o-de', 'o-notax']);
    expect(ids(await check('?q=Kowalska'))).toEqual(['o-unknown']);
    expect(ids(await check('?sourceUnknown=true'))).toEqual(['o-system']);
    expect(ids(await check(`?connectionId=${sourceId}&tax=unknown`))).toEqual(['o-de', 'o-unknown']);
  });

  it('should page with a keyset cursor without repeating or skipping an order', async () => {
    await seed(Array.from({ length: 5 }, (_, index) => ({ id: `o-${index}`, daysAgo: index + 1 })));

    const first = await check('?limit=2');
    expect(first.items.map((item) => item.orderId)).toEqual(['o-0', 'o-1']);
    const second = await check(`?limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((item) => item.orderId)).toEqual(['o-2', 'o-3']);
    const third = await check(`?limit=2&cursor=${second.nextCursor}`);
    expect(third.items.map((item) => item.orderId)).toEqual(['o-4']);
    expect(third.nextCursor).toBeNull();
  });

  it('should count waiting orders per market on the markets read', async () => {
    await seed([{ id: 'o-pl-1' }, { id: 'o-pl-2' }, { id: 'o-pl-3', cancelled: true }]);
    await issueInvoice('o-pl-2');

    const response = await harness
      .getHttp()
      .get('/v1/sales-documents/markets')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const pl = ((response.body as { markets: unknown }).markets as { country: string; orderCount: number; waitingCount: number }[]).find(
      (market) => market.country === 'PL',
    );
    expect(pl).toEqual(expect.objectContaining({ orderCount: 3, waitingCount: 1 }));
  });

  it('should page rows sharing one millisecond (and one microsecond) without repeating or skipping', async () => {
    const ids5 = ['o-a', 'o-b', 'o-c', 'o-d', 'o-e'];
    await seed(ids5.map((id) => ({ id })));
    // No placedAt, one createdAt with microseconds for three rows and the same
    // millisecond for the other two - what one transaction's now() writes.
    const base = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 23);
    const ds = harness.getDataSource();
    await ds.query(`UPDATE "order_records" SET "placedAt" = NULL, "createdAt" = $1 WHERE "internalOrderId" IN ('o-a', 'o-b', 'o-c')`, [
      `${base}456Z`,
    ]);
    await ds.query(`UPDATE "order_records" SET "placedAt" = NULL, "createdAt" = $1 WHERE "internalOrderId" = 'o-d'`, [`${base}999Z`]);
    await ds.query(`UPDATE "order_records" SET "placedAt" = NULL, "createdAt" = $1 WHERE "internalOrderId" = 'o-e'`, [`${base}001Z`]);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard += 1) {
      const page: CheckPage = await check(`?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
      seen.push(...page.items.map((item) => item.orderId));
      cursor = page.nextCursor;
      if (cursor === null) break;
    }

    expect(seen).toEqual(['o-d', 'o-c', 'o-b', 'o-a', 'o-e']);
  });

  it('should count an order whose only invoice was rejected as waiting, and an in-doubt one as issued', async () => {
    await seed([{ id: 'o-rejected' }, { id: 'o-in-doubt' }]);
    await issueInvoice('o-rejected', 'rejected');
    await issueInvoice('o-in-doubt', 'in-doubt');

    const waiting = await check('');
    expect(ids(waiting)).toEqual(['o-rejected']);
    expect(waiting.summary).toEqual(expect.objectContaining({ waiting: 1, issued: 1 }));
    expect(ids(await check('?tab=issued'))).toEqual(['o-in-doubt']);
  });

  it('should answer 400, not 500, for a connectionId that is not a UUID', async () => {
    await harness
      .getHttp()
      .get('/v1/sales-documents/order-check?connectionId=abc')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });
});
