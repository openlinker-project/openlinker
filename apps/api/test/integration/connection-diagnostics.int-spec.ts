/**
 * Connection Diagnostics API Integration Test
 *
 * Vertical slice tests for the connection diagnostics endpoint:
 * GET /connections/:id/diagnostics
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
import { loginAsAdmin } from './helpers/test-auth.helper';
import { createTestConnection } from './helpers/test-connection.helper';
import { createTestSyncJob } from './fixtures/sync-job.fixtures';

describe('Connection Diagnostics API Integration', () => {
  let harness: IntegrationTestHarness;

  beforeAll(async () => {
    harness = await getTestHarness();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('GET /connections/:id/diagnostics', () => {
    it('should return diagnostics for an active connection', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      const connection = await createTestConnection(dataSource);

      const response = await http
        .get(`/v1/connections/${connection.id}/diagnostics`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.connectionId).toBe(connection.id);
      expect(response.body.connectionName).toBe('Test Connection');
      expect(response.body.connectionStatus).toBe('active');
      expect(response.body.recentJobs).toBeDefined();
      expect(Array.isArray(response.body.recentJobs)).toBe(true);
    });

    it('should include recent sync jobs in diagnostics with correct shape', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      const connection = await createTestConnection(dataSource);

      // Seed sync jobs for this connection
      await createTestSyncJob(dataSource, {
        connectionId: connection.id,
        jobType: 'master.inventory.syncByExternalId',
        status: 'succeeded',
      });
      await createTestSyncJob(dataSource, {
        connectionId: connection.id,
        jobType: 'marketplace.offers.sync',
        status: 'dead',
      });

      const response = await http
        .get(`/v1/connections/${connection.id}/diagnostics`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.recentJobs).toHaveLength(2);

      // Verify the shape of each job entry matches the FE contract
      const job = response.body.recentJobs[0];
      expect(job.id).toBeDefined();
      expect(job.jobType).toBeDefined();
      expect(job.status).toBeDefined();
      expect(job.createdAt).toBeDefined();
    });

    it('should return 404 for non-existent connection', async () => {
      const http = harness.getHttp();
      const dataSource = harness.getDataSource();
      const token = await loginAsAdmin(http, dataSource);

      await http
        .get('/v1/connections/00000000-0000-4000-8000-000000000000/diagnostics')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('should return 401 without token', async () => {
      const http = harness.getHttp();
      await http.get('/v1/connections/00000000-0000-4000-8000-000000000000/diagnostics').expect(401);
    });
  });

  /** Seeds a job and pins both timestamps, which the ORM would otherwise stamp as now. */
  async function seedJob(
    connectionId: string,
    jobType: string,
    status: 'succeeded' | 'dead' | 'queued',
    at: Date,
    lastError: string | null = null,
  ): Promise<string> {
    const dataSource = harness.getDataSource();
    const job = await createTestSyncJob(dataSource, {
      connectionId,
      jobType: jobType as never,
      status,
      lastError,
    });
    await dataSource.query('UPDATE sync_jobs SET "createdAt" = $1, "updatedAt" = $1 WHERE id = $2', [at, job.id]);
    return job.id;
  }

  const hoursAgo = (h: number): Date => new Date(Date.now() - h * 3600 * 1000);
  const AUTH = 'HTTP 401: Provided access token is invalid';

  describe('failures a later run fixed (#4530)', () => {
    it('should not report a failure as open once a newer run of the same job type succeeded', async () => {
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      const connection = await createTestConnection(harness.getDataSource());
      const deadId = await seedJob(connection.id, 'marketplace.orders.poll', 'dead', hoursAgo(48), AUTH);
      await seedJob(connection.id, 'marketplace.orders.poll', 'succeeded', hoursAgo(1));
      await seedJob(connection.id, 'master.product.syncAll', 'dead', hoursAgo(2), AUTH);

      const response = await http
        .get(`/v1/connections/${connection.id}/diagnostics`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      // The product sync never succeeded after its failure, so it stays open.
      expect(response.body.recentErrors).toEqual([AUTH]);
      // lastFailedAt is the open product-sync failure, newer than the fixed poll failure.
      expect(new Date(response.body.lastFailedAt).getTime()).toBeGreaterThan(
        new Date(response.body.lastSupersededFailureAt).getTime(),
      );
      expect(response.body.lastSupersededFailureAt).not.toBeNull();
      const fixed = response.body.recentJobs.find((j: { id: string }) => j.id === deadId);
      expect(fixed.supersededAt).not.toBeNull();
    });
  });

  describe('failures of per-entity jobs (#4530)', () => {
    it('should keep a per-entity failure open when the same job type later succeeded for another entity', async () => {
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      const connection = await createTestConnection(harness.getDataSource());
      const deadId = await seedJob(connection.id, 'marketplace.offer.create', 'dead', hoursAgo(48), AUTH);
      await seedJob(connection.id, 'marketplace.offer.create', 'succeeded', hoursAgo(1));

      const response = await http
        .get(`/v1/connections/${connection.id}/diagnostics`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.recentErrors).toEqual([AUTH]);
      expect(response.body.lastSupersededFailureAt).toBeNull();
      const open = response.body.recentJobs.find((j: { id: string }) => j.id === deadId);
      expect(open.supersededAt).toBeNull();
    });
  });

  describe('GET /connections/:id/diagnostics/job-history (#4530)', () => {
    it('should page the last 7 days, filter by result and job type, and list the types run', async () => {
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      const connection = await createTestConnection(harness.getDataSource());
      await seedJob(connection.id, 'marketplace.orders.poll', 'dead', hoursAgo(50), AUTH);
      await seedJob(connection.id, 'marketplace.orders.poll', 'queued', hoursAgo(40), AUTH);
      await seedJob(connection.id, 'marketplace.orders.poll', 'succeeded', hoursAgo(30));
      await seedJob(connection.id, 'master.inventory.syncBatch', 'succeeded', hoursAgo(20));
      // Outside the 7-day window: neither listed nor counted, nor offered as a type.
      await seedJob(connection.id, 'master.product.syncAll', 'dead', hoursAgo(24 * 8), AUTH);

      const all = await http
        .get(`/v1/connections/${connection.id}/diagnostics/job-history`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(all.body.total).toBe(4);
      expect(all.body.windowTotal).toBe(4);
      expect(all.body.errorTotal).toBe(2);
      expect(all.body.jobTypes).toEqual(['marketplace.orders.poll', 'master.inventory.syncBatch']);
      expect(all.body.items.map((j: { updatedAt: string }) => j.updatedAt)).toEqual(
        [...all.body.items.map((j: { updatedAt: string }) => j.updatedAt)].sort().reverse(),
      );

      const errors = await http
        .get(`/v1/connections/${connection.id}/diagnostics/job-history?result=error`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(errors.body.total).toBe(2);
      // A retrying (queued) job with an error counts, not only dead ones.
      expect(errors.body.items.map((j: { status: string }) => j.status).sort()).toEqual(['dead', 'queued']);
      // Both were followed by a successful poll.
      expect(errors.body.items.every((j: { supersededAt: string | null }) => j.supersededAt !== null)).toBe(true);

      const clean = await http
        .get(`/v1/connections/${connection.id}/diagnostics/job-history?result=clean&jobType=master.inventory.syncBatch`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(clean.body.total).toBe(1);

      const paged = await http
        .get(`/v1/connections/${connection.id}/diagnostics/job-history?limit=1&offset=1`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(paged.body.items).toHaveLength(1);
      // Counts are read once, for the first page; the client keeps that page's numbers.
      expect(paged.body.total).toBeNull();
      expect(paged.body.jobTypes).toBeNull();
    });

    it('should return 404 for an unknown connection', async () => {
      const http = harness.getHttp();
      const token = await loginAsAdmin(http, harness.getDataSource());
      await http
        .get('/v1/connections/00000000-0000-4000-8000-000000000000/diagnostics/job-history')
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });
  });
});
