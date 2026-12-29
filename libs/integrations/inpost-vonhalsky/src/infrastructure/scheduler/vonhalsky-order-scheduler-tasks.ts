/**
 * InPost Von Halsky Order Scheduler Tasks
 *
 * `inpost-vonhalsky-orders-poll` reads new and changed orders. Default ON, every
 * 5 minutes. InPost has no webhooks, so this task is the only way in.
 *
 * The cursor key starts with `inpost`, the first part of the platform type. The
 * sync progress page compares the two, and its key pattern allows no hyphen.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/scheduler
 */
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

import { VONHALSKY_PLATFORM_TYPE } from '../../vonhalsky.constants';
import { VONHALSKY_MAX_ORDER_PAGE } from '../adapters/vonhalsky-order-source.adapter';

export const VONHALSKY_ORDER_CURSOR_KEY = 'inpost.orders.updatedAtCursor';

const PAGES_PER_POLL = 3;

export function buildVonHalskyOrderSchedulerTasks(): SchedulerTaskConfig[] {
  return [
    {
      taskId: 'inpost-vonhalsky-orders-poll',
      platformType: VONHALSKY_PLATFORM_TYPE,
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.orders.poll',
      cronExpression: '*/5 * * * *',
      enabledEnvVar: 'OL_INPOST_VONHALSKY_ORDERS_POLL_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: PAGES_PER_POLL * VONHALSKY_MAX_ORDER_PAGE,
        cursorKey: VONHALSKY_ORDER_CURSOR_KEY,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:orders:poll:${timestamp}`,
    },
  ];
}
