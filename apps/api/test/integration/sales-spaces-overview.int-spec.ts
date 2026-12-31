/**
 * What the connections page draws (#4673, ADR-093)
 *
 * The drawn way must be the way a real order takes, and drawing it must not
 * cost more with more connections.
 *
 * @module apps/api/test/integration
 */
import type { ConnectionOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import {
  FULFILLMENT_PROCESSOR_KIND,
  FULFILLMENT_ROUTING_SERVICE_TOKEN,
  type IFulfillmentRoutingService,
} from '@openlinker/core/mappings';
import {
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  type ISalesDocumentRulesService,
} from '@openlinker/core/sales-documents';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import type { SalesSpacesOverviewDto, OverviewConnectionDto } from '../../src/sales-spaces/http/dto/sales-spaces-overview.dto';
import { createTestOrderRecord } from './fixtures/order.fixtures';
import { installConnectedAccounts, type ConnectedAccounts } from './helpers/connected-accounts.helper';
import { loginAsAdmin } from './helpers/test-auth.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Sales spaces overview', () => {
  let harness: IntegrationTestHarness;
  let accounts: ConnectedAccounts;
  let token: string | undefined;

  beforeAll(async () => {
    harness = await getTestHarness();
    accounts = installConnectedAccounts(harness);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    token = undefined;
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  const read = async (): Promise<SalesSpacesOverviewDto> => {
    const http = harness.getHttp();
    token ??= await loginAsAdmin(http, harness.getDataSource());
    const response = await http
      .get('/v1/sales-spaces/overview')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return response.body as SalesSpacesOverviewDto;
  };
  const find = (overview: SalesSpacesOverviewDto, { id }: { id: string }): OverviewConnectionDto => {
    const found = overview.connections.find((connection) => connection.id === id);
    if (!found) throw new Error(`Connection ${id} is not in the overview`);
    return found;
  };
  const routing = (): IFulfillmentRoutingService =>
    harness.getApp().get<IFulfillmentRoutingService>(FULFILLMENT_ROUTING_SERVICE_TOKEN);
  const documents = (): ISalesDocumentRulesService =>
    harness.getApp().get<ISalesDocumentRulesService>(SALES_DOCUMENT_RULES_SERVICE_TOKEN);

  it('should draw the way a real order takes', async () => {
    const [shop, other] = [await accounts.add('shop', 'Shop 1'), await accounts.add('shop', 'Shop 2')];
    const inpost = await accounts.add('carrier', 'InPost');
    const issuer = await accounts.add('issuer', 'inFakt');
    const chosen = await accounts.add('channel', 'Chosen', {
      config: {
        masterCatalogConnectionId: other.id,
        orderDestination: 'one-shop',
        serviceChoices: { locker: inpost.id, courier: 'none', invoice: issuer.id, receipt: 'none' },
      },
    });
    const nowhere = await accounts.add('channel', 'Nowhere', { config: { orderDestination: 'none' } });
    const open = await accounts.add('channel', 'Open');

    const overview = await read();
    expect(find(overview, chosen).way).toEqual({
      shop: { connectionId: other.id, by: 'choice' },
      locker: { connectionId: inpost.id, by: 'choice' },
      courier: { connectionId: null, by: 'nobody' },
      invoice: { connectionId: issuer.id, by: 'choice' },
      receipt: { connectionId: null, by: 'nobody' },
      rules: { shipping: false, documents: false },
      orders: { onlyToShop: true, otherShopIds: [shop.id] },
    });
    expect(await accounts.placeOrder(chosen)).toEqual(['Shop 2']);
    expect(await accounts.payOrder(chosen)).toMatchObject({ kind: 'none' });
    expect(await accounts.issuers()).toEqual(['inFakt']);

    expect(find(overview, nowhere).way?.shop).toEqual({ connectionId: null, by: 'nobody' });
    expect(await accounts.placeOrder(nowhere, 'ol_order_2')).toEqual([]);

    // Nobody chose and there are two: the page asks, the order still goes to both.
    expect(find(overview, open).way?.shop).toEqual({ connectionId: null, by: 'not-chosen' });
    expect(await accounts.placeOrder(open, 'ol_order_3')).toEqual(['Shop 1', 'Shop 2']);

    expect(find(overview, shop).way).toMatchObject({ shop: { by: 'shop' }, locker: { by: 'shop' } });
    expect(find(overview, shop).way?.orders).toEqual({ onlyToShop: false, otherShopIds: [other.id] });
    expect(await accounts.placeOrder(shop, 'ol_order_4')).toEqual(['Shop 2']);
    expect(find(overview, inpost).way).toBeNull();
  });

  it('should show what an install set up before the page existed really does', async () => {
    const shop = await accounts.add('shop', 'Shop 1');
    const inpost = await accounts.add('carrier', 'InPost');
    const issuer = await accounts.add('issuer', 'inFakt');
    const allegro = await accounts.add('channel', 'Allegro');
    await routing().replaceRules(allegro.id, [
      {
        sourceDeliveryMethodId: 'm1',
        processorKind: FULFILLMENT_PROCESSOR_KIND.OlManagedCarrier,
        processorConnectionId: inpost.id,
      },
    ]);
    await documents().upsertCountryDefault({
      country: 'PL',
      documentKind: 'invoice',
      connectionId: issuer.id,
    });
    expect(find(await read(), allegro).way).toEqual({
      shop: { connectionId: shop.id, by: 'only-option' },
      locker: { connectionId: inpost.id, by: 'rules' },
      courier: { connectionId: inpost.id, by: 'rules' },
      invoice: { connectionId: issuer.id, by: 'rules' },
      receipt: { connectionId: null, by: 'not-chosen' },
      rules: { shipping: true, documents: false },
      orders: { onlyToShop: false, otherShopIds: [] },
    });
  });

  it('should keep the order handling of OpenLinker apart from the accounts', async () => {
    const shop = await accounts.add('shop', 'Shop');
    expect((await read()).oms).toBeNull();
    const oms = await accounts.add('shop', 'OMS', { platformType: 'openlinker' });
    const overview = await read();
    expect(overview.oms).toEqual({ id: oms.id, name: 'OMS' });
    expect(overview.connections.map(({ id }) => id)).toEqual([shop.id]);
  });

  it('should show an account nobody gave to a sales space in the only sales space there is', async () => {
    const shop = await accounts.add('shop', 'Shop');
    const db = harness.getDataSource();
    const [{ id: salesSpaceId }] = await db.query<{ id: string }[]>(
      `INSERT INTO "sales_spaces" ("isDefault") VALUES (true) RETURNING "id"`
    );
    expect(find(await read(), shop)).toMatchObject({ salesSpaceId, trouble: null });
    await db.query(`INSERT INTO "sales_spaces" ("name", "nameKey") VALUES ('B', 'b')`);
    expect(find(await read(), shop)).toMatchObject({ salesSpaceId: null, trouble: { kind: 'no-sales-space' } });
  });

  it('should count the orders of today and say when the last one came', async () => {
    const allegro = await accounts.add('channel', 'Allegro');
    const quiet = await accounts.add('channel', 'Quiet');
    const db = harness.getDataSource();
    const now = new Date();
    const old = new Date(now.getTime() - 3 * 24 * 3600 * 1000);
    for (const [index, placedAt] of [now, now, old].entries()) {
      await createTestOrderRecord(db, {
        internalOrderId: `ol_order_${index}`,
        sourceConnectionId: allegro.id,
        placedAt,
      });
    }
    const overview = await read();
    expect(find(overview, allegro)).toMatchObject({ ordersToday: 2, lastOrderAt: now.toISOString() });
    expect(find(overview, quiet)).toMatchObject({ ordersToday: 0, lastOrderAt: null });
  });

  it('should count an order without a placement time by when it was read', async () => {
    const woo = await accounts.add('channel', 'Woo');
    const db = harness.getDataSource();
    await createTestOrderRecord(db, { internalOrderId: 'ol_order_1', sourceConnectionId: woo.id });
    await db.query(`UPDATE "order_records" SET "placedAt" = NULL`);
    const [{ createdAt }] = await db.query<{ createdAt: Date }[]>(`SELECT "createdAt"::timestamptz AS "createdAt" FROM "order_records"`);
    expect(find(await read(), woo)).toMatchObject({ ordersToday: 1, lastOrderAt: createdAt.toISOString() });
  });

  it('should read the orders through their two indexes, not through the whole table', async () => {
    await accounts.add('channel', 'Allegro');
    const db = harness.getDataSource();
    // 20 other accounts with an order an hour, every second one without a placement time.
    // They end a day from now: just after midnight "today" would otherwise be empty,
    // and then an index on time alone is as cheap for the count of today.
    await db.query(`
      INSERT INTO "order_records" ("internalOrderId", "sourceConnectionId", "orderSnapshot", "placedAt", "createdAt")
      SELECT 'ol_order_plan_' || n, md5('account ' || n % 20)::uuid, '{}',
        CASE WHEN n / 20 % 2 = 0 THEN at END, at
      FROM generate_series(1, 4000) AS n, LATERAL (SELECT now() + interval '1 day' - n * interval '1 hour') AS t(at)`);
    await db.query('ANALYZE "order_records"');

    const query = jest.spyOn(PostgresQueryRunner.prototype, 'query');
    await read();
    const [sql, params] =
      query.mock.calls.find(([text]) => text.includes('AS connection(id)')) ?? [];
    query.mockRestore();
    if (sql === undefined) throw new Error('The orders were not read');

    const [{ 'QUERY PLAN': plan }] = await db.query<{ 'QUERY PLAN': unknown }[]>(
      `EXPLAIN (FORMAT JSON) ${sql}`,
      params
    );
    const scans: Record<string, unknown>[] = [];
    JSON.stringify(plan, (_key, node: unknown) => {
      if (typeof node === 'object' && node !== null && 'Relation Name' in node) {
        scans.push(node as Record<string, unknown>);
      }
      return node;
    });
    expect(scans).toHaveLength(4);
    for (const scan of scans) {
      // Early in the day an index on time alone may count the orders of today. It
      // still reads only those, which the ">=" says.
      const own = [
        'IDX_order_records_connection_createdAt_unplaced',
        'IDX_order_records_connection_placedAt',
      ].includes(String(scan['Index Name']));
      expect(own ? '>= midnight' : String(scan['Index Cond'])).toContain('>=');
    }
  });

  it('should say what stopped and for whom', async () => {
    const [salesSpaceA, salesSpaceB] = [await accounts.salesSpace('Sales space A'), await accounts.salesSpace('Sales space B')];
    const allegro = await accounts.add('channel', 'Allegro', { salesSpaceId: salesSpaceA, status: 'needs_reauth' });
    const carrier = await accounts.add('carrier', 'InPost', { salesSpaceId: salesSpaceA, status: 'error' });
    await harness
      .getDataSource()
      .query(`INSERT INTO connection_sales_space_shares ("connectionId", "salesSpaceId") VALUES ($1, $2)`, [
        carrier.id,
        salesSpaceB,
      ]);
    const lost = await accounts.add('channel', 'Whose', { salesSpaceId: null } as Partial<ConnectionOrmEntity>);
    const overview = await read();
    expect(find(overview, allegro).trouble).toEqual({
      kind: 'key',
      effects: ['orders-not-fetched', 'offers-not-updated'],
      salesSpaceIds: [salesSpaceA],
    });
    expect(find(overview, carrier).trouble).toEqual({
      kind: 'key',
      effects: ['labels-not-printed'],
      salesSpaceIds: [salesSpaceA, salesSpaceB],
    });
    expect(find(overview, lost).trouble).toMatchObject({ kind: 'no-sales-space', salesSpaceIds: [] });
  });

  it('should show one unreadable part as unknown and keep the rest', async () => {
    await accounts.add('shop', 'Shop 1');
    const allegro = await accounts.add('channel', 'Allegro');
    jest.spyOn(documents(), 'listConfiguredCountries').mockRejectedValue(new Error('down'));
    expect(find(await read(), allegro).way).toMatchObject({
      shop: { by: 'only-option' },
      invoice: { connectionId: null, by: 'unknown' },
    });
  });

  it('should not read more with more connections', async () => {
    const reads = async (): Promise<number> => {
      const query = jest.spyOn(PostgresQueryRunner.prototype, 'query');
      await read();
      const count = query.mock.calls.length;
      query.mockRestore();
      return count;
    };
    await accounts.add('shop', 'Shop 1');
    for (let i = 0; i < 4; i += 1) await accounts.add('channel', `Channel ${i}`);
    await read();
    const few = await reads();
    for (let i = 4; i < 99; i += 1) await accounts.add('channel', `Channel ${i}`);
    expect(await reads()).toBe(few);
    expect(few).toBeGreaterThan(0);
  });
});
