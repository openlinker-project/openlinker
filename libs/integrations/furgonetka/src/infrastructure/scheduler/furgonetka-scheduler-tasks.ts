/**
 * Furgonetka Scheduler Tasks
 *
 * One task: `furgonetka-shipment-status-sync` drives the carrier-generic
 * `marketplace.shipment.statusSync` job (#838) for Furgonetka connections, so
 * each non-terminal shipment is re-read through `getTracking`. The webhook is
 * the fast path, but this poll is the backstop that cannot be skipped: a
 * connection in `needs_reauth` refuses webhooks, and Furgonetka sends only the
 * latest state, about 80 s late. Same shape as the DPD and InPost tasks,
 * including reading `process.env` at registration (see the InPost file for why).
 *
 * Gated on `ShippingProviderManager` so a connection with the capability
 * switched off is not polled.
 *
 * @module libs/integrations/furgonetka/src/infrastructure/scheduler
 */
import type { MarketplaceShipmentStatusSyncPayloadV1, SchedulerTaskConfig } from '@openlinker/core/sync';

import { FURGONETKA_PLATFORM_TYPE } from '../../furgonetka.constants';

const SCHEDULER_ENABLED_ENV = 'OL_FURGONETKA_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED';
const INTERVAL_CRON_ENV = 'OL_FURGONETKA_SHIPMENT_STATUS_SYNC_INTERVAL_CRON';
const PAGE_LIMIT_ENV = 'OL_FURGONETKA_SHIPMENT_STATUS_SYNC_PAGE_LIMIT';

const DEFAULT_INTERVAL_CRON = '0 */30 * * * *';
const DEFAULT_PAGE_LIMIT = 50;
const CURSOR_KEY = 'furgonetka.shipmentStatus.scanOffset';

const isEnabled = (key: string): boolean => (process.env[key] ?? 'true') !== 'false';

function resolvePageLimit(): number {
  const raw = process.env[PAGE_LIMIT_ENV];
  const parsed = raw !== undefined && raw !== '' ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : DEFAULT_PAGE_LIMIT;
}

export function buildFurgonetkaSchedulerTasks(): SchedulerTaskConfig[] {
  if (!isEnabled(SCHEDULER_ENABLED_ENV)) {
    return [];
  }
  const pageLimit = resolvePageLimit();
  return [
    {
      taskId: 'furgonetka-shipment-status-sync',
      platformType: FURGONETKA_PLATFORM_TYPE,
      requiredCapability: 'ShippingProviderManager',
      jobType: 'marketplace.shipment.statusSync',
      cronExpression: process.env[INTERVAL_CRON_ENV] || DEFAULT_INTERVAL_CRON,
      enabledEnvVar: SCHEDULER_ENABLED_ENV,
      generatePayload: () =>
        ({
          schemaVersion: 1,
          limit: pageLimit,
          cursorKey: CURSOR_KEY,
        }) satisfies MarketplaceShipmentStatusSyncPayloadV1,
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:shipment:status:sync:${timestamp}`,
    },
  ];
}
