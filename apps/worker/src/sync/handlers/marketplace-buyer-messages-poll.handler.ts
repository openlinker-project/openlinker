/**
 * Marketplace Buyer Messages Poll Handler (#3608)
 *
 * One bounded slice of a connection's sweep of recently changed buyer threads;
 * a sweep longer than one poll resumes from its saved cursor next time. A
 * connection whose channel reads no threads, or has no permission to, is a
 * normal `ok`: the service records the missing permission so the UI can say so.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import { BUYER_MESSAGES_SERVICE_TOKEN, type IBuyerMessagesService } from '@openlinker/core/buyer-messages';
import {
  SyncJobExecutionError,
  type SyncJob,
  type SyncJobHandler,
  type SyncJobHandlerResult,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class MarketplaceBuyerMessagesPollHandler implements SyncJobHandler {
  private readonly logger = new Logger(MarketplaceBuyerMessagesPollHandler.name);

  constructor(
    @Inject(BUYER_MESSAGES_SERVICE_TOKEN)
    private readonly buyerMessages: IBuyerMessagesService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    try {
      const result = await this.buyerMessages.pollConnection(job.connectionId);
      this.logger.log(
        `Buyer messages poll for ${job.connectionId}: skipped=${result.skipped ?? 'no'}, threads=${result.threadsSeen}, ` +
          `orders=${result.ordersTouched}, linked=${result.threadsLinked ?? 0}, sweepCompleted=${result.sweepCompleted ?? false}`
      );
      return { outcome: 'ok' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `Buyer messages poll failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }
}
