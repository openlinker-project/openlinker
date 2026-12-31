/**
 * InPost Von Halsky Return Scheduler Tasks
 *
 * Three tasks that only read. InPost has no webhook. A return shows up only as
 * the `RETURN_CREATED` order event, and a refund has no event.
 *
 *   - returns poll: the returns of the `RETURN_CREATED` events since the last
 *     read, every 2 minutes, and every 15 minutes also the whole list of
 *     returns that wait for a decision;
 *   - returns status sync: the returns that OpenLinker still holds open, every hour;
 *   - refunds poll: refunds that the seller made in the Merchant Portal, every 15
 *     minutes. It does nothing while refund observation is off.
 *
 * All three require `OrderSource`. The parts that read returns and refunds are
 * found on that adapter with a type guard, so core cannot dispatch their names.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler
 */
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

import { VONHALSKY_PLATFORM_TYPE } from '../../vonhalsky.constants';

export const VONHALSKY_RETURN_CURSOR_KEY = 'inpost.returns.cursor';
export const VONHALSKY_RETURN_SCAN_CURSOR_KEY = 'inpost.returns.scanOffset';
export const VONHALSKY_REFUND_CURSOR_KEY = 'inpost.refunds.updatedAtCursor';

export function buildVonHalskyReturnSchedulerTasks(): SchedulerTaskConfig[] {
  return [
    {
      taskId: 'inpost-vonhalsky-returns-poll',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.returns.poll',
      cronExpression: '1-59/2 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_RETURNS_POLL_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        cursorKey: VONHALSKY_RETURN_CURSOR_KEY,
        // Orders whose returns one read takes.
        limit: 30,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:returns:poll:${timestamp}`,
    },
    {
      taskId: 'inpost-vonhalsky-returns-status-sync',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.returns.statusSync',
      cronExpression: '41 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: 50,
        cursorKey: VONHALSKY_RETURN_SCAN_CURSOR_KEY,
        lookbackDays: 90,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:returns:status:sync:${timestamp}`,
    },
    {
      taskId: 'inpost-vonhalsky-refunds-poll',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.refunds.poll',
      cronExpression: '11,26,41,56 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_REFUNDS_POLL_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        cursorKey: VONHALSKY_REFUND_CURSOR_KEY,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:refunds:poll:${timestamp}`,
    },
  ];
}
