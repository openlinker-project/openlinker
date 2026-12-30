/**
 * Sales spaces Integration Test (#4670)
 *
 * The migration on a database that already holds connections, and the two
 * writes a mocked repository cannot prove: one default sales space under concurrency,
 * and a plan item completed in place.
 *
 * @module apps/api/test/integration
 */
import { DataSource } from 'typeorm';
import {
  SALES_SPACES_SERVICE_TOKEN,
  SalesSpaceNameTakenError,
  type ISalesSpacesService,
} from '@openlinker/core/sales-spaces';
import { CreateFirms1968470000000 } from '../../src/migrations/1968470000000-create-firms';
import { RenameFirmsToSalesSpaces1968495000000 } from '../../src/migrations/1968495000000-rename-firms-to-sales-spaces';
import { createPrestashopWizardConnectionDto } from './fixtures/connection.fixtures';
import { loginAsAdmin } from './helpers/test-auth.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Sales spaces (#4670)', () => {
  let harness: IntegrationTestHarness;
  let salesSpaces: ISalesSpacesService;

  beforeAll(async () => {
    harness = await getTestHarness();
    salesSpaces = harness
      .getApp()
      .get<ISalesSpacesService>(SALES_SPACES_SERVICE_TOKEN, { strict: false });
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('migration', () => {
    const DB = 'sales_spaces_migration';
    let db: DataSource;

    beforeEach(async () => {
      const { host, port, username, password } = harness.getDataSource().options as {
        host: string;
        port: number;
        username: string;
        password: string;
      };
      await harness.getDataSource().query(`DROP DATABASE IF EXISTS "${DB}"`);
      await harness.getDataSource().query(`CREATE DATABASE "${DB}"`);
      db = new DataSource({ type: 'postgres', host, port, username, password, database: DB });
      await db.initialize();
      await db.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
      await db.query(`CREATE TABLE "connections" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(), "platformType" text, "status" text,
        "updatedAt" timestamp NOT NULL DEFAULT '2020-01-01')`);
      await db.query(`CREATE TABLE "order_records" (
        "destinationRoutingBlockReason" text, "salesDocumentUnresolvedReason" text)`);
      await db.query(`CREATE TABLE "saved_views" ("definition" jsonb)`);
    });
    afterEach(async () => {
      await db.destroy();
      await harness.getDataSource().query(`DROP DATABASE IF EXISTS "${DB}"`);
    });

    const migrate = async (direction: 'up' | 'down'): Promise<void> => {
      const runner = db.createQueryRunner();
      try {
        const steps = [new CreateFirms1968470000000(), new RenameFirmsToSalesSpaces1968495000000()];
        for (const step of direction === 'up' ? steps : steps.reverse())
          await step[direction](runner);
      } finally {
        await runner.release();
      }
    };

    it('should put every connection but the OMS in one unnamed sales space and change nothing else', async () => {
      await db.query(`INSERT INTO "connections" ("platformType", "status") VALUES
        ('allegro', 'active'), ('prestashop', 'archived'), ('inpost', 'needs_reauth'), ('openlinker', 'active')`);
      const before = await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`);
      await migrate('up');

      const created = await db.query(`SELECT * FROM "sales_spaces"`);
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        name: null,
        isDefault: true,
        skippedSteps: [],
        setupPlan: null,
      });
      const after = await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`);
      expect(after).toEqual(
        before.map((row: { platformType: string }) => ({
          ...row,
          salesSpaceId: row.platformType === 'openlinker' ? null : created[0].id,
          statusChangedAt: null,
        }))
      );
      await expect(db.query(`DELETE FROM "sales_spaces"`)).rejects.toThrow(
        'FK_connections_sales_space'
      );

      await migrate('down');
      expect(await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`)).toEqual(before);
    });

    it('should rename what orders and saved views keep, there and back', async () => {
      const kept = async (): Promise<unknown> => [
        await db.query(`SELECT * FROM "order_records"`),
        await db.query(`SELECT "definition" ->> 'query' AS "query" FROM "saved_views" ORDER BY 1`),
      ];
      await db.query(`INSERT INTO "order_records" VALUES
        ('chosen-shop-other-firm', 'issuer-of-another-firm'), ('source-without-firm', 'source-without-firm'), ('no-shop', NULL)`);
      await db.query(`INSERT INTO "saved_views" VALUES
        ('{"query": "health=synced&firmId=f1"}'), ('{"query": "q=firmId"}')`);
      const before = await kept();
      await migrate('up');
      expect(await db.query(`SELECT * FROM "order_records" ORDER BY 1`)).toEqual([
        {
          destinationRoutingBlockReason: 'chosen-shop-other-sales-space',
          salesDocumentUnresolvedReason: 'issuer-of-another-sales-space',
        },
        { destinationRoutingBlockReason: 'no-shop', salesDocumentUnresolvedReason: null },
        {
          destinationRoutingBlockReason: 'source-without-sales-space',
          salesDocumentUnresolvedReason: 'source-without-sales-space',
        },
      ]);
      expect(
        await db.query(`SELECT "definition" ->> 'query' AS "query" FROM "saved_views" ORDER BY 1`)
      ).toEqual([{ query: 'health=synced&salesSpaceId=f1' }, { query: 'q=firmId' }]);
      await migrate('down');
      const [orders, views] = (await kept()) as [unknown[], unknown[]];
      const [ordersBefore, viewsBefore] = before as [unknown[], unknown[]];
      expect(orders).toHaveLength(ordersBefore.length);
      expect(orders).toEqual(expect.arrayContaining(ordersBefore));
      expect(views).toEqual(viewsBefore);
    });

    it('should create no sales space on an install without connections of its own', async () => {
      await db.query(
        `INSERT INTO "connections" ("platformType", "status") VALUES ('openlinker', 'active')`
      );
      await migrate('up');
      expect(await db.query(`SELECT * FROM "sales_spaces"`)).toEqual([]);
    });
  });

  it('should create one default sales space when connections are added at the same moment', async () => {
    const ids = await Promise.all(
      Array.from({ length: 5 }, () =>
        salesSpaces.resolveSalesSpaceForNewConnection({ platformType: 'x' })
      )
    );
    expect(new Set(ids).size).toBe(1);
    expect(await salesSpaces.list()).toMatchObject([{ name: null, isDefault: true }]);
  });

  it('should give a connection created over HTTP to the only sales space', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const { body } = await http
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send(createPrestashopWizardConnectionDto({ name: 'Shop' }))
      .expect(201);
    const [salesSpace] = await salesSpaces.list();
    expect(
      await harness
        .getDataSource()
        .query(`SELECT "salesSpaceId" FROM connections WHERE id = $1`, [body.id])
    ).toEqual([{ salesSpaceId: salesSpace.id }]);
  });

  it('should refuse a name that differs only in case', async () => {
    await salesSpaces.create({ name: 'Sklep Ani' });
    await expect(salesSpaces.create({ name: 'SKLEP  ani' })).rejects.toThrow(
      SalesSpaceNameTakenError
    );
  });

  it('should complete one plan item and leave the others in order', async () => {
    const item = (id: string) => ({ id, platformType: 'allegro', roles: ['sales'] as const });
    const salesSpace = await salesSpaces.create({
      name: 'A',
      setupPlan: {
        guide: true,
        items: [item('a'), item('b'), item('c')],
        marketplaceLabels: false,
      },
    });
    await salesSpaces.completeSetupItem(salesSpace.id, 'b', 'conn-1');
    await salesSpaces.completeSetupItem(salesSpace.id, 'gone', 'conn-2');
    expect((await salesSpaces.get(salesSpace.id)).setupPlan?.items).toEqual([
      item('a'),
      { ...item('b'), connectionId: 'conn-1' },
      item('c'),
    ]);
  });

  it('should keep a connection that a login made while an older tab saves the plan', async () => {
    const item = { id: 'a', platformType: 'allegro', roles: ['sales'] as const };
    const plan = { guide: true, items: [item], marketplaceLabels: false };
    const salesSpace = await salesSpaces.create({ name: 'A', setupPlan: plan });
    await salesSpaces.completeSetupItem(salesSpace.id, 'a', 'conn-1');
    const saved = await salesSpaces.update(salesSpace.id, { setupPlan: plan });
    expect(saved.setupPlan?.items).toEqual([{ ...item, connectionId: 'conn-1' }]);
  });

  describe('over HTTP (#4672)', () => {
    const plan = { guide: true, items: [], marketplaceLabels: false };
    let http: ReturnType<IntegrationTestHarness['getHttp']>;
    let token: string;
    beforeEach(async () => {
      http = harness.getHttp();
      token = await loginAsAdmin(http, harness.getDataSource());
    });
    const send = (
      method: 'post' | 'patch' | 'put' | 'delete' | 'get',
      path: string,
      body?: object
    ) => http[method](`/v1/${path}`).set('Authorization', `Bearer ${token}`).send(body);
    const connect = async (extra: object): Promise<Record<string, unknown>> => {
      const dto = { ...createPrestashopWizardConnectionDto({ name: 'Shop' }), ...extra };
      const { body } = await send('post', 'connections', dto).expect(201);
      return body as Record<string, unknown>;
    };

    it('should create, rename and delete a sales space, and refuse a taken name', async () => {
      const { body: a } = (await send('post', 'sales-spaces', { name: 'A' }).expect(201)) as {
        body: { id: string };
      };
      await send('post', 'sales-spaces', { name: 'B' }).expect(201);
      const taken = await send('patch', `sales-spaces/${a.id}`, { name: ' b ' }).expect(409);
      expect(taken.body).toMatchObject({ code: 'SALES_SPACE_NAME_TAKEN' });
      const renamed = await send('patch', `sales-spaces/${a.id}`, {
        name: 'C',
        skippedSteps: ['shipping'],
      });
      expect(renamed.body).toMatchObject({
        name: 'C',
        skippedSteps: ['shipping'],
        setupPlan: null,
      });
      await send('delete', `sales-spaces/${a.id}`).expect(204);
      await send('patch', `sales-spaces/${a.id}`, { name: 'D' }).expect(404);
    });

    it('should give every sales space its own colour and change it only to a colour', async () => {
      const make = async (name: string): Promise<{ id: string; color: string }> =>
        (await send('post', 'sales-spaces', { name }).expect(201)).body as {
          id: string;
          color: string;
        };
      const [a, b] = [await make('A'), await make('B')];
      expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(b.color).not.toBe(a.color);
      const painted = await send('patch', `sales-spaces/${b.id}`, { color: '#ffe900' }).expect(200);
      expect(painted.body).toMatchObject({ name: 'B', color: '#ffe900' });
      await send('patch', `sales-spaces/${b.id}`, { color: 'red;}' }).expect(400);
    });

    it('should refuse a plan that carries anything but the plan', async () => {
      const refused = await send('post', 'sales-spaces', {
        name: 'A',
        setupPlan: { ...plan, clientSecret: 'x' },
      }).expect(400);
      expect(refused.body).toMatchObject({ code: 'SALES_SPACE_SETUP_PLAN_INVALID' });
      expect(await salesSpaces.list()).toEqual([]);
    });

    it('should create a connection in the named sales space, close its plan item and list by sales space', async () => {
      const item = { id: 'i1', platformType: 'prestashop', roles: ['products'] as const };
      const a = await salesSpaces.create({ name: 'A', setupPlan: { ...plan, items: [item] } });
      const b = await salesSpaces.create({ name: 'B' });
      const shop = await connect({ salesSpaceId: a.id, setupItemId: 'i1' });
      expect(shop).toMatchObject({
        salesSpaceId: a.id,
        sharedWithSalesSpaceIds: [],
        statusChangedAt: null,
      });
      expect((await salesSpaces.get(a.id)).setupPlan?.items).toEqual([
        { ...item, connectionId: shop.id },
      ]);

      const list = async (query: string): Promise<unknown[]> =>
        (await send('get', `connections${query}`).expect(200)).body as unknown[];
      expect(await list('')).toHaveLength(1);
      expect(await list(`?salesSpaceId=${a.id}`)).toHaveLength(1);
      expect(await list(`?salesSpaceId=${b.id}`)).toEqual([]);
      await send('put', `connections/${String(shop.id)}/sales-space-shares/${b.id}`).expect(409);
    });

    it('should keep every field the connection list had before sales spaces, in the same order', async () => {
      await connect({});
      const { body } = (await send('get', 'connections').expect(200)) as { body: object[] };
      expect(Object.keys(body[0])).toEqual([
        ...[
          'id',
          'platformType',
          'name',
          'status',
          'config',
          'credentialsBacked',
          'credentialsStored',
        ],
        ...['archivable', 'adapterKey', 'enabledCapabilities', 'supportedCapabilities'],
        ...['variantGrouping', 'defaultRateLimit', 'createdAt', 'updatedAt', 'publicConfig'],
        ...['salesSpaceId', 'sharedWithSalesSpaceIds', 'statusChangedAt'],
      ]);
    });
  });
});
