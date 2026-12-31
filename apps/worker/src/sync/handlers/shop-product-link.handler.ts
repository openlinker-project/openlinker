/**
 * Shop Product Link Handler (#4729)
 *
 * Jobs of type `shop.product.link`: one piece of the check of one shop. Core owns the
 * work, the position and the next job; the handler gives it a time limit and makes sure
 * two pieces never run beside each other for one shop.
 *
 * A second job waits instead of ending as done, unlike the scan sweeps: it may belong to
 * a newer check, and no scheduler would start that one again.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN,
  ShopProductLinkBlockedException,
  type IShopProductLinkRunService,
} from '@openlinker/core/listings';
import type {
  ShopProductLinkPayloadV1,
  SyncJob,
  SyncJobHandler,
  SyncJobHandlerResult,
} from '@openlinker/core/sync';
import {
  ContendedWriteError,
  SYNC_LOCK_TOKEN,
  SyncJobExecutionError,
  type SyncLockPort,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import { resolveScanSweepLockTtlMs } from '../scan-sweep-lock';

/** Short beside the lock's TTL, so one slow page at the end still fits in it. */
export const SHOP_PRODUCT_LINK_MAX_DURATION_MS = 60_000;

@Injectable()
export class ShopProductLinkHandler implements SyncJobHandler {
  private readonly logger = new Logger(ShopProductLinkHandler.name);

  constructor(
    @Inject(SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN)
    private readonly links: IShopProductLinkRunService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    private readonly configService: ConfigService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const { checkId } = job.payload as Partial<ShopProductLinkPayloadV1>;
    const { connectionId } = job;
    if (typeof checkId !== 'string') {
      throw this.failure(job, 'the payload names no check');
    }

    const lockKey = `shop:product:link:${connectionId}`;
    const lockToken = await this.syncLock.acquire(
      lockKey,
      resolveScanSweepLockTtlMs(this.configService.get<string>('OL_SCAN_SWEEP_LOCK_TTL_MS'))
    );
    if (lockToken === null) {
      throw new ContendedWriteError(`Products of ${connectionId} are being checked`, lockKey);
    }
    try {
      const outcome = await this.links.run(
        { connectionId, checkId },
        { maxDurationMs: SHOP_PRODUCT_LINK_MAX_DURATION_MS }
      );
      this.logger.log(`shop.product.link ${outcome} (connection=${connectionId} check=${checkId})`);
      return { outcome: 'ok' };
    } catch (error) {
      if (error instanceof ShopProductLinkBlockedException) {
        this.logger.warn(error.message);
        return { outcome: 'business_failure' };
      }
      throw this.failure(job, error instanceof Error ? error.message : String(error), error);
    } finally {
      await this.syncLock.release(lockKey, lockToken);
    }
  }

  private failure(job: SyncJob, reason: string, cause?: unknown): SyncJobExecutionError {
    return new SyncJobExecutionError(
      `Shop product check failed: ${reason}`,
      job.id,
      job.jobType,
      job.connectionId,
      cause instanceof Error ? cause : undefined
    );
  }
}
