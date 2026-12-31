/**
 * Shipping notice column - Integration Test (#4383)
 *
 * The per-connection outcome is one key of a jsonb column written by an atomic
 * `jsonb_set`; two connections answering at once must both survive, and a later
 * order upsert must not erase the column. Both claims live in SQL and ORM
 * mapping, so this runs against real Postgres.
 *
 * @module apps/api/test/integration/orders
 */
import { ORDER_RECORD_REPOSITORY_TOKEN } from '@openlinker/core/orders';
import type { ShippingNoticeEntry } from '@openlinker/core/orders';

import { createTestOrderRecord } from '../fixtures/order.fixtures';
import { loginAsAdmin, loginAsOperator, loginAsViewer } from '../helpers/test-auth.helper';
import {
  getTestHarness,
  IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from '../setup';

/** The slice of the repository this spec drives, declared locally (a `*RepositoryPort` is intra-context). */
interface ShippingNoticeWriter {
  recordShippingNotice(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void>;
  recordParcelLink(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void>;
  upsert(record: never): Promise<unknown>;
  findById(id: string): Promise<{ shippingNotice: Record<string, ShippingNoticeEntry> } | null>;
}

const SOURCE = 'conn-source';
const SHOP = 'conn-shop';
const AT = '2026-11-30T10:00:00.000Z';

describe('Shipping notice column (integration, #4383)', () => {
  let harness: IntegrationTestHarness;
  let repository: ShippingNoticeWriter;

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

  it('should keep both entries when two connections are written at once', async () => {
    const order = await createTestOrderRecord(harness.getDataSource());

    await Promise.all([
      repository.recordShippingNotice(order.internalOrderId, SOURCE, { state: 'ok', at: AT }),
      repository.recordShippingNotice(order.internalOrderId, SHOP, {
        state: 'rejected',
        at: AT,
        detail: '422',
      }),
    ]);

    const record = await repository.findById(order.internalOrderId);
    expect(record?.shippingNotice[SOURCE]).toEqual({ state: 'ok', at: AT });
    expect(record?.shippingNotice[SHOP]).toEqual({ state: 'rejected', at: AT, detail: '422' });
  });

  it('should overwrite one connection entry and leave the other', async () => {
    const order = await createTestOrderRecord(harness.getDataSource());
    await repository.recordShippingNotice(order.internalOrderId, SOURCE, { state: 'pending', at: AT });
    await repository.recordShippingNotice(order.internalOrderId, SHOP, { state: 'pending', at: AT });
    await repository.recordShippingNotice(order.internalOrderId, SOURCE, { state: 'ok', at: AT });

    const record = await repository.findById(order.internalOrderId);
    expect(record?.shippingNotice[SOURCE]?.state).toBe('ok');
    expect(record?.shippingNotice[SHOP]?.state).toBe('pending');
  });

  it('should cut a detail longer than 200 characters', async () => {
    const order = await createTestOrderRecord(harness.getDataSource());
    await repository.recordShippingNotice(order.internalOrderId, SOURCE, {
      state: 'rejected',
      at: AT,
      detail: 'x'.repeat(500),
    });
    const record = await repository.findById(order.internalOrderId);
    expect(record?.shippingNotice[SOURCE]?.detail).toHaveLength(200);
  });

  it('should keep the column when the order is upserted afterwards', async () => {
    const order = await createTestOrderRecord(harness.getDataSource());
    await repository.recordShippingNotice(order.internalOrderId, SOURCE, { state: 'ok', at: AT });

    const record = await repository.findById(order.internalOrderId);
    await repository.upsert(record as never);

    const after = await repository.findById(order.internalOrderId);
    expect(after?.shippingNotice[SOURCE]?.state).toBe('ok');
  });

  it('should read an order with no relay as an empty record', async () => {
    const order = await createTestOrderRecord(harness.getDataSource());
    const record = await repository.findById(order.internalOrderId);
    expect(record?.shippingNotice).toEqual({});
  });

  describe('parcel link check (#4692)', () => {
    const linkCheck = { waybills: ['6200'], checks: 3 };
    const read = async (id: string): Promise<ShippingNoticeEntry | undefined> =>
      (await repository.findById(id))?.shippingNotice[SOURCE];

    it('should replace what a relay wrote, and keep the count of reads', async () => {
      const { internalOrderId: id } = await createTestOrderRecord(harness.getDataSource());
      await repository.recordShippingNotice(id, SOURCE, { state: 'unsupported', at: AT });
      await repository.recordParcelLink(id, SOURCE, { state: 'not-linked', at: AT, linkCheck });
      expect(await read(id)).toEqual({ state: 'not-linked', at: AT, linkCheck });
    });

    it.each(['awaiting-link', 'linked', 'not-linked'] as const)(
      'should not let a later relay replace "%s", while another connection is still written',
      async (state) => {
        const { internalOrderId: id } = await createTestOrderRecord(harness.getDataSource());
        await repository.recordParcelLink(id, SOURCE, { state, at: AT, linkCheck });
        await repository.recordShippingNotice(id, SOURCE, { state: 'pending', at: AT });
        await repository.recordShippingNotice(id, SOURCE, { state: 'unsupported', at: AT });
        await repository.recordShippingNotice(id, SHOP, { state: 'ok', at: AT });

        expect(await read(id)).toEqual({ state, at: AT, linkCheck });
        expect((await repository.findById(id))?.shippingNotice[SHOP]).toEqual({ state: 'ok', at: AT });
      }
    );
  });

  describe('GET /orders/:id (#4385)', () => {
    async function seed(): Promise<string> {
      const order = await createTestOrderRecord(harness.getDataSource());
      await repository.recordShippingNotice(order.internalOrderId, order.sourceConnectionId, {
        state: 'ok',
        at: AT,
      });
      await repository.recordShippingNotice(order.internalOrderId, SHOP, {
        state: 'rejected',
        at: AT,
        detail: 'Woo 400',
      });
      return order.internalOrderId;
    }

    it('should return the source first and the error text to an admin', async () => {
      const id = await seed();
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      const res = await http.get(`/v1/orders/${id}`).set('Authorization', `Bearer ${token}`).expect(200);
      const body = res.body as { shippingNotice: Array<{ role: string; errorDetail?: string }> };
      expect(body.shippingNotice.map((e) => e.role)).toEqual(['source', 'mirror']);
      expect(body.shippingNotice[1].errorDetail).toBe('Woo 400');
    });

    it.each([
      ['operator', loginAsOperator],
      ['viewer', loginAsViewer],
    ])('should withhold the error text from a %s', async (_role, login) => {
      const id = await seed();
      const http = harness.getHttp();
      const token = await login(http, harness.getDataSource());
      const res = await http.get(`/v1/orders/${id}`).set('Authorization', `Bearer ${token}`).expect(200);
      const body = res.body as { shippingNotice: Array<Record<string, unknown>> };
      expect(body.shippingNotice).toHaveLength(2);
      expect(body.shippingNotice.every((e) => !('errorDetail' in e))).toBe(true);
    });

    it('should return an empty array when nothing was relayed', async () => {
      const order = await createTestOrderRecord(harness.getDataSource());
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      const res = await http
        .get(`/v1/orders/${order.internalOrderId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect((res.body as { shippingNotice: unknown[] }).shippingNotice).toEqual([]);
    });
  });
});
