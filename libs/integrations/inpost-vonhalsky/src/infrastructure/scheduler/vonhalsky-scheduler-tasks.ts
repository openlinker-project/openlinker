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
 * `inpost-vonhalsky-stock-readback` reads offers back after a batch stock write.
 * Default ON, every 2 minutes. Without a pending write it makes no call.
 *
 * `inpost-vonhalsky-offer-status-sync` refreshes the status, price and quantity
 * that InPost shows. Default ON, every hour.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler
 */
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

import { VONHALSKY_PLATFORM_TYPE } from '../../vonhalsky.constants';
import { VONHALSKY_MAX_OFFER_PAGE } from '../adapters/vonhalsky-offer-reader';

const STOCK_READBACK_LIMIT = 200;
const OFFER_STATUS_LIMIT = 100;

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
    {
      taskId: 'inpost-vonhalsky-stock-readback',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offerQuantity.reconcile',
      cronExpression: '*/2 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_STOCK_READBACK_SCHEDULER_ENABLED',
      generatePayload: () => ({ schemaVersion: 1, limit: STOCK_READBACK_LIMIT }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offerQuantity:reconcile:${timestamp}`,
    },
    {
      taskId: 'inpost-vonhalsky-offer-status-sync',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offer.statusSync',
      cronExpression: '45 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_OFFER_STATUS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: OFFER_STATUS_LIMIT,
        cursorKey: 'inpost-vonhalsky.offerStatus.scanOffset',
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offer:status:sync:${timestamp}`,
    },
  ];
}
