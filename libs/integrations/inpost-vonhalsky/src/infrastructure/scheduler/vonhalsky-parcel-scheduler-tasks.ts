/**
 * InPost Von Halsky Parcel Scheduler Tasks
 *
 * `inpost-vonhalsky-parcel-check` reads orders back to see which parcels InPost
 * shows. Default ON, every 15 minutes. It tells the operator when a label did
 * not link to its order, and finds parcels that were made outside OpenLinker.
 *
 * Core stops reading an order after a limited number of tries.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler
 */
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

import { VONHALSKY_PLATFORM_TYPE } from '../../vonhalsky.constants';

const ORDERS_PER_RUN = 100;

export function buildVonHalskyParcelSchedulerTasks(): SchedulerTaskConfig[] {
  return [
    {
      taskId: 'inpost-vonhalsky-parcel-check',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.sourceFulfillment.statusSync',
      cronExpression: '*/15 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_PARCEL_CHECK_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: ORDERS_PER_RUN,
        // The neutral key of the job, which the sync progress page knows.
        cursorKey: 'sourceFulfillmentStatus.scanOffset',
        updatedSinceDays: 30,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:source:fulfillment:status:sync:${timestamp}`,
    },
  ];
}
