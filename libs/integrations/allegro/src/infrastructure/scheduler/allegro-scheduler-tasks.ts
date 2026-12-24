/**
 * Allegro Scheduler Tasks
 *
 * Builds the `SchedulerTaskConfig` instances Allegro contributes to the core
 * `SchedulerTaskRegistryService` (#584). Eight tasks today:
 *
 *   - `allegro-orders-poll` — incremental `/order/events` ingest, default
 *     every minute (#2620 — shortened from 5 minutes). A tick costs exactly
 *     one `GET /order/events` request per connection regardless of how many
 *     events it returns (hydration of each event happens later, in the
 *     per-item `marketplace.order.sync` job), so going from every 5 minutes
 *     to every minute costs at most 4 extra requests/minute/connection —
 *     negligible against Allegro's 9000 requests/minute-per-client-id budget
 *     (ADR-038). Allegro has no order webhook, so this cadence is the only
 *     lever on sale-to-ingested-order latency. Cursor key
 *     `allegro.orders.lastEventId`.
 *   - `allegro-offers-sync` — incremental offer-events ingest (or full
 *     listing, depending on `OL_ALLEGRO_OFFERS_SYNC_FEED_TYPE`), default
 *     every 30 minutes. Cursor key `allegro.offers.lastEventId`.
 *   - `allegro-quantity-ack-reconcile` (#2621) — reconciles outstanding
 *     asynchronously-acknowledged quantity commands (`updateOfferQuantity`
 *     returns once Allegro acknowledges SUBMISSION, not once the command
 *     reaches a terminal status). Default every 2 minutes, page limit 200.
 *   - `allegro-offer-status-sync` (#816) — steady-state refresh of mapped
 *     offers' publication status into `offer_status_snapshots`, default
 *     hourly. Rolling scan-offset cursor key `allegro.offerStatus.scanOffset`.
 *   - `allegro-shipment-status-sync` (#838) — steady-state refresh of
 *     non-terminal `shipments` for Allegro Delivery shipments: re-reads each
 *     shipment's `/shipment-management/shipments/{id}`, advances OL's
 *     `Shipment` row toward carrier reality (terminal states + asynchronous
 *     carrier-waybill backfill), and projects the backfilled tracking number
 *     to the destination OMP (PrestaShop via capability B). Default every
 *     15 minutes. Rolling scan-offset cursor key
 *     `allegro.shipmentStatus.scanOffset`.
 *   - `allegro-returns-poll` (#2330) — cursor-paged discovery over the `[BETA]`
 *     customer-returns feed, fanning out one `marketplace.return.sync` child per
 *     item. Default every 15 minutes. Cursor key
 *     `allegro.customerReturns.lastReturnId`.
 *   - `allegro-returns-status-sync` (#2330) — the lifecycle counterpart:
 *     Allegro's `CustomerReturn` carries no `updatedAt` and its order-event
 *     journal has no return event type, so a bounded re-read of OL's own
 *     non-terminal returns is the ONLY way a transition is ever observed.
 *     Default hourly. Rolling scan-offset cursor key
 *     `allegro.customerReturns.scanOffset`.
 *   - `allegro-source-fulfillment-status-sync` (ADR-012 amendment) - asks
 *     Allegro, through `OrderFulfillmentReadback`, whether somebody other than
 *     OL marked an order sent and attached a waybill, records a waybill OL does
 *     not already know as a source-observed shipment, and relays it to the
 *     order's destinations. Default OFF, every 15 minutes, page limit 50.
 *     Rolling scan-offset cursor key `allegro.sourceFulfillmentStatus.scanOffset`.
 *
 * Env-var gating is preserved verbatim from the previous core implementation
 * for deployer back-compat: when `OL_ALLEGRO_POLL_SCHEDULER_ENABLED=false`
 * (or `OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED=false`,
 * `OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED=false`,
 * `OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED=false`) the helper
 * omits the corresponding task. The scheduler also re-checks the gate at each
 * cron tick, so toggling without restart works for tasks that *did*
 * register at boot.
 *
 * @module libs/integrations/allegro/src/infrastructure/scheduler
 * @see {@link SchedulerTaskConfig} in `@openlinker/core/sync`.
 */
import type { ConfigService } from '@nestjs/config';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { SchedulerTaskConfig } from '@openlinker/core/sync';

