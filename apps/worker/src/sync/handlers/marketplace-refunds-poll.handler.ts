/**
 * Marketplace Refunds Poll Handler (#4695)
 *
 * One poll of the refunds that a source paid out since the last poll. Every
 * decision lives in core `OrderRefundFeedService`. While the refund observation
 * is off, or for a source without such a feed, the job ends as `ok` without a
 * call to the source.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  ORDER_REFUND_FEED_SERVICE_TOKEN,
  type IOrderRefundFeedService,
} from '@openlinker/core/orders';
import {
  SyncJobExecutionError,
  type MarketplaceRefundsPollPayloadV1,
  type SyncJob,
  type SyncJobHandler,
  type SyncJobHandlerResult,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class MarketplaceRefundsPollHandler implements SyncJobHandler {
  private readonly logger = new Logger(MarketplaceRefundsPollHandler.name);

  constructor(
    @Inject(ORDER_REFUND_FEED_SERVICE_TOKEN)
    private readonly refundFeed: IOrderRefundFeedService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const { cursorKey } = job.payload as unknown as Partial<MarketplaceRefundsPollPayloadV1>;
    if (typeof cursorKey !== 'string' || cursorKey === '') {
      throw this.failure(job, new Error('the payload has no cursorKey'));
    }
    try {
      const result = await this.refundFeed.pollSourceRefunds(job.connectionId, cursorKey);
      this.logger.log(
        `Refunds poll for ${job.connectionId}: skipped=${result.skipped ?? 'no'}, ` +
          `reported=${result.reported}, enqueued=${result.enqueued}, unknownOrders=${result.unknownOrders}`
      );
      return { outcome: 'ok' };
    } catch (error) {
      throw this.failure(job, error);
    }
  }

  private failure(job: SyncJob, error: unknown): SyncJobExecutionError {
    return new SyncJobExecutionError(
      `Marketplace refunds poll failed: ${error instanceof Error ? error.message : String(error)}`,
      job.id,
      job.jobType,
      job.connectionId,
      error instanceof Error ? error : undefined
    );
  }
}
