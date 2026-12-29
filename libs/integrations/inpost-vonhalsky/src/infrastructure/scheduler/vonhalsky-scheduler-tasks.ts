/**
 * InPost Von Halsky Scheduler Tasks
 *
 * `inpost-vonhalsky-offers-sync` walks the offer list and links offers to
 * variants. Default ON, every 30 minutes. An order line resolves only through a
 * linked offer, so an offer must be linked before its first order.
 *
 * The payload has no `cursorKey`, so every tick starts a new scan. The job
 * enqueues its own further pages.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler
 */
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

import { VONHALSKY_PLATFORM_TYPE } from '../../vonhalsky.constants';
import { VONHALSKY_MAX_OFFER_PAGE } from '../adapters/vonhalsky-offer-manager.adapter';

export function buildVonHalskySchedulerTasks(): SchedulerTaskConfig[] {
  return [
    {
      taskId: 'inpost-vonhalsky-offers-sync',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offers.sync',
      cronExpression: '*/30 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_OFFERS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: VONHALSKY_MAX_OFFER_PAGE,
        cursor: null,
        feedType: 'offers',
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offers:sync:${timestamp}`,
    },
  ];
}