/**
 * Whether a task's `OL_ALLEGRO_*_SCHEDULER_ENABLED` gate lets it register.
 *
 * `defaultValue` exists for #2330's two returns tasks and defaults to `'true'`
 * so every pre-existing caller is byte-identical. Both returns tasks pass
 * `'false'`: they drive an endpoint Allegro marks `[BETA]` (whose media type may
 * change without the usual deprecation ladder), across a cursor whose
 * composition and ordering guarantees are documented nowhere, and which no one
 * has been able to exercise against real buyer-initiated returns — see
 * SPIKE-2289 risks 1, 3, 6 and 7. Shipping it ON would enable new recurring
 * marketplace load on every existing Allegro connection at deploy, on evidence
 * that is fixture-deep. Opt-in for one release, then flip.
 *
 * This is a per-ADAPTER helper deliberately: the shared core `SchedulerTaskConfig`
 * has its own `enabledDefault` serving the core-owned task path, and widening
 * that to carry a plugin's registration policy would put an Allegro decision in
 * a type every plugin shares.
 */
const isEnabled = (
  configService: ConfigService,
  key: string,
  defaultValue: 'true' | 'false' = 'true'
): boolean => configService.get<string>(key, defaultValue) !== 'false';

/**
 * Reads the `masterCatalogConnectionId` field off a connection's `config`
 * blob. Returns `null` if absent or non-string. Used by the offers-sync
 * task to scope offer→master-product linking on a per-connection basis.
 */
const getMasterCatalogConnectionId = (connection: Connection): string | null => {
  const config = connection.config as Record<string, unknown>;
  const masterConnectionId = config.masterCatalogConnectionId;
  return typeof masterConnectionId === 'string' ? masterConnectionId : null;
};

/**
 * Build the Allegro scheduler-task list. Returns 0–8 tasks depending on
 * the `OL_ALLEGRO_*_SCHEDULER_ENABLED` env-var gates. The two returns tasks
 * (#2330) and the source fulfilment read-back default OFF - see `isEnabled`.
 */
