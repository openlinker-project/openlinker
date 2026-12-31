/**
 * Shop Catalogue Stream Handler (#4710)
 *
 * Jobs of type `shop.catalogue.stream`: one bounded pass of `ICatalogueStreamService`
 * for one shop connection. The handler owns the lock, the budget and the cursor; the
 * rule of what to send is core's.
 *
 * Not `runBoundedSweep`: that helper walks a list by offset, and a variant added or
 * removed during a pass would move every offset behind it, so a pass could step over a
 * variant. The position here is the last variant handled (a keyset), the shape
 * `fulfillment.work.rerouteSweep` uses. The budget and lock helpers are shared.
 *
 * A pass that throws keeps the old cursor. The variants it already sent are skipped on
 * the next run, because each has a row that says so.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CATALOGUE_STREAM_SERVICE_TOKEN,
  type CatalogueStreamCursor,
  type ICatalogueStreamService,
} from '@openlinker/core/listings';
import type {
  ShopCatalogueStreamPayloadV1,
  SyncJob,
  SyncJobHandler,
  SyncJobHandlerResult,
} from '@openlinker/core/sync';
import {
  SYNC_CURSORS_SERVICE_TOKEN,
  SYNC_LOCK_TOKEN,
  SyncJobExecutionError,
  type ISyncCursorsService,
  type SyncLockPort,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

import { resolveSweepBudget } from '../bounded-sweep';
import { resolveScanSweepLockTtlMs, runExclusiveScanSweep } from '../scan-sweep-lock';

/**
 * Publishes one run may start. A publish takes a few seconds and several requests to the
 * shop, so 100 per 10 minutes is what a shop limited to 60 requests a minute can take.
 * The service lowers it further while earlier publishes wait for an answer.
 */
export const CATALOGUE_STREAM_BUDGET_DEFAULT = 100;

/** Variants one run may read. Reading is local, so this only bounds the run time. */
export const CATALOGUE_STREAM_SCAN_LIMIT = 5000;

export const CATALOGUE_STREAM_CURSOR_KEY = 'shop.catalogueStream.after';

@Injectable()
export class ShopCatalogueStreamHandler implements SyncJobHandler {
  private readonly logger = new Logger(ShopCatalogueStreamHandler.name);

  constructor(
    @Inject(CATALOGUE_STREAM_SERVICE_TOKEN)
    private readonly stream: ICatalogueStreamService,
    @Inject(SYNC_CURSORS_SERVICE_TOKEN)
    private readonly cursors: ISyncCursorsService,
    @Inject(SYNC_LOCK_TOKEN)
    private readonly syncLock: SyncLockPort,
    private readonly configService: ConfigService
  ) {}

  execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    return runExclusiveScanSweep({
      syncLock: this.syncLock,
      kind: 'catalogue-stream',
      connectionId: job.connectionId,
      lockTtlMs: resolveScanSweepLockTtlMs(
        this.configService.get<string>('OL_SCAN_SWEEP_LOCK_TTL_MS')
      ),
      jobType: 'shop.catalogue.stream',
      logger: this.logger,
      run: () => this.runPass(job),
    });
  }

  private async runPass(job: SyncJob): Promise<SyncJobHandlerResult> {
    const { limit } = job.payload as Partial<ShopCatalogueStreamPayloadV1>;
    try {
      const result = await this.stream.run(job.connectionId, {
        cursor: parseCatalogueStreamCursor(
          await this.cursors.getCursor(job.connectionId, CATALOGUE_STREAM_CURSOR_KEY)
        ),
        budget: resolveSweepBudget(limit, { default: CATALOGUE_STREAM_BUDGET_DEFAULT, max: 500 }),
        scanLimit: CATALOGUE_STREAM_SCAN_LIMIT,
      });
      if (result.outcome === 'off') {
        return { outcome: 'ok' };
      }
      await this.cursors.advanceCursor(
        job.connectionId,
        CATALOGUE_STREAM_CURSOR_KEY,
        formatCatalogueStreamCursor(result.nextCursor)
      );
      this.logger.log(
        `shop.catalogue.stream ${result.outcome} (connection=${job.connectionId}): ` +
          `read=${result.scanned}, sent=${result.published}, adopted=${result.adopted}, ` +
          `passDone=${result.nextCursor === null}`
      );
      return { outcome: 'ok' };
    } catch (error) {
      throw new SyncJobExecutionError(
        `Catalogue stream failed: ${error instanceof Error ? error.message : String(error)}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }
}

const SEPARATOR = '|';

/** An empty or unreadable value starts the catalogue from the beginning. */
export function parseCatalogueStreamCursor(stored: string | null): CatalogueStreamCursor | null {
  const [productId, variantId, ...rest] = (stored ?? '').split(SEPARATOR);
  return productId && variantId && rest.length === 0 ? { productId, variantId } : null;
}

export function formatCatalogueStreamCursor(cursor: CatalogueStreamCursor | null): string {
  return cursor === null ? '' : `${cursor.productId}${SEPARATOR}${cursor.variantId}`;
}
