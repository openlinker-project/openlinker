/**
 * Order Unmatched Lines Integration Test (#4461)
 *
 * accept -> re-read -> undo over real HTTP against a real Postgres. What only
 * an int-spec can prove here:
 *
 * 1. **The composite-key upsert.** A second accept of the same line replaces
 *    its row (one row per `(internalOrderId, lineId)`), it does not add one.
 * 2. **A repeated line id is a 400, not a 500.** Two rows with one key in one
 *    `INSERT ... ON CONFLICT` is refused by Postgres itself.
 * 3. **The unmatched set comes from the real snapshot + identifier mappings**,
 *    not from a mocked resolver.
 * 4. **`findHeldByReasonCode` with no reason code** selects by offer alone,
 *    which is how a matched offer finds the other orders waiting on it.
 *
 * `loginAsAdmin` is called once per TEST (the order-holds-api.int-spec.ts
 * reason): `resetTestHarness` truncates `users` between tests.
 *
 * @module apps/api/test/integration/orders
 */
import {
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  type IOrderRecordService,
  type IncomingOrder,
  type OrderRecord,
} from '@openlinker/core/orders';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';
import { createTestConnection } from '../helpers/test-connection.helper';
import { loginAsAdmin, loginAsViewer } from '../helpers/test-auth.helper';

const ORDER_ID = 'ol_order_unmatched_api';
const OTHER_ORDER_ID = 'ol_order_unmatched_api_other';

function makeIncoming(externalOrderId: string, offerId: string): IncomingOrder {
  return {
    externalOrderId,
    status: 'BOUGHT',
    items: [
      {
        id: 'line-1',
        productRef: { type: 'offer', externalId: offerId },
        quantity: 1,
        price: 10,
        name: 'Perfume 75 ml',
      },
    ],
    totals: { subtotal: 10, tax: 0, shipping: 0, total: 10, currency: 'PLN' },
    createdAt: new Date('2026-12-01T00:00:00Z').toISOString(),
    updatedAt: new Date('2026-12-01T00:00:00Z').toISOString(),
  } as IncomingOrder;
}

describe('Order unmatched lines API (#4461)', () => {
  let harness: IntegrationTestHarness;
  let token: string;
  let sourceId: string;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  beforeEach(async () => {
    token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    const records = harness
      .getApp()
      .get<IOrderRecordService>(ORDER_RECORD_SERVICE_TOKEN, { strict: false });
    const source = await createTestConnection(harness.getDataSource(), {
      platformType: 'allegro',
      name: 'Allegro source',
      adapterKey: 'allegro.test.unused',
    });
    sourceId = source.id;

    // No offer mapping exists, so both orders hold their line as unmatched.
    for (const [id, offer] of [
      [ORDER_ID, 'off-1'],
      [OTHER_ORDER_ID, 'off-2'],
    ] as const) {
      await records.persistIncomingSnapshot(makeIncoming(`ext-${id}`, offer), id, null, sourceId, `evt-${id}`);
      await records.markItemResolutionFailure(id, { status: 'awaiting_mapping', reason: `no mapping ${offer}` });
    }
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const base = `/v1/orders/${ORDER_ID}/unmatched-lines`;
  const read = () => harness.getHttp().get(base).set(auth());
  const accept = (lines: Array<Record<string, unknown>>) =>
    harness.getHttp().post(`${base}/accept`).set(auth()).send({ lines });
  const undo = () => harness.getHttp().delete(`${base}/accept`).set(auth());

  it('should round-trip accept -> re-read -> undo', async () => {
    const before = await read().expect(200);
    expect(before.body.lines).toEqual([
      expect.objectContaining({ lineId: 'line-1', externalOfferId: 'off-1', channelTaxRate: null }),
    ]);
    expect(before.body.acceptances).toEqual([]);

    const accepted = await accept([{ lineId: 'line-1', taxRate: '8' }]).expect(200);
    expect(accepted.body.resume).toEqual(expect.any(String));

    const after = await read().expect(200);
    expect(after.body.acceptances).toEqual([
      expect.objectContaining({ lineId: 'line-1', taxRate: '8', acceptedAt: expect.any(String) }),
    ]);

    await undo().expect(200);
    const undone = await read().expect(200);
    expect(undone.body.acceptances).toEqual([]);

    const again = await undo().expect(409);
    expect(again.body.code).toBe('ORDER_UNMATCHED_NO_ACCEPTANCE');
  });

  it('should replace the row of a line accepted twice, never add a second one', async () => {
    await accept([{ lineId: 'line-1', taxRate: '8' }]).expect(200);
    await accept([{ lineId: 'line-1', taxRate: '23' }]).expect(200);

    const after = await read().expect(200);
    expect(after.body.acceptances).toHaveLength(1);
    expect(after.body.acceptances[0].taxRate).toBe('23');
  });

  it('should answer 400 for a repeated line id instead of reaching the upsert', async () => {
    await accept([
      { lineId: 'line-1', taxRate: '8' },
      { lineId: 'line-1', taxRate: '23' },
    ]).expect(400);

    const after = await read().expect(200);
    expect(after.body.acceptances).toEqual([]);
  });

  it('should refuse a line the channel gave no rate for when none is picked', async () => {
    const refused = await accept([{ lineId: 'line-1' }]).expect(400);
    expect(refused.body.code).toBe('ORDER_UNMATCHED_TAX_RATE_REQUIRED');
  });

  it('should let a viewer read but not write', async () => {
    const viewer = await loginAsViewer(harness.getHttp(), harness.getDataSource());
    const asViewer = { Authorization: `Bearer ${viewer}` };

    await harness.getHttp().get(base).set(asViewer).expect(200);
    await harness
      .getHttp()
      .post(`${base}/accept`)
      .set(asViewer)
      .send({ lines: [{ lineId: 'line-1', taxRate: '8' }] })
      .expect(403);
  });

  it('should find waiting orders by offer alone when no reason code is given', async () => {
    // Typed structurally: the port is intra-context (the order-note.int-spec.ts precedent).
    const repository = harness.getApp().get<{
      findHeldByReasonCode(
        filter: {
          reasonCode?: string;
          offerRefs?: readonly { connectionId: string; externalId: string }[];
        },
        page: { afterId: string | null; limit: number }
      ): Promise<OrderRecord[]>;
    }>(ORDER_RECORD_REPOSITORY_TOKEN, { strict: false });

    const byOffer = await repository.findHeldByReasonCode(
      { offerRefs: [{ connectionId: sourceId, externalId: 'off-1' }] },
      { afterId: null, limit: 100 }
    );
    expect(byOffer.map((order) => order.internalOrderId)).toEqual([ORDER_ID]);

    // The reason carries no `[code]` marker, so a reason-code read selects nothing.
    const byReason = await repository.findHeldByReasonCode(
      { reasonCode: 'multipack-without-bundle', offerRefs: [{ connectionId: sourceId, externalId: 'off-1' }] },
      { afterId: null, limit: 100 }
    );
    expect(byReason).toEqual([]);
  });
});
