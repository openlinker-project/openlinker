/**
 * Sales-document last row per country (#4507) - Int-Spec
 *
 * Two properties only Postgres can prove:
 *
 * 1. The migration's data step. `1966600000000-add-sales-document-country-default-mode`
 *    gives every country with an ACTIVE rule and no default an explicit `hold`
 *    row, so a country that held unmatched orders before the upgrade still
 *    holds them after it. The harness builds its schema by `synchronize`, so
 *    nothing else runs the migration: this builds the full chain in a second
 *    database, reverses OUR migration, seeds the pre-upgrade shape, runs
 *    `up()` and reads the rows back, CHECK constraint included.
 * 2. `POST /v1/sales-documents/rules/preview-set` answers counts and writes
 *    nothing - the row counts of every table it could touch are compared
 *    before and after.
 *
 * @module apps/api/test/integration/sales-documents
 */
import { DataSource, type QueryRunner } from 'typeorm';
import { OrderRecordOrmEntity } from '@openlinker/core/orders/orm-entities';
import { ensureMigrationPrerequisites } from '../../../src/database/ensure-migration-prerequisites';
import { AddSalesDocumentCountryDefaultMode1966600000000 } from '../../../src/migrations/1966600000000-add-sales-document-country-default-mode';
import {
  getTestHarness,
  resetTestHarness,
  teardownTestHarness,
  type IntegrationTestHarness,
} from '../setup';
import { createTestConnection } from '../helpers/test-connection.helper';
import { loginAsAdmin } from '../helpers/test-auth.helper';

const CONNECTION = '11111111-1111-4111-8111-111111111111';

