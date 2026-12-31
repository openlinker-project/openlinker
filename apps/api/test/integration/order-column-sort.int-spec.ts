/**
 * Order Column-Sort Integration Test (#944)
 *
 * Exercises the real `OrderRecordRepository.findMany` against Testcontainers
 * Postgres for the server-side sortable columns: `total` / `items` / `customer`
 * (JSONB-derived from `orderSnapshot`) and `status` (the display status),
 * including the `dir` direction override. Mirrors the dispatch-SLA spec's
 * harness + seed-then-assert-order pattern.
 *
 * @module apps/api/test/integration
 */
import {
  getTestHarness,
  IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';
import { createTestOrderRecord } from './fixtures/order.fixtures';
import {
  ORDER_RECORD_REPOSITORY_TOKEN,
  OrderRecordRepositoryPort,
} from '@openlinker/core/orders';

const SOURCE = '11111111-1111-4111-8111-111111111111';
const PAGE = { limit: 50, offset: 0 };

describe('Order column sort (integration)', () => {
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

  it('sorts by total descending (default direction), NULLs last', async () => {
    const ds = harness.getDataSource();
    const cheap = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 10.5, currency: 'PLN' } },
    });
    const pricey = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 199.99, currency: 'PLN' } },
    });
    const noTotal = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [] },
    });

    // Scoped to `SOURCE` (#3316) — narrows the population an unfiltered
    // `findMany` would otherwise read the whole `order_records` table
    // through, which is a strict improvement regardless of mechanism: a row
    // from another file, if one ever leaked in, would land in an
    // unpredictable position and break this exact-array assertion. Note this
    // scoping alone does not make ties on `createdAt` deterministic — see
    // `applySort`'s `internalOrderId` tiebreak, which is the other half of
    // the fix for #3316.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'total', dir: 'desc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual([
      pricey.internalOrderId,
      cheap.internalOrderId,
      noTotal.internalOrderId, // NULLs last
    ]);
  });

  it('does not throw on a non-numeric total — guarded cast sorts it NULLs-last (#944)', async () => {
    const ds = harness.getDataSource();
    const valid = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 42, currency: 'PLN' } },
    });
    // Malformed snapshot — a non-numeric total would throw on a bare ::numeric
    // cast; the jsonb_typeof guard must treat it as NULL instead.
    const malformed = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 'not-a-number', currency: 'PLN' } },
    });

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'total', dir: 'desc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual([
      valid.internalOrderId,
      malformed.internalOrderId, // non-numeric → NULL → last
    ]);
  });

  it('sorts by total ascending when dir=asc', async () => {
    const ds = harness.getDataSource();
    const cheap = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 10.5, currency: 'PLN' } },
    });
    const pricey = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], totals: { total: 199.99, currency: 'PLN' } },
    });

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'total', dir: 'asc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual([
      cheap.internalOrderId,
      pricey.internalOrderId,
    ]);
  });

  it('sorts by item count descending', async () => {
    const ds = harness.getDataSource();
    const one = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [{ id: 'a', quantity: 1, price: 1 }] },
    });
    const three = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: {
        items: [
          { id: 'a', quantity: 1, price: 1 },
          { id: 'b', quantity: 1, price: 1 },
          { id: 'c', quantity: 1, price: 1 },
        ],
      },
    });

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'items', dir: 'desc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual([
      three.internalOrderId,
      one.internalOrderId,
    ]);
  });

  it('sorts by customer last name ascending (case-insensitive), NULLs last', async () => {
    const ds = harness.getDataSource();
    const nowak = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], shippingAddress: { lastName: 'nowak' } },
    });
    const kowalski = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], shippingAddress: { lastName: 'Kowalski' } },
    });
    const noName = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [] },
    });

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'customer', dir: 'asc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual([
      kowalski.internalOrderId, // 'kowalski' < 'nowak' (lowercased)
      nowak.internalOrderId,
      noName.internalOrderId, // NULLs last
    ]);
  });

  it('sorts by the display status, worst first, newest first within one status (#4664)', async () => {
    const ds = harness.getDataSource();
    // Written best first, so neither the insert order nor `createdAt` gives the answer.
    const off = await createTestOrderRecord(ds, { sourceConnectionId: SOURCE, cancelledAt: new Date() });
    const done = await createTestOrderRecord(ds, { sourceConnectionId: SOURCE });
    const sent = await createTestOrderRecord(ds, { sourceConnectionId: SOURCE });
    const todo = await createTestOrderRecord(ds, { sourceConnectionId: SOURCE });
    const hold = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      activeHoldReason: 'operator',
    });
    const badOlder = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      syncStatus: [{ destinationConnectionId: SOURCE, status: 'failed' }],
    });
    const badNewer = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      recordStatus: 'awaiting_mapping',
    });
    await ds.query(
      `UPDATE order_records SET "createdAt" = now() - interval '1 hour' WHERE "internalOrderId" = $1`,
      [badOlder.internalOrderId],
    );
    for (const [order, status] of [
      [done, 'delivered'],
      [sent, 'dispatched'],
    ] as const) {
      await ds.query(
        `INSERT INTO shipments ("id", "orderId", "connectionId", "shippingMethod", "status", "direction")
         VALUES ($1, $2, $3, 'kurier', $4, 'outbound')`,
        [`ol_shipment_sort_${status}`, order.internalOrderId, SOURCE, status],
      );
    }

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'status', dir: 'asc' },
      PAGE,
    );

    expect(items.map((o) => o.internalOrderId)).toEqual(
      [badNewer, badOlder, hold, todo, sent, done, off].map((o) => o.internalOrderId),
    );
  });

  it('sorts by payment status ascending (alphabetical), NULLs last (#1713)', async () => {
    const ds = harness.getDataSource();
    const paid = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], paymentStatus: 'paid' },
    });
    const awaiting = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [], paymentStatus: 'awaiting' },
    });
    const noPayment = await createTestOrderRecord(ds, {
      sourceConnectionId: SOURCE,
      orderSnapshot: { items: [] },
    });

    // Scoped to `SOURCE` (#3316) — see the note on the first `it` in this file.
    const { items } = await repository.findMany(
      { sourceConnectionId: SOURCE, sort: 'payment', dir: 'asc' },
      PAGE,
    );

    // Alphabetical: awaiting < paid; the order with no paymentStatus sorts last.
    expect(items.map((o) => o.internalOrderId)).toEqual([
      awaiting.internalOrderId,
      paid.internalOrderId,
      noPayment.internalOrderId, // NULLs last
    ]);
  });
});
