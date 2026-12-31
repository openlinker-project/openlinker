/**
 * Marketplace Offers Sync Handler Tests
 *
 * Unit tests for MarketplaceOffersSyncHandler.
 *
 * @module apps/worker/src/sync/handlers/__tests__
 */
import { MarketplaceOffersSyncHandler } from '../marketplace-offers-sync.handler';
import type { ConnectionCursorRepositoryPort } from '@openlinker/core/sync';
import { ContendedWriteError, SyncJobExecutionError } from '@openlinker/core/sync';
import type { SyncJobEntity as SyncJob } from '@openlinker/core/sync';
import type { JobEnqueuePort } from '@openlinker/core/sync';

describe('MarketplaceOffersSyncHandler', () => {
  let handler: MarketplaceOffersSyncHandler;
  let syncLock: { acquire: jest.Mock; release: jest.Mock; extend: jest.Mock };
  type OfferMappingSyncServiceLike = { sync: jest.Mock; relink: jest.Mock };
  let offerMappingSync: OfferMappingSyncServiceLike;
  let jobEnqueue: jest.Mocked<JobEnqueuePort>;
  let cursorRepository: jest.Mocked<ConnectionCursorRepositoryPort>;

  beforeEach(() => {
    offerMappingSync = {
      sync: jest.fn(),
      relink: jest.fn(),
    };

    jobEnqueue = {
      enqueueJob: jest.fn(),
    } as unknown as jest.Mocked<JobEnqueuePort>;

    cursorRepository = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<ConnectionCursorRepositoryPort>;

    // Uncontended lock and default TTL (#2594 review).
    syncLock = {
      acquire: jest.fn().mockResolvedValue('lock-token'),
      release: jest.fn().mockResolvedValue(true),
      extend: jest.fn().mockResolvedValue(true),
    };

    handler = new MarketplaceOffersSyncHandler(
      offerMappingSync,
      jobEnqueue,
      cursorRepository,
      syncLock as never,
      { get: jest.fn().mockReturnValue(undefined) } as never
    );
  });

  const createJob = (payload: Record<string, unknown>): SyncJob => ({
    id: 'job-id',
    jobType: 'marketplace.offers.sync' as unknown as SyncJob['jobType'],
    connectionId: 'connection-1',
    payload,
    idempotencyKey: 'key',
    status: 'queued',
    attempts: 0,
    maxAttempts: 10,
    nextRunAt: new Date(),
    lockedAt: null,
    lockedBy: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  it('delegates to OfferMappingSyncService and enqueues follow-up job', async () => {
    const job = createJob({ schemaVersion: 1, limit: 50, cursor: null });

    offerMappingSync.sync.mockResolvedValue({
      scanned: 10,
      linked: 5,
      skipped: 5,
      nextCursor: '50',
    });

    await handler.execute(job);

    expect(offerMappingSync.sync).toHaveBeenCalledWith('connection-1', {
      limit: 50,
      cursor: null,
      feedType: 'offers',
      masterConnectionId: null,
      scanStartedAt: job.createdAt,
    });
    expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobType: 'marketplace.offers.sync',
        connectionId: 'connection-1',
        idempotencyKey: 'marketplace.offers.sync:offers:connection-1:job-id:50',
        payload: expect.objectContaining({
          schemaVersion: 1,
          runId: 'job-id',
          limit: 50,
          cursor: '50',
          feedType: 'offers',
          masterConnectionId: null,
        }),
      })
    );
  });

  describe('follow-up key of a full scan', () => {
    const followUpOf = async (
      job: SyncJob,
      nextCursor: string
    ): Promise<{ key: string; payload: Record<string, unknown> }> => {
      jobEnqueue.enqueueJob.mockClear();
      offerMappingSync.sync.mockResolvedValue({ scanned: 1, linked: 0, skipped: 1, nextCursor });
      await handler.execute(job);
      const [request] = jobEnqueue.enqueueJob.mock.calls[0];
      return { key: request.idempotencyKey, payload: request.payload };
    };
    const firstPage = { schemaVersion: 1, limit: 50, cursor: null, feedType: 'offers' };

    it('should differ between two scans that reach the same offset', async () => {
      const first = await followUpOf({ ...createJob(firstPage), id: 'scan-a' }, '50');
      const second = await followUpOf({ ...createJob(firstPage), id: 'scan-b' }, '50');

      expect(second.key).not.toBe(first.key);
    });

    it('should stay the same when a page is retried', async () => {
      const first = await followUpOf({ ...createJob(firstPage), id: 'scan-a' }, '50');
      const retried = await followUpOf({ ...createJob(firstPage), id: 'scan-a', attempts: 1 }, '50');

      expect(retried.key).toBe(first.key);
    });

    it('should keep the run of the first page through the whole scan', async () => {
      const second = await followUpOf({ ...createJob(firstPage), id: 'scan-a' }, '50');
      const third = await followUpOf({ ...createJob(second.payload), id: 'page-2' }, '100');

      expect(third.payload).toMatchObject({ runId: 'scan-a', cursor: '100' });
      expect(third.key).toBe('marketplace.offers.sync:offers:connection-1:scan-a:100');
    });

    it('should accept a cursor that already names its scan', async () => {
      const second = await followUpOf({ ...createJob(firstPage), id: 'scan-a' }, 'mfx1:50');

      expect(second.payload).toMatchObject({ cursor: 'mfx1:50' });
      expect(second.key).toBe('marketplace.offers.sync:offers:connection-1:scan-a:mfx1:50');
    });
  });

  describe('start of a full scan (#4749)', () => {
    const page = { scanned: 0, linked: 0, skipped: 0 };
    const startSeenBySync = (): Date | undefined => {
      const [, options] = offerMappingSync.sync.mock.calls[0] as [string, { scanStartedAt?: Date }];
      return options.scanStartedAt;
    };

    it('should carry the start of the first page to the last one', async () => {
      offerMappingSync.sync.mockResolvedValue({ ...page, nextCursor: '50' });
      const first = createJob({ schemaVersion: 1, limit: 50, cursor: null, feedType: 'offers' });
      await handler.execute(first);
      const [followUp] = jobEnqueue.enqueueJob.mock.calls[0];
      offerMappingSync.sync.mockClear();

      offerMappingSync.sync.mockResolvedValue({ ...page, nextCursor: null });
      await handler.execute({ ...createJob(followUp.payload), createdAt: new Date(0) });

      expect(startSeenBySync()).toEqual(first.createdAt);
    });

    it('should not know the start of a scan entered in the middle', async () => {
      offerMappingSync.sync.mockResolvedValue({ ...page, nextCursor: null });

      await handler.execute(
        createJob({ schemaVersion: 1, limit: 50, cursor: '50', feedType: 'offers' })
      );

      expect(startSeenBySync()).toBeUndefined();
    });

    it('should have no start for the event feed', async () => {
      offerMappingSync.sync.mockResolvedValue({ ...page, nextCursor: null });

      await handler.execute(
        createJob({ schemaVersion: 1, limit: 25, cursorKey: 'k', feedType: 'events' })
      );

      expect(startSeenBySync()).toBeUndefined();
    });
  });

  describe('when another run holds the connection', () => {
    beforeEach(() => syncLock.acquire.mockResolvedValue(null));

    it('should defer a page of a full scan, because its position is only in the job', async () => {
      const job = createJob({ schemaVersion: 1, limit: 50, cursor: '50', feedType: 'offers' });

      await expect(handler.execute(job)).rejects.toBeInstanceOf(ContendedWriteError);
      expect(offerMappingSync.sync).not.toHaveBeenCalled();
    });

    it('should skip an events run, because the next tick reads the stored cursor', async () => {
      const job = createJob({
        schemaVersion: 1,
        limit: 25,
        cursorKey: 'allegro.offers.lastEventId',
        feedType: 'events',
      });

      await expect(handler.execute(job)).resolves.toEqual({ outcome: 'ok' });
      expect(offerMappingSync.sync).not.toHaveBeenCalled();
    });
  });

  it('does not enqueue follow-up job when nextCursor is null', async () => {
    const job = createJob({ schemaVersion: 1, limit: 50 });

    offerMappingSync.sync.mockResolvedValue({
      scanned: 10,
      linked: 5,
      skipped: 5,
      nextCursor: null,
    });

    await handler.execute(job);

    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('uses cursor repository for events feed', async () => {
    const job = createJob({
      schemaVersion: 1,
      limit: 25,
      cursorKey: 'allegro.offers.lastEventId',
      feedType: 'events',
    });

    cursorRepository.get.mockResolvedValue('event-10');
    offerMappingSync.sync.mockResolvedValue({
      scanned: 1,
      linked: 0,
      skipped: 1,
      nextCursor: 'event-11',
    });

    await handler.execute(job);

    expect(offerMappingSync.sync).toHaveBeenCalledWith('connection-1', {
      limit: 25,
      cursor: 'event-10',
      feedType: 'events',
      masterConnectionId: null,
    });
    expect(cursorRepository.set).toHaveBeenCalledWith(
      'connection-1',
      'allegro.offers.lastEventId',
      'event-11'
    );
    expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'marketplace.offers.sync:events:connection-1:event-11',
      })
    );
  });

  it('does not enqueue follow-up when cursor does not advance', async () => {
    const job = createJob({
      schemaVersion: 1,
      limit: 25,
      cursorKey: 'allegro.offers.lastEventId',
      feedType: 'events',
    });

    cursorRepository.get.mockResolvedValue('event-10');
    offerMappingSync.sync.mockResolvedValue({
      scanned: 0,
      linked: 0,
      skipped: 0,
      nextCursor: 'event-10',
    });

    await handler.execute(job);

    expect(cursorRepository.set).not.toHaveBeenCalled();
    expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
  });

  it('throws SyncJobExecutionError on invalid payload', async () => {
    const job = createJob({ schemaVersion: 1 });

    await expect(handler.execute(job)).rejects.toBeInstanceOf(SyncJobExecutionError);
  });

  it('throws SyncJobExecutionError when events feed has no cursorKey', async () => {
    const job = createJob({ schemaVersion: 1, limit: 10, feedType: 'events' });

    await expect(handler.execute(job)).rejects.toBeInstanceOf(SyncJobExecutionError);
  });
});
