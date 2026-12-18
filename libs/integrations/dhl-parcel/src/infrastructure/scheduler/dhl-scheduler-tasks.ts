/**
 * DHL Parcel Polska Scheduler Tasks
 *
 * One task, `dhl-shipment-status-sync`: drives the carrier-generic
 * `marketplace.shipment.statusSync` job (#838) for DHL connections, which
 * re-reads each non-terminal DHL shipment through `getTracking`. DHL has no
 * tracking webhook, so this poll is the only tracking path. Gated on the
 * `ShippingProviderManager` capability so a DHL connection with shipping
 * switched off is never polled.
 *
 * `process.env` rather than `ConfigService` for the same reason as the DPD and
 * InPost tasks: the builder runs from `register(host)` after the host has
 * loaded the environment, and the scheduler re-reads `enabledEnvVar` each tick.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/scheduler
 */
import type {
  MarketplaceShipmentStatusSyncPayloadV1,
  SchedulerTaskConfig,
} from '@openlinker/core/sync';

const SCHEDULER_ENABLED_ENV = 'OL_DHL_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED';
const INTERVAL_CRON_ENV = 'OL_DHL_SHIPMENT_STATUS_SYNC_INTERVAL_CRON';
const PAGE_LIMIT_ENV = 'OL_DHL_SHIPMENT_STATUS_SYNC_PAGE_LIMIT';

/** Every 30 min (6-field, seconds-leading - parity with the DPD/InPost tasks). */
const DEFAULT_INTERVAL_CRON = '0 */30 * * * *';
const DEFAULT_PAGE_LIMIT = 50;

/** Disjoint from every other carrier's shipment-status cursor. */
const CURSOR_KEY = 'dhl.shipmentStatus.scanOffset';

function resolvePageLimit(): number {
  const raw = process.env[PAGE_LIMIT_ENV];
  const parsed = raw !== undefined && raw !== '' ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : DEFAULT_PAGE_LIMIT;
}

export function buildDhlSchedulerTasks(): SchedulerTaskConfig[] {
  if ((process.env[SCHEDULER_ENABLED_ENV] ?? 'true') === 'false') {
    return [];
  }
  const pageLimit = resolvePageLimit();
  return [
    {
      taskId: 'dhl-shipment-status-sync',
      platformType: 'dhl',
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
