/**
 * Orders Awaiting Shop Resume Handler (#4671, ADR-093)
 *
 * Handles `orders.awaitingShop.resume`: drives again the orders that waited
 * because their account's shop was switched off, or because nobody had said
 * whose the account is. A sweep, not a hook on every change, because a shop
 * comes back in several ways: an operator, a new login, a health check.
 *
 * One quiet tick is one indexed read that returns nothing.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  IOrderProvisioningResumeService,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import type { SyncJob, SyncJobHandler, SyncJobHandlerResult } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';

@Injectable()
export class OrdersAwaitingShopResumeHandler implements SyncJobHandler {
  constructor(
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly resume: IOrderProvisioningResumeService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    try {
      await this.resume.resumeOrdersAwaitingShop();
      return { outcome: 'ok' };
    } catch (error) {
      throw new SyncJobExecutionError(
        `orders.awaitingShop.resume failed: ${error instanceof Error ? error.message : String(error)}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }
}
