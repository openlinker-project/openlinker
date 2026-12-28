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
});