export function buildAllegroSchedulerTasks(configService: ConfigService): SchedulerTaskConfig[] {
  const tasks: SchedulerTaskConfig[] = [];

  if (isEnabled(configService, 'OL_ALLEGRO_POLL_SCHEDULER_ENABLED')) {
    // Default shortened from every 5 minutes to every minute (#2620) — see
    // the module doc-comment above for the request-budget justification.
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_POLL_INTERVAL_CRON',
      '*/1 * * * *'
    );

    tasks.push({
      taskId: 'allegro-orders-poll',
      platformType: 'allegro',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.orders.poll',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_POLL_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        cursorKey: 'allegro.orders.lastEventId',
        limit: 100,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:orders:poll:${timestamp}`,
    });
  }

  if (isEnabled(configService, 'OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_OFFERS_SYNC_INTERVAL_CRON',
      '*/30 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_OFFERS_SYNC_PAGE_LIMIT', '100')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 100;
    const offersFeedTypeRaw = configService
      .get<string>('OL_ALLEGRO_OFFERS_SYNC_FEED_TYPE', 'events')
      .toLowerCase();
    const offersFeedType = offersFeedTypeRaw === 'offers' ? 'offers' : 'events';

    tasks.push({
      taskId: 'allegro-offers-sync',
      platformType: 'allegro',
      // #4460: gate on the capability the job resolves, or a connection with it off gets a dead job per tick.
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offers.sync',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_OFFERS_SYNC_SCHEDULER_ENABLED',
      generatePayload: (connection) => {
        // Build only meaningful keys so the payload doesn't carry literal
        // `undefined` values (events-feed → cursorKey present; offers-feed
        // → cursorKey omitted entirely).
        const payload: Record<string, unknown> = {
          schemaVersion: 1,
          limit: pageLimit,
          cursor: null,
          feedType: offersFeedType,
          masterConnectionId: getMasterCatalogConnectionId(connection),
        };
        if (offersFeedType === 'events') {
          payload.cursorKey = 'allegro.offers.lastEventId';
        }
        return payload;
      },
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offers:sync:${timestamp}`,
    });
  }

  if (isEnabled(configService, 'OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_OFFER_STATUS_SYNC_INTERVAL_CRON',
      '0 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_OFFER_STATUS_SYNC_PAGE_LIMIT', '100')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 100;

    tasks.push({
      taskId: 'allegro-offer-status-sync',
      platformType: 'allegro',
      // #4460: gate on the capability the job resolves, or a connection with it off gets a dead job per tick.
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offer.statusSync',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_OFFER_STATUS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: pageLimit,
        cursorKey: 'allegro.offerStatus.scanOffset',
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offer:status:sync:${timestamp}`,
    });
  }

  if (isEnabled(configService, 'OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_QUANTITY_ACK_RECONCILE_INTERVAL_CRON',
      '*/2 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_QUANTITY_ACK_RECONCILE_PAGE_LIMIT', '200')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 200;

    tasks.push({
      taskId: 'allegro-quantity-ack-reconcile',
      platformType: 'allegro',
      // #4460: gate on the capability the job resolves, or a connection with it off gets a dead job per tick.
      requiredCapability: 'OfferManager',
      jobType: 'marketplace.offerQuantity.reconcile',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_QUANTITY_ACK_RECONCILE_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: pageLimit,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:offerQuantity:reconcile:${timestamp}`,
    });
  }

  if (isEnabled(configService, 'OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_SHIPMENT_STATUS_SYNC_INTERVAL_CRON',
      '0 */15 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_SHIPMENT_STATUS_SYNC_PAGE_LIMIT', '50')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 50;

    tasks.push({
      taskId: 'allegro-shipment-status-sync',
      platformType: 'allegro',
      // #4460: gate on the capability the job resolves, or a connection with it off gets a dead job per tick.
      requiredCapability: 'ShippingProviderManager',
      jobType: 'marketplace.shipment.statusSync',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_SHIPMENT_STATUS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: pageLimit,
        cursorKey: 'allegro.shipmentStatus.scanOffset',
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:shipment:status:sync:${timestamp}`,
    });
  }

  // #2330 pass 1 — discovery. `requiredCapability: 'OrderSource'` and NOT
  // `'ReturnSourceReader'`: the latter is advertised-without-dispatch, so naming
  // it here would pass the manifest gate and then throw inside
  // `dispatchCapability`. The service narrows with `isReturnSourceReader` and
  // no-ops on a connection whose adapter cannot read returns.
  // Default ON since #4624: the live run of 2026-12-21 ingested real buyer
  // returns end to end, which is the field evidence the opt-in waited for.
  if (isEnabled(configService, 'OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED', 'true')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_RETURNS_POLL_INTERVAL_CRON',
      '*/15 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_RETURNS_POLL_PAGE_LIMIT', '100')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 100;

    tasks.push({
      taskId: 'allegro-returns-poll',
      platformType: 'allegro',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.returns.poll',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_RETURNS_POLL_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        cursorKey: 'allegro.customerReturns.lastReturnId',
        limit: pageLimit,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:returns:poll:${timestamp}`,
    });
  }

  // #2330 pass 2 — lifecycle. Separate task, separate cadence and separate
  // cursor namespace from pass 1, because the two answer different questions and
  // sharing either would let discovery starve status (or the reverse).
  if (isEnabled(configService, 'OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED', 'true')) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_RETURNS_STATUS_SYNC_INTERVAL_CRON',
      '0 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_RETURNS_STATUS_SYNC_PAGE_LIMIT', '50')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 50;
    const lookbackRaw = Number(
      configService.get<string>('OL_ALLEGRO_RETURNS_STATUS_SYNC_LOOKBACK_DAYS', '90')
    );
    const lookbackDays = Number.isFinite(lookbackRaw) && lookbackRaw > 0 ? lookbackRaw : 90;

    tasks.push({
      taskId: 'allegro-returns-status-sync',
      platformType: 'allegro',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.returns.statusSync',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_RETURNS_STATUS_SYNC_SCHEDULER_ENABLED',
      generatePayload: () => ({
        schemaVersion: 1,
        limit: pageLimit,
        cursorKey: 'allegro.customerReturns.scanOffset',
        lookbackDays,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:returns:status:sync:${timestamp}`,
    });
  }

  // Source-side fulfilment read-back (ADR-012 amendment). Default OFF, unlike
  // the Shoper task: every candidate order costs two Allegro requests (the
  // checkout form and its shipments), which on every existing Allegro
  // connection at deploy is new recurring marketplace load, and an Allegro
  // seller who ships OUTSIDE OpenLinker is the exception rather than the rule
  // (OL dispatches its own labels and Allegro Delivery, whose waybills it
  // already holds and never re-reads). Opt-in per deployment. `enabledDefault`
  // repeats the default on the task itself so the scheduler's per-tick gate
  // agrees with the registration gate.
  if (
    isEnabled(configService, 'OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED', 'false')
  ) {
    const cronExpression = configService.get<string>(
      'OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_INTERVAL_CRON',
      '*/15 * * * *'
    );
    const pageLimitRaw = Number(
      configService.get<string>('OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_PAGE_LIMIT', '50')
    );
    const pageLimit = Number.isFinite(pageLimitRaw) && pageLimitRaw > 0 ? pageLimitRaw : 50;

    tasks.push({
      taskId: 'allegro-source-fulfillment-status-sync',
      platformType: 'allegro',
      requiredCapability: 'OrderSource',
      jobType: 'marketplace.sourceFulfillment.statusSync',
      cronExpression,
      enabledEnvVar: 'OL_ALLEGRO_SOURCE_FULFILLMENT_STATUS_SYNC_SCHEDULER_ENABLED',
      enabledDefault: false,
      generatePayload: () => ({
        schemaVersion: 1,
        limit: pageLimit,
        cursorKey: 'allegro.sourceFulfillmentStatus.scanOffset',
        updatedSinceDays: 30,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        `marketplace:${connection.id}:source:fulfillment:status:sync:${timestamp}`,
    });
  }

  return tasks;
}
