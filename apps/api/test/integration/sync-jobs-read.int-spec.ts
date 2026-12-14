/**
 * Sync Jobs Read API Integration Test
 *
 * Vertical slice tests for the sync jobs read API:
 * GET /sync/jobs — list with pagination and filters
 * GET /sync/jobs/:id — detail view
 * findActiveJobByPayloadValue (#4458) — the JSONB "already being fetched?" read
 *
 * Uses real Postgres via Testcontainers.
 *
 * @module apps/api/test/integration
 */
import {
  getTestHarness,
  IntegrationTestHarness,
  resetTestHarness,
  teardownTestHarness,
} from './setup';
import { SYNC_JOBS_SERVICE_TOKEN, type ISyncJobsService, type SyncJob } from '@openlinker/core/sync';
import { loginAsAdmin } from './helpers/test-auth.helper';
import { createTestSyncJob } from './fixtures/sync-job.fixtures';

// Valid UUID v4 constants for filter tests
const TARGET_CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CONNECTION_ID = '99999999-9999-4999-8999-999999999999';
const NONEXISTENT_ID = '00000000-0000-4000-8000-000000000000';

describe('Sync Jobs Read API Integration', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
    // A worker's database outlives the previous spec file it ran, and some
    // specs reset in beforeEach only, so they leave their last test's rows
    // behind. The first test here asserts an empty list.
    await resetTestHarness();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('GET /sync/jobs', () => {
    it('should return empty list when no jobs exist', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      const response = await http
        .get('/v1/sync/jobs')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.items).toEqual([]);
      expect(response.body.total).toBe(0);
    });

    it('should return seeded sync jobs with correct shape', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      const job = await createTestSyncJob(dataSource, {
        jobType: 'master.inventory.syncByExternalId',
        status: 'queued',
      });

      const response = await http
        .get('/v1/sync/jobs')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.total).toBe(1);
      expect(response.body.items).toHaveLength(1);

      const item = response.body.items[0];
      expect(item.id).toBe(job.id);
      expect(item.jobType).toBe('master.inventory.syncByExternalId');
      expect(item.status).toBe('queued');
      expect(item.connectionId).toBeDefined();
      expect(item.createdAt).toBeDefined();
      expect(item.updatedAt).toBeDefined();
    });

    it('should filter by status', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      await createTestSyncJob(dataSource, { status: 'queued' });
      await createTestSyncJob(dataSource, { status: 'succeeded' });
      await createTestSyncJob(dataSource, { status: 'dead' });

      const response = await http
        .get('/v1/sync/jobs?status=queued')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.total).toBe(1);
      expect(response.body.items[0].status).toBe('queued');
    });

    it('should filter by connectionId', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      await createTestSyncJob(dataSource, { connectionId: TARGET_CONNECTION_ID });
      await createTestSyncJob(dataSource, { connectionId: OTHER_CONNECTION_ID });

      const response = await http
        .get(`/v1/sync/jobs?connectionId=${TARGET_CONNECTION_ID}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.total).toBe(1);
      expect(response.body.items[0].connectionId).toBe(TARGET_CONNECTION_ID);
    });

    it('should filter by jobType', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      await createTestSyncJob(dataSource, { jobType: 'master.inventory.syncByExternalId' });
      await createTestSyncJob(dataSource, { jobType: 'marketplace.offers.sync' });

      const response = await http
        .get('/v1/sync/jobs?jobType=master.inventory.syncByExternalId')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.total).toBe(1);
      expect(response.body.items[0].jobType).toBe('master.inventory.syncByExternalId');
    });

    it('should paginate results with limit and offset', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      for (let i = 0; i < 5; i++) {
        await createTestSyncJob(dataSource);
      }

      const page1 = await http
        .get('/v1/sync/jobs?limit=2&offset=0')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(page1.body.items).toHaveLength(2);
      expect(page1.body.total).toBe(5);
      expect(page1.body.limit).toBe(2);
      expect(page1.body.offset).toBe(0);

      const page2 = await http
        .get('/v1/sync/jobs?limit=2&offset=2')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(page2.body.items).toHaveLength(2);
      expect(page2.body.total).toBe(5);

      // Pages must not overlap
      const ids1 = page1.body.items.map((j: { id: string }) => j.id) as string[];
      const ids2 = page2.body.items.map((j: { id: string }) => j.id) as string[];
      expect(ids1.some((id) => ids2.includes(id))).toBe(false);
    });

    it('should return 401 without token', async () => {
      const http = harness.getHttp();
      await http.get('/v1/sync/jobs').expect(401);
    });

    // Issue #400 — Plan B for #391: outcome field on sync_jobs.
    describe('outcome field (issue #400)', () => {
      it('should expose outcome on the response DTO', async () => {
        const http = harness.getHttp();
        const dataSource = harness.getDataSource();
        const token = await loginAsAdmin(http, dataSource);

        await createTestSyncJob(dataSource, {
          jobType: 'marketplace.offer.create',
          status: 'succeeded',
          outcome: 'business_failure',
        });

        const response = await http
          .get('/v1/sync/jobs')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);

        expect(response.body.items).toHaveLength(1);
        expect(response.body.items[0].outcome).toBe('business_failure');
      });

      it('should return null outcome for queued / running / dead jobs', async () => {
        const http = harness.getHttp();
        const dataSource = harness.getDataSource();
        const token = await loginAsAdmin(http, dataSource);

        await createTestSyncJob(dataSource, { status: 'queued' });
        await createTestSyncJob(dataSource, { status: 'dead' });

        const response = await http
          .get('/v1/sync/jobs')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);

        expect(response.body.total).toBe(2);
        for (const item of response.body.items) {
          expect(item.outcome).toBeNull();
        }
      });

      it('should filter by outcome=business_failure', async () => {
        const http = harness.getHttp();
        const dataSource = harness.getDataSource();
        const token = await loginAsAdmin(http, dataSource);

        const failedJob = await createTestSyncJob(dataSource, {
          jobType: 'marketplace.offer.create',
          status: 'succeeded',
          outcome: 'business_failure',
        });
        await createTestSyncJob(dataSource, {
          jobType: 'marketplace.offer.create',
          status: 'succeeded',
          outcome: 'ok',
        });
        await createTestSyncJob(dataSource, { status: 'queued', outcome: null });

        const response = await http
          .get('/v1/sync/jobs?outcome=business_failure')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);

        expect(response.body.total).toBe(1);
        expect(response.body.items[0].id).toBe(failedJob.id);
        expect(response.body.items[0].outcome).toBe('business_failure');
      });

      it('should reject invalid outcome filter values', async () => {
        const http = harness.getHttp();
        const dataSource = harness.getDataSource();
        const token = await loginAsAdmin(http, dataSource);

        await http
          .get('/v1/sync/jobs?outcome=garbage')
          .set('Authorization', `Bearer ${token}`)
          .expect(400);
      });
    });
  });

  describe('GET /sync/jobs/:id', () => {
    it('should return sync job detail by id', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      const job = await createTestSyncJob(dataSource, {
        jobType: 'master.inventory.syncByExternalId',
      });

      const response = await http
        .get(`/v1/sync/jobs/${job.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.id).toBe(job.id);
      expect(response.body.jobType).toBe('master.inventory.syncByExternalId');
      expect(response.body.status).toBe('queued');
    });

    it('should return 404 for non-existent job', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      await http
        .get(`/v1/sync/jobs/${NONEXISTENT_ID}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('should return 401 without token', async () => {
      const http = harness.getHttp();
      await http.get(`/v1/sync/jobs/${NONEXISTENT_ID}`).expect(401);
    });
  });

  describe('findActiveJobByPayloadValue (#4458)', () => {
    const ORDER_SYNC = 'marketplace.order.sync' as const;
    const ORDER_ID = '3e895572-9297-4d80-b151-353deb95bff6';

    const syncJobs = (): ISyncJobsService =>
      harness.getApp().get<ISyncJobsService>(SYNC_JOBS_SERVICE_TOKEN);

    const seedOrderSync = async (
      overrides: NonNullable<Parameters<typeof createTestSyncJob>[1]> = {}
    ): Promise<string> => {
      const dataSource = harness.getDataSource();
      const { createdAt, ...rest } = overrides;
      const job = await createTestSyncJob(dataSource, {
        jobType: ORDER_SYNC,
        connectionId: TARGET_CONNECTION_ID,
        payloadJson: { schemaVersion: 1, externalOrderId: ORDER_ID },
        ...rest,
      });
      if (createdAt) {
        // createdAt is a CreateDateColumn; set it after the insert so the order is exact.
        await dataSource.query('UPDATE sync_jobs SET "createdAt" = $1 WHERE id = $2', [
          createdAt,
          job.id,
        ]);
      }
      return job.id;
    };

    const find = (): Promise<SyncJob | null> =>
      syncJobs().findActiveJobByPayloadValue(
        TARGET_CONNECTION_ID,
        ORDER_SYNC,
        'externalOrderId',
        ORDER_ID
      );

    it('should find a queued job whose payload names the order', async () => {
      const id = await seedOrderSync({ status: 'queued' });

      expect((await find())?.id).toBe(id);
    });

    it('should find a running job whose payload names the order', async () => {
      const id = await seedOrderSync({ status: 'running' });

      expect((await find())?.id).toBe(id);
    });

    it('should not report a succeeded or dead job as active', async () => {
      await seedOrderSync({ status: 'succeeded' });
      await seedOrderSync({ status: 'dead' });

      expect(await find()).toBeNull();
    });

    it('should ignore an active job on another connection, of another type or for another order', async () => {
      await seedOrderSync({ connectionId: OTHER_CONNECTION_ID });
      await seedOrderSync({ jobType: 'marketplace.orders.poll' });
      await seedOrderSync({
        payloadJson: { schemaVersion: 1, externalOrderId: 'a71c0f2e-5b4d-4e19-9c3a-2f6d81b0e954' },
      });

      expect(await find()).toBeNull();
    });

    it('should return the newest active job when there are several', async () => {
      await seedOrderSync({ status: 'queued', createdAt: new Date('2026-12-08T10:00:00.000Z') });
      const newest = await seedOrderSync({
        status: 'running',
        createdAt: new Date('2026-12-08T11:00:00.000Z'),
      });

      expect((await find())?.id).toBe(newest);
    });
  });
});
