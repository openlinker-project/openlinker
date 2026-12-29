/**
 * Discard Queued Sync Jobs Integration Test (#4460)
 *
 * Switching a connection's capability off deletes that connection's queued
 * jobs of the capability's job types. The status and type filters are what
 * keep `running` jobs and terminal history safe, so this runs the real DELETE
 * against Postgres over a mix of rows that must survive.
 *
 * @module apps/api/test/integration
 */
import { SYNC_JOBS_SERVICE_TOKEN, type ISyncJobsService } from '@openlinker/core/sync';
import { SyncJobOrmEntity } from '@openlinker/core/sync/orm-entities';

import { createTestSyncJob } from './fixtures/sync-job.fixtures';
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { IntegrationTestHarness } from './setup';

const CONNECTION_ID = '44604460-4460-4460-8460-446044604460';
const OTHER_CONNECTION_ID = '99999999-9999-4999-8999-999999999999';

describe('discard queued sync jobs (integration)', () => {
  let harness: IntegrationTestHarness;
  let syncJobs: ISyncJobsService;

  beforeAll(async () => {
    harness = await getTestHarness();
    syncJobs = harness.getApp().get<ISyncJobsService>(SYNC_JOBS_SERVICE_TOKEN);
    // The assertions read the whole table, and a worker's database can still
    // hold the previous spec file's last rows.
    await resetTestHarness();
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  it('should delete only the queued rows of the listed types on that connection', async () => {
    const ds = harness.getDataSource();
    const doomedOffers = await createTestSyncJob(ds, {
      connectionId: CONNECTION_ID,
      jobType: 'marketplace.offers.sync',
      status: 'queued',
    });
    const doomedStatus = await createTestSyncJob(ds, {
      connectionId: CONNECTION_ID,
      jobType: 'marketplace.offer.statusSync',
      status: 'queued',
    });
    const survivors = await Promise.all([
      // Listed type, but already claimed or finished: left alone.
      createTestSyncJob(ds, {
        connectionId: CONNECTION_ID,
        jobType: 'marketplace.offers.sync',
        status: 'running',
      }),
      createTestSyncJob(ds, {
        connectionId: CONNECTION_ID,
        jobType: 'marketplace.offer.statusSync',
        status: 'dead',
      }),
      // Queued on this connection, but a type that is not listed.
      createTestSyncJob(ds, {
        connectionId: CONNECTION_ID,
        jobType: 'marketplace.orders.poll',
        status: 'queued',
      }),
      // Queued and listed, but another connection.
      createTestSyncJob(ds, {
        connectionId: OTHER_CONNECTION_ID,
        jobType: 'marketplace.offers.sync',
        status: 'queued',
      }),
    ]);

    const deleted = await syncJobs.discardQueuedJobs(CONNECTION_ID, [
      'marketplace.offers.sync',
      'marketplace.offer.statusSync',
    ]);

    expect(deleted).toBe(2);
    const remaining = await ds.getRepository(SyncJobOrmEntity).find();
    const remainingIds = remaining.map((r) => r.id).sort();
    expect(remainingIds).toEqual(survivors.map((s) => s.id).sort());
    expect(remainingIds).not.toContain(doomedOffers.id);
    expect(remainingIds).not.toContain(doomedStatus.id);
  });

  it('should delete nothing for an empty job type list', async () => {
    const ds = harness.getDataSource();
    await createTestSyncJob(ds, {
      connectionId: CONNECTION_ID,
      jobType: 'marketplace.offers.sync',
      status: 'queued',
    });

    await expect(syncJobs.discardQueuedJobs(CONNECTION_ID, [])).resolves.toBe(0);
    expect(await ds.getRepository(SyncJobOrmEntity).count()).toBe(1);
  });
});
