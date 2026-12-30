/**
 * Marketplace Offers Sync Handler (Generic)
 *
 * Thin delegate for jobs of type 'marketplace.offers.sync'. Delegates
 * offer mapping population to core OfferMappingSyncService.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Injectable, Inject } from '@nestjs/common';
import type {
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob as SyncJobEntity,
  MarketplaceOffersSyncPayloadV1,
  SyncJobRequest,
} from '@openlinker/core/sync';
import {
  SyncJobExecutionError,
  JobEnqueuePort,
  JOB_ENQUEUE_TOKEN,
  ConnectionCursorRepositoryPort,
  CONNECTION_CURSOR_REPOSITORY_TOKEN,
} from '@openlinker/core/sync';
import {
  IOfferMappingSyncService,
  OFFER_MAPPING_SYNC_SERVICE_TOKEN,
} from '@openlinker/core/listings';
import { ConfigService } from '@nestjs/config';
import { SYNC_LOCK_TOKEN, type SyncLockPort } from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import { resolveScanSweepLockTtlMs, runExclusiveScanSweep } from '../scan-sweep-lock';

type SyncJob = SyncJobEntity;

@Injectable()
export class MarketplaceOffersSyncHandler implements SyncJobHandler {
  private readonly logger = new Logger(MarketplaceOffersSyncHandler.name);

  constructor(
    @Inject(OFFER_MAPPING_SYNC_SERVICE_TOKEN)
    private readonly offerMappingSync: IOfferMappingSyncService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
    @Inject(CONNECTION_CURSOR_REPOSITORY_TOKEN)
    private readonly cursorRepository: ConnectionCursorRepositoryPort,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    private readonly configService: ConfigService
  ) {}

  /**
   * One page per run, and at most one run per connection (#2594 review).
   *
   * The page below reads the scan cursor and writes it back, so two runs for
   * one connection would race it and skip a whole cycle of rows. The `bulk`
   * lane used to serialise them at `perScope: 1`; it no longer does.
   *
   * Without a `cursorKey` the position lives only in this job, so a busy
   * connection defers the page instead of dropping the rest of the scan.
   */
  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const payload = this.getPayload(job);
    return runExclusiveScanSweep({
      syncLock: this.syncLock,
      kind: 'offer-mapping',
      connectionId: job.connectionId,
      lockTtlMs: resolveScanSweepLockTtlMs(
        this.configService.get<string>('OL_SCAN_SWEEP_LOCK_TTL_MS')
      ),
      jobType: 'marketplace.offers.sync',
      logger: this.logger,
      onContention: payload.cursorKey ? 'skip' : 'defer',
      run: () => this.syncPage(job, payload),
    });
  }

  private async syncPage(
    job: SyncJob,
    payload: MarketplaceOffersSyncPayloadV1
  ): Promise<SyncJobHandlerResult> {
    const feedType = payload.feedType ?? (payload.cursorKey ? 'events' : 'offers');
    if (feedType === 'events' && (!payload.cursorKey || typeof payload.cursorKey !== 'string')) {
      throw new SyncJobExecutionError(
        `Missing or invalid cursorKey for events feed: ${JSON.stringify(job.payload)}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    const storedCursor = payload.cursorKey
      ? await this.cursorRepository.get(job.connectionId, payload.cursorKey)
      : null;
    const effectiveCursor = payload.cursor ?? storedCursor ?? null;

    this.logger.log(
      `Executing marketplace.offers.sync job ${job.id} for connection ${job.connectionId} (limit=${payload.limit}, feedType=${feedType}, cursor=${effectiveCursor ?? 'none'})`
    );

    // Known only for a scan that began at the first offer: a scan entered in the
    // middle has not seen the offers before it and must not call them gone.
    const scanStartedAt =
      payload.scanStartedAt ??
      (feedType === 'offers' && effectiveCursor === null
        ? new Date(job.createdAt).toISOString()
        : undefined);

    try {
      const result = await this.offerMappingSync.sync(job.connectionId, {
        limit: payload.limit,
        cursor: effectiveCursor,
        feedType,
        masterConnectionId: payload.masterConnectionId ?? null,
        ...(scanStartedAt === undefined ? {} : { scanStartedAt: new Date(scanStartedAt) }),
      });

      this.logger.log(
        `marketplace.offers.sync completed (connection=${job.connectionId}): scanned=${result.scanned}, linked=${result.linked}, skipped=${result.skipped}`
      );

      const nextCursor = result.nextCursor;
      const cursorAdvanced = typeof nextCursor === 'string' && nextCursor !== effectiveCursor;

      if (payload.cursorKey && cursorAdvanced) {
        await this.cursorRepository.set(job.connectionId, payload.cursorKey, nextCursor);
      }

      if (cursorAdvanced) {
        // An event id never repeats, an offset repeats in every scan. The first
        // page's job id is the same on a retry and new for each scan.
        const runId = feedType === 'offers' ? (payload.runId ?? job.id) : undefined;
        const followUpPayload: MarketplaceOffersSyncPayloadV1 = {
          schemaVersion: 1,
          limit: payload.limit,
          cursor: nextCursor,
          cursorKey: payload.cursorKey,
          feedType,
          masterConnectionId: payload.masterConnectionId ?? null,
          ...(runId === undefined ? {} : { runId }),
          ...(scanStartedAt === undefined ? {} : { scanStartedAt }),
        };

        const idempotencyKey = ['marketplace.offers.sync', feedType, job.connectionId, runId, nextCursor]
          .filter((part) => part !== undefined)
          .join(':');

        const followUpRequest: SyncJobRequest = {
          jobType: 'marketplace.offers.sync',
          connectionId: job.connectionId,
          payload: followUpPayload as unknown as Record<string, unknown>,
          idempotencyKey,
        };

        await this.jobEnqueue.enqueueJob(followUpRequest);

        this.logger.debug(
          `Enqueued follow-up marketplace.offers.sync job (connection=${job.connectionId}, cursor=${nextCursor})`
        );
      }

      return { outcome: 'ok' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `Marketplace offers sync failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }

  private getPayload(job: SyncJob): MarketplaceOffersSyncPayloadV1 {
    const payload = job.payload as unknown as Partial<MarketplaceOffersSyncPayloadV1>;
    if (!payload || typeof payload !== 'object') {
      throw new SyncJobExecutionError(
        `Missing payload for job: ${job.id}`,
        job.id,
        job.jobType,
        job.connectionId
      );
    }
    const limit = typeof payload.limit === 'number' ? payload.limit : 100;
    return {
      schemaVersion: 1,
      limit,
      cursor: payload.cursor ?? null,
      cursorKey: payload.cursorKey,
      feedType: payload.feedType,
      masterConnectionId: payload.masterConnectionId ?? null,
      ...(typeof payload.runId === 'string' ? { runId: payload.runId } : {}),
      ...(typeof payload.scanStartedAt === 'string'
        ? { scanStartedAt: payload.scanStartedAt }
        : {}),
    };
  }
}
