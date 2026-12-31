/**
 * Marketplace Offers Relink Handler (#4749)
 *
 * Tries the stored offers without a product again, against the catalogue as it
 * is now, and starts the orders that waited for an offer it linked. The two meet
 * here because `listings` must not depend on the order services.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import type { SyncJob, SyncJobHandler, SyncJobHandlerResult } from '@openlinker/core/sync';
import { SyncJobExecutionError } from '@openlinker/core/sync';
import {
  IOfferMappingSyncService,
  OFFER_MAPPING_SYNC_SERVICE_TOKEN,
} from '@openlinker/core/listings';
import {
  IOrderProvisioningResumeService,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

@Injectable()
export class MarketplaceOffersRelinkHandler implements SyncJobHandler {
  private readonly logger = new Logger(MarketplaceOffersRelinkHandler.name);

  constructor(
    @Inject(OFFER_MAPPING_SYNC_SERVICE_TOKEN)
    private readonly offerMappingSync: IOfferMappingSyncService,
    @Inject(ORDER_PROVISIONING_RESUME_SERVICE_TOKEN)
    private readonly orderResume: IOrderProvisioningResumeService
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    try {
      const { checked, linkedOfferIds } = await this.offerMappingSync.relink(job.connectionId);
      for (const externalOfferId of linkedOfferIds) {
        await this.orderResume.resumeOrdersAwaitingOffer({
          connectionId: job.connectionId,
          externalOfferId,
        });
      }
      if (checked > 0) {
        this.logger.log(
          `marketplace.offers.relink completed (connection=${job.connectionId}): checked=${checked}, linked=${linkedOfferIds.length}`
        );
      }
      return { outcome: 'ok' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SyncJobExecutionError(
        `Marketplace offers relink failed: ${message}`,
        job.id,
        job.jobType,
        job.connectionId,
        error instanceof Error ? error : undefined
      );
    }
  }
}