describe('Sales-document last row per country (#4507)', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('migration data step', () => {
    const DB = 'sd_country_default_mode_migration';
    const migration = new AddSalesDocumentCountryDefaultMode1966600000000();
    let migrated: DataSource;
    let runner: QueryRunner;

    const q = <T = Array<Record<string, unknown>>>(sql: string, params: unknown[] = []): Promise<T> =>
      runner.query(sql, params) as Promise<T>;

    beforeAll(async () => {
      const options = harness.getDataSource().options as {
        host: string;
        port: number;
        username: string;
        password: string;
      };
      await harness.getDataSource().query(`DROP DATABASE IF EXISTS "${DB}"`);
      await harness.getDataSource().query(`CREATE DATABASE "${DB}"`);
      migrated = new DataSource({
        type: 'postgres',
        host: options.host,
        port: options.port,
        username: options.username,
        password: options.password,
        database: DB,
        synchronize: false,
        migrationsRun: false,
        entities: [],
        migrations: [`${__dirname}/../../../src/migrations/*.ts`],
      });
      await migrated.initialize();
      await ensureMigrationPrerequisites(migrated);
      await migrated.runMigrations();
      runner = migrated.createQueryRunner();
      await runner.connect();
      await migration.down(runner);
      await seed();
      await migration.up(runner);
    }, 240000);

    afterAll(async () => {
      if (runner) await runner.release();
      if (migrated?.isInitialized) await migrated.destroy();
      await harness.getDataSource().query(`DROP DATABASE IF EXISTS "${DB}"`);
    });

    async function seed(): Promise<void> {
      await q(
        `INSERT INTO "connections" ("id","platformType","name","status","config","credentialsRef")
         VALUES ($1,'infakt','Invoices','active','{}'::jsonb,'')`,
        [CONNECTION],
      );
      const rule = (country: string, hash: string, status: string): Promise<unknown> =>
        q(
          `INSERT INTO "sales_document_rules"
            ("country","conditions","conditions_hash","document_kind","connection_id","effective_from","status")
           VALUES ($1,'[{"field":"buyerHasTaxId","op":"eq","value":true}]'::jsonb,$2,'invoice',$3,'2020-01-01',$4)`,
          [country, hash, CONNECTION, status],
        );
      // PL: two active rules, no default -> one hold row.
      await rule('PL', 'h-pl-1', 'active');
      await rule('PL', 'h-pl-2', 'active');
      // DE: an active rule AND a default -> untouched.
      await rule('DE', 'h-de', 'active');
      await q(
        `INSERT INTO "sales_document_country_defaults" ("country","document_kind","connection_id")
         VALUES ('DE','fiscal-receipt',$1)`,
        [CONNECTION],
      );
      // CZ: a draft only -> drafts never counted, no row.
      await rule('CZ', 'h-cz', 'draft');
      // Rest of world: an active rule, no default -> no row (nothing to inherit).
      await rule('*', 'h-row', 'active');
    }

    const rows = (): Promise<Array<{ country: string; mode: string; document_kind: string | null }>> =>
      q(
        `SELECT "country", "mode", "document_kind" FROM "sales_document_country_defaults" ORDER BY "country"`,
      );

    it('should give a country with active rules and no default an explicit hold row, and touch nothing else', async () => {
      expect(await rows()).toEqual([
        { country: 'DE', mode: 'document', document_kind: 'fiscal-receipt' },
        { country: 'PL', mode: 'hold', document_kind: null },
      ]);
    });

    it('should refuse a document row with no connection and a hold row that names one', async () => {
      await expect(
        q(`INSERT INTO "sales_document_country_defaults" ("country","mode","document_kind") VALUES ('FR','document','invoice')`),
      ).rejects.toThrow(/CHK_sales_document_country_defaults_mode/);
      await expect(
        q(
          `INSERT INTO "sales_document_country_defaults" ("country","mode","connection_id") VALUES ('FR','hold',$1)`,
          [CONNECTION],
        ),
      ).rejects.toThrow(/CHK_sales_document_country_defaults_mode/);
    });

    it('should reverse cleanly and add the hold row once more on a second up()', async () => {
      await migration.down(runner);
      expect(
        await q(`SELECT "country", "document_kind" FROM "sales_document_country_defaults" ORDER BY "country"`),
      ).toEqual([{ country: 'DE', document_kind: 'fiscal-receipt' }]);

      await migration.up(runner);
      expect(await rows()).toEqual([
        { country: 'DE', mode: 'document', document_kind: 'fiscal-receipt' },
        { country: 'PL', mode: 'hold', document_kind: null },
      ]);
    });
  });

  describe('POST /v1/sales-documents/rules/preview-set', () => {
    let token: string;
    let connectionId: string;

    beforeEach(async () => {
      const connection = await createTestConnection(harness.getDataSource(), {
        platformType: 'allegro',
        name: 'Allegro source',
        adapterKey: 'allegro.test.unused',
      });
      connectionId = connection.id;
      token = await loginAsAdmin(harness.getHttp(), harness.getDataSource());
    });

    afterEach(async () => {
      await resetTestHarness();
    });

    async function seedOrder(id: string, buyerTaxId: string): Promise<void> {
      await harness.getDataSource().getRepository(OrderRecordOrmEntity).save({
        internalOrderId: id,
        sourceConnectionId: connectionId,
        orderSnapshot: { orderNumber: id, shippingAddress: { country: 'PL' } },
        totalAmount: 100,
        currency: 'PLN',
        placedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        buyerTaxId,
        searchText: id,
      } as Partial<OrderRecordOrmEntity>);
    }

    const counts = async (): Promise<Record<string, number>> => {
      const tables = ['sales_document_rules', 'sales_document_country_defaults', 'sync_jobs', 'order_records'];
      const result: Record<string, number> = {};
      for (const table of tables) {
        const rows: Array<{ n: number }> = await harness
          .getDataSource()
          .query(`SELECT count(*)::int AS n FROM "${table}"`);
        const [row] = rows;
        result[table] = row.n;
      }
      return result;
    };

    it('should count the waiting orders per outcome and write nothing', async () => {
      await seedOrder('o-company', '5252556107');
      await seedOrder('o-consumer', '');
      const before = await counts();
      const blocksBefore: unknown[] = await harness
        .getDataSource()
        .query(`SELECT "internalOrderId", "salesDocumentBlockReason" FROM "order_records" ORDER BY 1`);

      const response = await harness
        .getHttp()
        .post('/v1/sales-documents/rules/preview-set')
        .set('Authorization', `Bearer ${token}`)
        .send({
          country: 'PL',
          rules: [
            {
              conditions: [{ field: 'buyerHasTaxId', op: 'eq', boolValue: true }],
              documentKind: 'invoice',
              connectionId,
            },
          ],
          lastRow: { mode: 'document', documentKind: 'fiscal-receipt', connectionId },
        })
        .expect(200);

      expect(response.body).toEqual({
        total: 2,
        capped: false,
        outcomes: [
          { outcome: 'document', documentKind: 'fiscal-receipt', reason: null, count: 1, sample: ['o-consumer'] },
          { outcome: 'document', documentKind: 'invoice', reason: null, count: 1, sample: ['o-company'] },
        ],
      });
      expect(await counts()).toEqual(before);
      expect(
        await harness
          .getDataSource()
          .query(`SELECT "internalOrderId", "salesDocumentBlockReason" FROM "order_records" ORDER BY 1`),
      ).toEqual(blocksBefore);
    });

    it('should hold the unmatched orders under a hold last row', async () => {
      await seedOrder('o-consumer', '');

      const response = await harness
        .getHttp()
        .post('/v1/sales-documents/rules/preview-set')
        .set('Authorization', `Bearer ${token}`)
        .send({ country: 'PL', rules: [], lastRow: { mode: 'hold' } })
        .expect(200);

      expect((response.body as { outcomes: unknown[] }).outcomes).toEqual([
        { outcome: 'held', documentKind: null, reason: 'country-set-to-hold', count: 1, sample: ['o-consumer'] },
      ]);
    });
  });
});
