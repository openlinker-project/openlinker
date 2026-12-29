/**
 * Firms Integration Test (#4670)
 *
 * The migration on a database that already holds connections, and the two
 * writes a mocked repository cannot prove: one default firm under concurrency,
 * and a plan item completed in place.
 *
 * @module apps/api/test/integration
 */
import { DataSource } from 'typeorm';
import { FIRMS_SERVICE_TOKEN, FirmNameTakenError, type IFirmsService } from '@openlinker/core/firms';
import { CreateFirms1968470000000 } from '../../src/migrations/1968470000000-create-firms';
import { createPrestashopWizardConnectionDto } from './fixtures/connection.fixtures';
import { loginAsAdmin } from './helpers/test-auth.helper';
import type { IntegrationTestHarness } from './setup';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';

describe('Firms (#4670)', () => {
  let harness: IntegrationTestHarness;
  let firms: IFirmsService;

  beforeAll(async () => {
    harness = await getTestHarness();
    firms = harness.getApp().get<IFirmsService>(FIRMS_SERVICE_TOKEN, { strict: false });
  });
  afterEach(async () => {
    await resetTestHarness();
  });
  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('migration', () => {
    const DB = 'firms_migration';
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
    });
    afterEach(async () => {
      await db.destroy();
      await harness.getDataSource().query(`DROP DATABASE IF EXISTS "${DB}"`);
    });

    const migrate = async (direction: 'up' | 'down'): Promise<void> => {
      const runner = db.createQueryRunner();
      try {
        await new CreateFirms1968470000000()[direction](runner);
      } finally {
        await runner.release();
      }
    };

    it('should put every connection but the OMS in one unnamed firm and change nothing else', async () => {
      await db.query(`INSERT INTO "connections" ("platformType", "status") VALUES
        ('allegro', 'active'), ('prestashop', 'archived'), ('inpost', 'needs_reauth'), ('openlinker', 'active')`);
      const before = await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`);
      await migrate('up');

      const created = await db.query(`SELECT * FROM "firms"`);
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({ name: null, isDefault: true, skippedSteps: [], setupPlan: null });
      const after = await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`);
      expect(after).toEqual(
        before.map((row: { platformType: string }) => ({
          ...row,
          firmId: row.platformType === 'openlinker' ? null : created[0].id,
          statusChangedAt: null,
        }))
      );
      await expect(db.query(`DELETE FROM "firms"`)).rejects.toThrow('FK_connections_firm');

      await migrate('down');
      expect(await db.query(`SELECT * FROM "connections" ORDER BY "platformType"`)).toEqual(before);
    });

    it('should create no firm on an install without connections of its own', async () => {
      await db.query(`INSERT INTO "connections" ("platformType", "status") VALUES ('openlinker', 'active')`);
      await migrate('up');
      expect(await db.query(`SELECT * FROM "firms"`)).toEqual([]);
    });
  });

  it('should create one default firm when connections are added at the same moment', async () => {
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => firms.resolveFirmForNewConnection({ platformType: 'x' }))
    );
    expect(new Set(ids).size).toBe(1);
    expect(await firms.list()).toMatchObject([{ name: null, isDefault: true }]);
  });

  it('should give a connection created over HTTP to the only firm', async () => {
    const http = harness.getHttp();
    const token = await loginAsAdmin(http, harness.getDataSource());
    const { body } = await http
      .post('/v1/connections')
      .set('Authorization', `Bearer ${token}`)
      .send(createPrestashopWizardConnectionDto({ name: 'Shop' }))
      .expect(201);
    const [firm] = await firms.list();
    expect(
      await harness.getDataSource().query(`SELECT "firmId" FROM connections WHERE id = $1`, [body.id])
    ).toEqual([{ firmId: firm.id }]);
  });

  it('should refuse a name that differs only in case', async () => {
    await firms.create({ name: 'Sklep Ani' });
    await expect(firms.create({ name: 'SKLEP  ani' })).rejects.toThrow(FirmNameTakenError);
  });

  it('should complete one plan item and leave the others in order', async () => {
    const item = (id: string) => ({ id, platformType: 'allegro', roles: ['sales'] as const });
    const firm = await firms.create({
      name: 'A',
      setupPlan: { guide: true, items: [item('a'), item('b'), item('c')], marketplaceLabels: false },
    });
    await firms.completeSetupItem(firm.id, 'b', 'conn-1');
    await firms.completeSetupItem(firm.id, 'gone', 'conn-2');
    expect((await firms.get(firm.id)).setupPlan?.items).toEqual([
      item('a'),
      { ...item('b'), connectionId: 'conn-1' },
      item('c'),
    ]);
  });

  it('should keep a connection that a login made while an older tab saves the plan', async () => {
    const item = { id: 'a', platformType: 'allegro', roles: ['sales'] as const };
    const plan = { guide: true, items: [item], marketplaceLabels: false };
    const firm = await firms.create({ name: 'A', setupPlan: plan });
    await firms.completeSetupItem(firm.id, 'a', 'conn-1');
    const saved = await firms.update(firm.id, { setupPlan: plan });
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
    const send = (method: 'post' | 'patch' | 'put' | 'delete' | 'get', path: string, body?: object) =>
      http[method](`/v1/${path}`).set('Authorization', `Bearer ${token}`).send(body);
    const connect = async (extra: object): Promise<Record<string, unknown>> => {
      const dto = { ...createPrestashopWizardConnectionDto({ name: 'Shop' }), ...extra };
      const { body } = await send('post', 'connections', dto).expect(201);
      return body as Record<string, unknown>;
    };

    it('should create, rename and delete a firm, and refuse a taken name', async () => {
      const { body: a } = (await send('post', 'firms', { name: 'A' }).expect(201)) as {
        body: { id: string };
      };
      await send('post', 'firms', { name: 'B' }).expect(201);
      const taken = await send('patch', `firms/${a.id}`, { name: ' b ' }).expect(409);
      expect(taken.body).toMatchObject({ code: 'FIRM_NAME_TAKEN' });
      const renamed = await send('patch', `firms/${a.id}`, { name: 'C', skippedSteps: ['shipping'] });
      expect(renamed.body).toMatchObject({ name: 'C', skippedSteps: ['shipping'], setupPlan: null });
      await send('delete', `firms/${a.id}`).expect(204);
      await send('patch', `firms/${a.id}`, { name: 'D' }).expect(404);
    });

    it('should give every firm its own colour and change it only to a colour', async () => {
      const make = async (name: string): Promise<{ id: string; color: string }> =>
        (await send('post', 'firms', { name }).expect(201)).body as { id: string; color: string };
      const [a, b] = [await make('A'), await make('B')];
      expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(b.color).not.toBe(a.color);
      const painted = await send('patch', `firms/${b.id}`, { color: '#ffe900' }).expect(200);
      expect(painted.body).toMatchObject({ name: 'B', color: '#ffe900' });
      await send('patch', `firms/${b.id}`, { color: 'red;}' }).expect(400);
    });

    it('should refuse a plan that carries anything but the plan', async () => {
      const refused = await send('post', 'firms', {
        name: 'A',
        setupPlan: { ...plan, clientSecret: 'x' },
      }).expect(400);
      expect(refused.body).toMatchObject({ code: 'FIRM_SETUP_PLAN_INVALID' });
      expect(await firms.list()).toEqual([]);
    });

    it('should create a connection in the named firm, close its plan item and list by firm', async () => {
      const item = { id: 'i1', platformType: 'prestashop', roles: ['products'] as const };
      const a = await firms.create({ name: 'A', setupPlan: { ...plan, items: [item] } });
      const b = await firms.create({ name: 'B' });
      const shop = await connect({ firmId: a.id, setupItemId: 'i1' });
      expect(shop).toMatchObject({ firmId: a.id, sharedWithFirmIds: [], statusChangedAt: null });
      expect((await firms.get(a.id)).setupPlan?.items).toEqual([{ ...item, connectionId: shop.id }]);

      const list = async (query: string): Promise<unknown[]> =>
        (await send('get', `connections${query}`).expect(200)).body as unknown[];
      expect(await list('')).toHaveLength(1);
      expect(await list(`?firmId=${a.id}`)).toHaveLength(1);
      expect(await list(`?firmId=${b.id}`)).toEqual([]);
      await send('put', `connections/${String(shop.id)}/firm-shares/${b.id}`).expect(409);
    });

    it('should keep every field the connection list had before firms, in the same order', async () => {
      await connect({});
      const { body } = (await send('get', 'connections').expect(200)) as { body: object[] };
      expect(Object.keys(body[0])).toEqual([
        ...['id', 'platformType', 'name', 'status', 'config', 'credentialsBacked', 'credentialsStored'],
        ...['archivable', 'adapterKey', 'enabledCapabilities', 'supportedCapabilities'],
        ...['variantGrouping', 'defaultRateLimit', 'createdAt', 'updatedAt', 'publicConfig'],
        ...['firmId', 'sharedWithFirmIds', 'statusChangedAt'],
      ]);
    });
  });
});
