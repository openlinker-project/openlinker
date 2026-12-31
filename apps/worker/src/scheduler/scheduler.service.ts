/**
 * Scheduler Service
 *
 * Generic scheduled service that drains the platform-agnostic
 * `SchedulerTaskRegistryService` and the capability-based core tasks
 * (`CORE_CAPABILITY_TASKS`), then schedules each with `@nestjs/schedule`.
 * Platform-specific tasks (Allegro orders-poll, offers-sync, …) are
 * contributed by integration modules at `onModuleInit` and drained here on
 * `start()`, which runs no earlier than `onApplicationBootstrap` — NestJS
 * guarantees the lifecycle order so every integration has registered before
 * the drain (#584).
 *
 * Lives in the WORKER since #2279 (ADR-051): scheduling is background work,
 * and the api hosting it forced every api replica to be a scheduler. It no
 * longer self-starts — `SchedulerLeaseCoordinator` calls the idempotent
 * `start()`/`stop()` pair as its `singleton:scheduler` lease is won and lost,
 * so at most one process in the fleet ticks crons at a time.
 *
 * @module apps/worker/src/scheduler
 */
import type { OnModuleDestroy } from '@nestjs/common';
import { Injectable, Inject } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { CronJob } from 'cron';
// Value import: the #2317 backfill constructs a synthetic single-element
// connection list for a pass that has no connection axis.
import { Connection, ConnectionPort, CONNECTION_PORT_TOKEN } from '@openlinker/core/identifier-mapping';
import type { SyncJobRequest, SchedulerTaskConfig, JobType } from '@openlinker/core/sync';
import {
  JobEnqueuePort,
  JOB_ENQUEUE_TOKEN,
  SchedulerTaskRegistryService,
  SCHEDULER_TASK_REGISTRY_TOKEN,
} from '@openlinker/core/sync';
import { IIntegrationsService, INTEGRATIONS_SERVICE_TOKEN } from '@openlinker/core/integrations';
import {
  CATALOGUE_SWEEP_CADENCE_DEFAULT,
  CATALOGUE_SWEEP_CADENCE_ENV_VAR,
  INVENTORY_SWEEP_CADENCE_DEFAULT,
  INVENTORY_SWEEP_CADENCE_ENV_VAR,
  OPERATIONAL_SETTINGS_SERVICE_TOKEN,
  type IOperationalSettingsService,
  type OperationalSettingsView,
} from '@openlinker/core/operational-settings';
import type { OfferManagerPort, TaxonomyOwner } from '@openlinker/core/listings';
import { resolveTaxonomyOwner } from '@openlinker/core/listings';
import { Logger } from '@openlinker/shared/logging';

/**
 * Default page size for the regulatory-status reconciliation fan-out payload
 * (#1121). The worker handler clamps a payload-supplied `limit` to MAX_LIMIT.
 */
const REGULATORY_RECONCILE_DEFAULT_LIMIT = 100;

/**
 * Default page size for the offline-resubmission sweep fan-out payload (#1702).
 * The worker handler clamps a payload-supplied `limit` to its own MAX_LIMIT.
 */
const OFFLINE_RESUBMIT_DEFAULT_LIMIT = 100;

/**
 * Default page size for the crash-recovery sweep fan-out payload (#1703). The
 * worker handler clamps a payload-supplied `limit` to its own MAX_LIMIT.
 */
const PENDING_RECOVERY_DEFAULT_LIMIT = 100;

/**
 * Default page size for the in-doubt fiscal registration reconcile fan-out. The
 * worker handler clamps a payload-supplied `limit` to its own MAX_LIMIT.
 */
const FISCAL_RECONCILE_DEFAULT_LIMIT = 50;

/**
 * Default page size for the stale-offer-pause reconcile sweep (#1689). Bounds
 * the per-connection, per-tick query on `OfferMappingRepositoryPort.findStaleMappedVariants`.
 */
const STALE_OFFER_PAUSE_DEFAULT_LIMIT = 200;

/**
 * Default bounds for the order FX-stamp reconcile sweep (#2125). `limit` bounds
 * the per-connection page; `maxAgeDays` keeps the pre-feature backlog from
 * crowding out live orders on every tick. The worker handler clamps both.
 */
const ORDER_FX_STAMP_SWEEP_DEFAULT_LIMIT = 100;
const ORDER_FX_STAMP_SWEEP_DEFAULT_MAX_AGE_DAYS = 30;

/**
 * The nil-UUID connection a pass with NO connection axis is enqueued under.
 *
 * Named for what it is, not for its first caller: `SyncJob.connectionId` is
 * non-nullable, so every connection-less scheduled pass needs this value. The
 * inventory provenance backfill (#2317) was merely the first; the orders hold
 * reconcile (#2340) is the second, and the provenance backfill is a latching,
 * completing pass someone will eventually retire — under the old name
 * (`INVENTORY_PROVENANCE_SCOPE_ID`) they would have read it as inventory-owned
 * and deleted an orders cron's scope with it.
 *
 * Declared HERE rather than imported from
 * `sync/handlers/inventory-provenance-backfill.handler`: this file belongs to
 * the `scheduler` role and that one to `jobs`, and ADR-051's whole point is
 * that a role which is off contributes no module at all — an import across the
 * boundary makes the scheduler pull in a handler module it can never run.
 *
 * A local constant is the established convention for exactly this
 * (`InventoryService.SYSTEM_CONNECTION_ID`, whose
 * name this now matches): the value is the nil UUID, which
 * is a well-known literal rather than something derived, so the two cannot
 * drift into different values without one of them being plainly wrong.
 */
const SYSTEM_CONNECTION_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Default page size for the tax-rate backfill sweep (#2440). Bounds the
 * per-connection, per-tick scan of `IDX_order_line_items_no_tax_rate`.
 */
const ORDERS_TAX_RATE_BACKFILL_DEFAULT_LIMIT = 100;

/**
 * Static descriptor for a core capability-scoped scheduler task. The four core
 * tasks (inventory / product / pickup-point / regulatory-reconcile) are
 * structurally identical — drain every active connection supporting `capability`
 * and enqueue `jobType` — differing only in these literals. `registerCapabilityTask`
 * turns one descriptor into a `SchedulerTaskConfig` so the `connectionFilter`,
 * idempotency-key, and payload shapes are defined ONCE (#1206 cleanup).
 */
export interface CoreCapabilityTaskDescriptor {
  /** Stable task id / cron-registry key. */
  readonly taskId: string;
  /** Sync job type enqueued per matching connection. */
  readonly jobType: JobType;
  /** Adapter/connection capability the task drains. */
  readonly capability: string;
  /** Env var that gates registration AND each run (`'false'` disables). */
  readonly enabledEnvVar: string;
  /**
   * Default enablement when `enabledEnvVar` is unset (defaults to `true`). Set
   * `false` for a task that must remain opt-in until an operator explicitly
   * enables it (#1585 B1 — the offline-resubmit sweep).
   */
  readonly defaultEnabled?: boolean;
  /** Env var holding the cron expression. */
  readonly cronEnvVar: string;
  /** Cron expression used when `cronEnvVar` is unset. */
  readonly defaultCron: string;
  /**
   * Reads this task's cadence off the operator-settable operational settings
   * (#2651), taking precedence over `cronEnvVar` / `defaultCron`.
   *
   * Only `master-product-reconcile` declares one: the deletion audit is the
   * deletion authority (#2222) and #2644 measured its cycle at 41.7 days on a
   * 100k catalogue, so its cadence is the one an operator has to be able to
   * change. Every other task keeps the env-var route until someone shows a
   * reason to widen the surface.
   *
   * The settings service owns the whole `row -> env -> default` ladder for this
   * value, so an install that sets no row still resolves `cronEnvVar` exactly
   * as before.
   */
  readonly cadenceFromSettings?: (settings: OperationalSettingsView) => string;
  /**
   * Builds the idempotency key for a (connection, minute-timestamp) pair.
   * Preserves each task's existing key namespace verbatim.
   */
  readonly idempotencyKey: (connectionId: string, timestamp: string) => string;
  /**
   * Optional extra payload fields merged onto the `{ schemaVersion: 1 }` base.
   * Only the regulatory-reconcile task carries one (`limit`).
   */
  readonly extraPayload?: Record<string, unknown>;
}

/**
 * The core capability tasks, in their existing registration order. Behaviour is
 * byte-for-byte the same as the former `register*Task` methods — same taskIds,
 * jobTypes, capabilities, env vars, default crons, key namespaces, and payloads.
 */
export const CORE_CAPABILITY_TASKS: readonly CoreCapabilityTaskDescriptor[] = [
  {
    // Automation v1's only time-based mode (#2360). Spec §5.2: every 15 minutes.
    // The cron is the TICK, not the cycle — a connection with many candidates
    // spans several ticks, and the scan-offset cursor is what says a cycle is
    // still in flight.
    //
    // The `timestamp` in this key is the SCHEDULER's per-tick discriminator and
    // is deliberately wall-clock: without it the second tick would dedup against
    // the first forever. It is not a trigger idempotency key. #2360's
    // "no wall-clock in an idempotency key" rule is about the FIRING record,
    // whose key is `(ruleId, subjectKind, subjectId)` and carries no clock —
    // which is what makes a standing deadline fire once rather than every tick.
    taskId: 'automation-deadline-sweep',
    jobType: 'automation.trigger.deadlineSweep',
    capability: 'OrderSource',
    enabledEnvVar: 'OL_AUTOMATION_DEADLINE_SWEEP_ENABLED',
    cronEnvVar: 'OL_AUTOMATION_DEADLINE_SWEEP_CRON',
    defaultCron: '*/15 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `automation:${connectionId}:deadlineSweep:${timestamp}`,
  },
  {
    // Buyer messages (#3608): one bounded sweep of recently changed threads per
    // OrderSource connection. A connection whose adapter reads no threads
    // resolves to a no-op in the handler, so the task needs no per-platform gate.
    taskId: 'buyer-messages-poll',
    jobType: 'marketplace.buyerMessages.poll',
    capability: 'OrderSource',
    enabledEnvVar: 'OL_BUYER_MESSAGES_POLL_ENABLED',
    cronEnvVar: 'OL_BUYER_MESSAGES_POLL_CRON',
    defaultCron: '*/5 * * * *',
    idempotencyKey: (connectionId, timestamp) => `buyerMessages:poll:${connectionId}:${timestamp}`,
    extraPayload: { schemaVersion: 1 },
  },
  {
    taskId: 'master-inventory-sync',
    jobType: 'master.inventory.syncAll',
    capability: 'InventoryMaster',
    enabledEnvVar: 'OL_INVENTORY_SYNC_ENABLED',
    cronEnvVar: INVENTORY_SWEEP_CADENCE_ENV_VAR,
    // Shared with the settings surface so what it REPORTS and what this
    // registers cannot drift (#2660 review).
    defaultCron: INVENTORY_SWEEP_CADENCE_DEFAULT,
    idempotencyKey: (connectionId, timestamp) =>
      `master:${connectionId}:inventory:syncAll:${timestamp}`,
  },
  {
    taskId: 'master-product-sync',
    jobType: 'master.product.syncAll',
    capability: 'ProductMaster',
    enabledEnvVar: 'OL_PRODUCT_SYNC_ENABLED',
    cronEnvVar: CATALOGUE_SWEEP_CADENCE_ENV_VAR,
    defaultCron: CATALOGUE_SWEEP_CADENCE_DEFAULT,
    idempotencyKey: (connectionId, timestamp) =>
      `master:${connectionId}:product:syncAll:${timestamp}`,
  },
  {
    // Incremental catalog pass (#2220, ADR-048). OPT-IN: it is additive work on top
    // of the unchanged 20-minute full sweep, and only a master declaring the
    // modified-since rung does anything with it. #2222 owns the two-cadence policy
    // that would make it the default and relax the full pass.
    //
    // Gated on `ProductMaster`, not on the rung's own name: a connection's
    // `enabledCapabilities` is stamped at create and never retro-filled, so gating
    // on a newly advertised capability would drain nothing for every connection
    // that already exists. The handler narrows with `isModifiedProductLister`.
    taskId: 'master-product-delta-sync',
    jobType: 'master.product.syncDelta',
    capability: 'ProductMaster',
    enabledEnvVar: 'OL_MASTER_PRODUCT_DELTA_SYNC_ENABLED',
    defaultEnabled: false,
    cronEnvVar: 'OL_MASTER_PRODUCT_DELTA_SYNC_CRON',
    // 15 min, derived from the same drain-rate rule `bounded-sweep.ts` states for
    // the budget: budget x per-child-duration must fit inside the tick. One child
    // is a full per-product platform sync (~2-5 s) against an execution
    // concurrency of 1 that `syncAll` and `master.inventory.syncAll` are already
    // feeding, so the default budget of 100 needs ~500 s worst case. A 5-minute
    // tick would be ~167% of that and would pile up during exactly the event this
    // pass exists for — a bulk catalog edit, when pages come back full.
    defaultCron: '*/15 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `master:${connectionId}:product:syncDelta:${timestamp}`,
  },
  {
    // Deletion reconciliation (#2222, ADR-048 decision 2). Re-checks OL's own
    // product mappings by id so the adapter's 404 is the deletion authority —
    // the catalog sweep enumerates FROM the master and is structurally blind to
    // a deletion.
    //
    // Deliberately NOT gated to connections lacking InventoryMaster, even though
    // `master.inventory.syncAll` gives those the same detection for free: a
    // capability-shaped exclusion rots, and it would also skip the #1904 case
    // where the inventory path withholds its prune to a rival claimant. The
    // overlap is paid for with a slow cadence instead.
    //
    // Hourly, not 15-minutely: one platform call per mapped product per cycle is
    // the cost, and deletion-detection latency is the thing being traded. The
    // budget bounds each tick; the cycle spans as many ticks as it needs.
    taskId: 'master-product-reconcile',
    jobType: 'master.product.reconcile',
    capability: 'ProductMaster',
    enabledEnvVar: 'OL_MASTER_PRODUCT_RECONCILE_ENABLED',
    cronEnvVar: 'OL_MASTER_PRODUCT_RECONCILE_CRON',
    defaultCron: '0 * * * *',
    cadenceFromSettings: (settings) => settings.deletionAuditCadence.value,
    idempotencyKey: (connectionId, timestamp) =>
      `master:${connectionId}:product:reconcile:${timestamp}`,
  },
  {
    // Orphan return re-attribution (#2332, ADR-060). Re-checks OL's own orphan returns
    // against `identifier_mappings` so a return that arrived before its order stops
    // being permanently unattributable — and therefore permanently blocked from every
    // downstream trigger.
    //
    // Gated on `OrderSource` purely to SCOPE which connections can have returns at all;
    // the pass resolves no adapter and makes no platform call, so the capability is not a
    // dispatch requirement here.
    //
    // Default ON, unlike the two #2330 returns ingestion tasks. They are opt-in because
    // they call a marketplace; this one's worst case is a bounded local read that
    // resolves nothing.
    taskId: 'returns-orphan-reconcile',
    jobType: 'returns.orphan.reconcile',
    capability: 'OrderSource',
    enabledEnvVar: 'OL_RETURNS_ORPHAN_RECONCILE_ENABLED',
    cronEnvVar: 'OL_RETURNS_ORPHAN_RECONCILE_CRON',
    defaultCron: '*/30 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `returns:${connectionId}:orphan:reconcile:${timestamp}`,
  },
  {
    taskId: 'pickup-point-refresh',
    jobType: 'shipping.pickupPoint.refreshFrequent',
    capability: 'ShippingProviderManager',
    enabledEnvVar: 'OL_PICKUP_POINT_REFRESH_ENABLED',
    cronEnvVar: 'OL_PICKUP_POINT_REFRESH_CRON',
    defaultCron: '0 3 * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `shipping:${connectionId}:pickupPoints:refresh:${timestamp}`,
  },
  {
    taskId: 'regulatory-status-reconcile',
    jobType: 'invoicing.regulatoryStatus.reconcile',
    capability: 'Invoicing',
    enabledEnvVar: 'OL_REGULATORY_RECONCILE_ENABLED',
    cronEnvVar: 'OL_REGULATORY_RECONCILE_CRON',
    defaultCron: '*/30 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `invoicing:${connectionId}:regulatoryStatus:reconcile:${timestamp}`,
    extraPayload: { limit: REGULATORY_RECONCILE_DEFAULT_LIMIT },
  },
  {
    taskId: 'offline-resubmit',
    jobType: 'invoicing.offlineSubmission.resubmit',
    capability: 'Invoicing',
    enabledEnvVar: 'OL_OFFLINE_RESUBMIT_ENABLED',
    // Opt-in (#1585 B1): the sweep resubmits a locally-issued document once the
    // authority recovers, and its duplicate-issue guard relies on the provider's
    // record-locate wire contract. Until an operator has verified that contract
    // against their own authority, this stays OFF so a mis-parsed locate response
    // can never trigger an auto-resubmit that double-issues.
    defaultEnabled: false,
    cronEnvVar: 'OL_OFFLINE_RESUBMIT_CRON',
    defaultCron: '*/15 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `invoicing:${connectionId}:offlineSubmission:resubmit:${timestamp}`,
    extraPayload: { limit: OFFLINE_RESUBMIT_DEFAULT_LIMIT },
  },
  {
    taskId: 'pending-recovery',
    jobType: 'invoicing.pendingRecovery.sweep',
    capability: 'Invoicing',
    enabledEnvVar: 'OL_PENDING_RECOVERY_ENABLED',
    cronEnvVar: 'OL_PENDING_RECOVERY_CRON',
    defaultCron: '*/20 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `invoicing:${connectionId}:pendingRecovery:sweep:${timestamp}`,
    extraPayload: { limit: PENDING_RECOVERY_DEFAULT_LIMIT },
  },
  {
    // Re-checks in-doubt fiscal receipts with the provider (the operator's own
    // reconcile, never a resend - ADR-042 decision 7), for records younger than
    // `OL_FISCAL_RECONCILE_MAX_AGE_MS` (default 2 h). Default ON: it only reads.
    taskId: 'fiscal-registration-reconcile',
    jobType: 'fiscalization.registration.reconcile',
    capability: 'Fiscalization',
    enabledEnvVar: 'OL_FISCAL_RECONCILE_ENABLED',
    cronEnvVar: 'OL_FISCAL_RECONCILE_CRON',
    defaultCron: '*/15 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `fiscalization:${connectionId}:registration:reconcile:${timestamp}`,
    extraPayload: { limit: FISCAL_RECONCILE_DEFAULT_LIMIT },
  },
  {
    taskId: 'stale-offer-pause-sweep',
    jobType: 'marketplace.offer.pauseStaleSweep',
    capability: 'OfferManager',
    enabledEnvVar: 'OL_STALE_OFFER_PAUSE_ENABLED',
    // Default ON (unlike offline-resubmit): the failure mode of running this is
    // a redundant absolute-set to 0 on an offer whose variant is genuinely
    // deleted; the failure mode of NOT running it is unbounded oversell (#1689).
    cronEnvVar: 'OL_STALE_OFFER_PAUSE_CRON',
    // Offset minute (17) so it doesn't pile onto the */15 and */20 master syncs.
    defaultCron: '17 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `marketplace:${connectionId}:offer:pauseStaleSweep:${timestamp}`,
    extraPayload: { limit: STALE_OFFER_PAUSE_DEFAULT_LIMIT },
  },
  {
    // #3962: the same sweep for shop connections. Most of them are
    // publish-only (no `OfferManager`), so the task above never reached them
    // and a deleted product kept selling there. Same job type and handler; a
    // shop that also writes stock is swept by both, which is harmless because
    // every write and hold is idempotent.
    taskId: 'stale-shop-product-pause-sweep',
    jobType: 'marketplace.offer.pauseStaleSweep',
    capability: 'ProductPublisher',
    enabledEnvVar: 'OL_STALE_OFFER_PAUSE_ENABLED',
    cronEnvVar: 'OL_STALE_OFFER_PAUSE_CRON',
    defaultCron: '17 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `shop:${connectionId}:product:pauseStaleSweep:${timestamp}`,
    extraPayload: { limit: STALE_OFFER_PAUSE_DEFAULT_LIMIT },
  },
  {
    // #4710: products of the master catalogue to a shop that follows it. One pass per
    // shop connection; a connection with the setting off ends at the first check.
    taskId: 'shop-catalogue-stream',
    jobType: 'shop.catalogue.stream',
    capability: 'ProductPublisher',
    enabledEnvVar: 'OL_CATALOGUE_STREAM_ENABLED',
    cronEnvVar: 'OL_CATALOGUE_STREAM_CRON',
    defaultCron: '*/10 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `shop:${connectionId}:catalogue:stream:${timestamp}`,
    extraPayload: { schemaVersion: 1 },
  },
  {
    taskId: 'order-fx-stamp-sweep',
    jobType: 'marketplace.order.fxStampSweep',
    // Scoped to `OrderSource` because `order_records.sourceConnectionId` is the
    // only connection axis an order row carries, and `SyncJob.connectionId` is
    // non-nullable — so the fan-out that already exists per source connection
    // is also the natural partition of the unstamped frontier. The stamp itself
    // is connection-agnostic.
    capability: 'OrderSource',
    enabledEnvVar: 'OL_ORDER_FX_STAMP_SWEEP_ENABLED',
    // Default ON, like the stale-offer sweep and for the same shape of reason:
    // running it re-attempts a stamp that is idempotent by construction, while
    // NOT running it means a provider outage longer than the ~4.3 h retry
    // window silently loses the figure forever (#2125).
    cronEnvVar: 'OL_ORDER_FX_STAMP_SWEEP_CRON',
    // Offset minute (23) so it doesn't pile onto the */15 and */20 master syncs
    // or the :17 stale-offer sweep.
    defaultCron: '23 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `marketplace:${connectionId}:order:fxStampSweep:${timestamp}`,
    extraPayload: {
      limit: ORDER_FX_STAMP_SWEEP_DEFAULT_LIMIT,
      maxAgeDays: ORDER_FX_STAMP_SWEEP_DEFAULT_MAX_AGE_DAYS,
    },
  },
  {
    taskId: 'orders-tax-rate-backfill',
    jobType: 'orders.taxRate.backfill',
    // Same reasoning as `order-fx-stamp-sweep` immediately above: the rate
    // being backfilled is connection-agnostic, but `order_line_items.
    // sourceConnectionId` is the connection axis every row actually carries,
    // and `SyncJob.connectionId` is non-nullable — so the per-`OrderSource`-
    // connection fan-out is the natural partition of the rate-less frontier.
    capability: 'OrderSource',
    enabledEnvVar: 'OL_ORDERS_TAX_RATE_BACKFILL_ENABLED',
    // Default ON: every write is additively guarded (`WHERE taxRate IS NULL`)
    // and reads only the current catalogue state — there is no failure mode
    // where running it does harm, only one where NOT running it leaves
    // historical orders excluded from a net revenue figure indefinitely.
    cronEnvVar: 'OL_ORDERS_TAX_RATE_BACKFILL_CRON',
    // Offset minute (37) so it doesn't pile onto the other hourly sweeps
    // above (:17, :23).
    defaultCron: '37 * * * *',
    idempotencyKey: (connectionId, timestamp) =>
      `orders:${connectionId}:taxRate:backfill:${timestamp}`,
    extraPayload: { limit: ORDERS_TAX_RATE_BACKFILL_DEFAULT_LIMIT },
  },
];

@Injectable()
export class SchedulerService implements OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private tasks: SchedulerTaskConfig[] = [];
  private started = false;
  /**
   * The operator-settable cadences, snapshotted by `refreshOperationalSettings()`.
   *
   * `start()` stays SYNCHRONOUS and the read is a separate async step the
   * lease coordinator awaits first. Making `start()` async instead would push
   * an `await` through every caller and every spec for one value, and the
   * ordering is the same either way. `null` means the snapshot was never taken
   * (a caller that skipped the refresh, or a read that failed), in which case
   * every task falls back to its `cronEnvVar` / `defaultCron` - the exact
   * pre-#2651 behaviour.
   */
  private operationalSettings: OperationalSettingsView | null = null;

  constructor(
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connectionPort: ConnectionPort,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
    @Inject(INTEGRATIONS_SERVICE_TOKEN)
    private readonly integrationsService: IIntegrationsService,
    private readonly configService: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    @Inject(SCHEDULER_TASK_REGISTRY_TOKEN)
    private readonly schedulerTaskRegistry: SchedulerTaskRegistryService,
    @Inject(OPERATIONAL_SETTINGS_SERVICE_TOKEN)
    private readonly operationalSettingsService: IOperationalSettingsService
  ) {}

  /**
   * Snapshot the operator-settable cadences, to be called immediately before
   * `start()`.
   *
   * NEVER THROWS. A database hiccup while acquiring the scheduler lease must
   * not stop the crons registering - the fleet would then have no scheduler at
   * all, which is strictly worse than one running on the previous cadence.
   * A failure leaves the snapshot untouched and every task resolves its
   * `cronEnvVar` / `defaultCron` as it did before #2651.
   *
   * The consequence, stated rather than papered over: a cadence change applies
   * at the next scheduler START - a lease hand-over or a worker restart - not
   * at the next tick. A cron job's expression is fixed when the job is
   * constructed, so honouring a mid-flight change would mean tearing down and
   * rebuilding the registry, and the settings response says
   * `cadenceAppliesAt: 'next-scheduler-start'` for exactly this reason. The
   * BUDGETS, which are what #2651's acceptance criterion is about, are read
   * per tick by the handlers themselves and need no restart.
   */
  async refreshOperationalSettings(): Promise<void> {
    try {
      this.operationalSettings = await this.operationalSettingsService.resolve();
    } catch (error) {
      this.logger.warn(
        `Could not read operational settings — scheduler cadences fall back to env vars: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Register + schedule every task. Idempotent — the lease coordinator may
   * call it again after a lost-and-rewon lease, and a second call while
   * started is a no-op. Must not run before `onApplicationBootstrap`: the
   * plugin task registry is populated at `onModuleInit`, and the lease
   * coordinator's first tick honours that ordering.
   */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.tasks = [];

    try {
      // Register the capability-based core tasks (cross-platform — drain every
      // connection that supports a given capability). These stay core-side; only
      // platform-specific *triggers* move to integrations. Each is a row in
      // CORE_CAPABILITY_TASKS — see registerCapabilityTask for the shared shape.
      for (const descriptor of CORE_CAPABILITY_TASKS) {
        this.registerCapabilityTask(descriptor);
      }

      // Registered bespoke rather than as a CORE_CAPABILITY_TASKS row (#1979).
      this.registerDestinationTaxonomyTask();

      // Likewise bespoke, for the opposite reason (#2317): this one has no
      // capability and no connection at all.
      this.registerInventoryProvenanceBackfillTask();
      this.registerReservationSweepTasks();
      this.registerFulfillmentTimeoutSweepTask();
      this.registerFulfillmentRelaySweepTask();
      this.registerFulfillmentRerouteSweepTask();
      this.registerFulfillmentRoutingReapSweepTask();
      this.registerSaleDecrementReconcileSweepTask();
      this.registerOrderHoldReconcileTask();
      this.registerOrdersAwaitingShopResumeTask();
      this.registerSalesDocumentBatchTickTask();

      // Drain plugin-contributed tasks — populated at `onModuleInit`, complete
      // by the time any post-bootstrap start() runs.
      for (const task of this.schedulerTaskRegistry.getAll()) {
        this.tasks.push(task);
      }

      // Schedule everything.
      this.tasks.forEach((task) => this.scheduleTask(task));
    } catch (error) {
      // A malformed cron expression (plugin env vars feed these verbatim)
      // makes `new CronJob` throw and aborts the whole loop. Unwinding the
      // latch is what keeps that recoverable: leaving `started = true` would
      // make every later start() a silent no-op, pinning the process as a
      // half-scheduled holder of the lease forever.
      this.started = false;
      try {
        this.stop();
      } catch (cleanupError) {
        // Never let cleanup mask the real diagnostic — the cron expression
        // that threw is what the operator needs to see.
        this.logger.warn(
          `Cleanup after a failed scheduler start also failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`
        );
      }
      throw error;
    }
  }

  /**
   * Stop and unregister every cron job. Idempotent; called on lease loss and
   * at shutdown. Also required so the Node.js event loop can drain cleanly —
   * without it, active CronJob timers keep the process alive indefinitely.
   */
  stop(): void {
    // Deliberately unconditional rather than guarded on `started`: clearing an
    // empty registry is a no-op, and a teardown that runs without a preceding
    // start must still leave nothing behind (a lease lost before the first
    // start, or a shutdown on a parked replica).
    this.started = false;
    // Snapshot entries before iterating — deleteCronJob mutates the internal Map
    // that getCronJobs() returns a reference to, which is fragile to modify mid-loop.
    const entries = [...this.schedulerRegistry.getCronJobs().entries()];
    for (const [name, job] of entries) {
      try {
        job.stop();
        this.schedulerRegistry.deleteCronJob(name);
        this.logger.debug(`Stopped scheduler task: ${name}`);
      } catch {
        // Ignore errors during teardown — the lease moved or the process is
        // shutting down anyway.
      }
    }
    this.tasks = [];
  }

  onModuleDestroy(): void {
    this.stop();
  }

  /**
   * Schedule a cron job for a scheduler task
   *
   * Creates and schedules a cron job that will enqueue sync jobs for all
   * active connections matching the task's platform type.
   */
  private scheduleTask(task: SchedulerTaskConfig): void {
    // Check if task is enabled
    const enabled = task.enabledEnvVar
      ? this.configService.get<string>(
          task.enabledEnvVar,
          task.enabledDefault === false ? 'false' : 'true',
        ) !== 'false'
      : true;

    if (!enabled) {
      this.logger.debug(`Scheduler task ${task.taskId} is disabled, skipping registration`);
      return;
    }

    // Create cron job
    const cronJob = new CronJob(task.cronExpression, async () => {
      await this.executeTask(task);
    });

    // Register with scheduler registry
    this.schedulerRegistry.addCronJob(task.taskId, cronJob);
    cronJob.start();

    this.logger.log(
      `Registered scheduler task: ${task.taskId} (scope: ${task.connectionFilter ? 'capability' : task.platformType ?? 'unknown'}, jobType: ${task.jobType}, cron: ${task.cronExpression})`
    );
  }

  /**
   * Execute a scheduler task
   *
   * Gets all active connections for the platform and enqueues jobs for each.
   */
  private async executeTask(task: SchedulerTaskConfig): Promise<void> {
    // Check if task is enabled (runtime check)
    const enabled = task.enabledEnvVar
      ? this.configService.get<string>(
          task.enabledEnvVar,
          task.enabledDefault === false ? 'false' : 'true',
        ) !== 'false'
      : true;

    if (!enabled) {
      return;
    }

    this.logger.debug(`Executing scheduler task: ${task.taskId}`);

    const scope = task.connectionFilter ? 'capability' : task.platformType ?? 'unknown';

    try {
      // Get connections: use custom filter if provided, otherwise filter by platformType
      let connections: Connection[];
      if (task.connectionFilter) {
        const result = await task.connectionFilter();
        if (result == null) {
          this.logger.warn(
            `Scheduler task ${task.taskId}: connectionFilter returned nullish — coercing to []. Upstream port contract violation.`
          );
        }
        connections = result ?? [];
      } else if (task.platformType) {
        const result = await this.connectionPort.list({
          platformType: task.platformType,
          status: 'active',
        });
        if (result == null) {
          this.logger.warn(
            `Scheduler task ${task.taskId}: connectionPort.list returned nullish — coercing to []. Upstream port contract violation.`
          );
        }
        connections = result ?? [];
        if (task.requiredCapability) {
          connections = connections.filter((connection) =>
            connection.enabledCapabilities.includes(task.requiredCapability as string)
          );
        }
      } else {
        this.logger.error(
          `Scheduler task ${task.taskId} has neither platformType nor connectionFilter — skipping`
        );
        return;
      }

      if (connections.length === 0) {
        this.logger.debug(`No active ${scope} connections found for task ${task.taskId}, skipping`);
        return;
      }

      this.logger.log(
        `Found ${connections.length} active ${scope} connection(s) for task ${task.taskId}, enqueuing jobs`
      );

      // Enqueue job for each connection
      const enqueuePromises = connections.map((connection) =>
        this.enqueueJobForConnection(task, connection)
      );

      const results = await Promise.allSettled(enqueuePromises);

      // Log results
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.filter((r) => r.status === 'rejected').length;

      if (failed > 0) {
        this.logger.warn(
          `Scheduler task ${task.taskId} completed with errors: ${succeeded} succeeded, ${failed} failed`
        );
        // Log individual failures
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            this.logger.error(
              `Failed to enqueue job for connection ${connections[index].id} in task ${task.taskId}: ${result.reason}`
            );
          }
        });
      } else {
        this.logger.log(
          `Scheduler task ${task.taskId} completed successfully: ${succeeded} job(s) enqueued`
        );
      }
    } catch (error) {
      this.logger.error(
        `Scheduler task ${task.taskId} failed`,
        error instanceof Error ? error.stack : String(error)
      );
    }
  }

  /**
   * Enqueue a job for a specific connection
   *
   * Generates the job request with payload and idempotency key, then enqueues it.
   */
  private async enqueueJobForConnection(
    task: SchedulerTaskConfig,
    connection: Connection
  ): Promise<string> {
    // Generate timestamp for idempotency key (rounded to the minute)
    const now = new Date();
    const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}`;

    // Generate idempotency key
    const idempotencyKey = task.generateIdempotencyKey(connection, timestamp);

    // Generate payload
    const payload = task.generatePayload(connection);

    // Create job request
    const jobRequest: SyncJobRequest = {
      jobType: task.jobType,
      connectionId: connection.id,
      payload,
      idempotencyKey,
    };

    // Enqueue job
    const { jobId, isExisting } = await this.jobEnqueue.enqueueJob(jobRequest);

    this.logger.debug(
      `Enqueued job for connection ${connection.id} (${connection.name}) in task ${task.taskId}: ${jobId} (existing: ${String(isExisting)})`
    );

    return jobId;
  }

  /**
   * Register one core capability-scoped task from a static descriptor (#1206).
   *
   * Single data-driven replacement for the former four near-identical
   * `register*Task` methods (inventory / product / pickup-point /
   * regulatory-reconcile). Behaviour is preserved verbatim per descriptor:
   *  - registration is skipped when `enabledEnvVar` is literally `'false'`
   *    (default `'true'`) — the same registration-time gate the old methods had,
   *    on top of the per-run check in `scheduleTask`/`executeTask`;
   *  - `connectionFilter` drains every active connection whose adapter+operator
   *    enable `capability` (via `listCapabilityAdapters`, mapped to `.connection`),
   *    null-coerced to `[]` exactly as before;
   *  - the payload is `{ schemaVersion: 1, ...extraPayload }` (only reconcile
   *    adds `limit`);
   *  - the idempotency key uses the descriptor's per-task namespace builder.
   */
  private registerCapabilityTask(descriptor: CoreCapabilityTaskDescriptor): void {
    const enabledDefaultValue = descriptor.defaultEnabled === false ? 'false' : 'true';
    const enabled = this.configService.get<string>(
      descriptor.enabledEnvVar,
      enabledDefaultValue,
    );
    if (enabled === 'false') {
      return;
    }

    const cronExpression =
      (this.operationalSettings !== null && descriptor.cadenceFromSettings
        ? descriptor.cadenceFromSettings(this.operationalSettings)
        : undefined) ??
      this.configService.get<string>(descriptor.cronEnvVar, descriptor.defaultCron);

    this.tasks.push({
      taskId: descriptor.taskId,
      jobType: descriptor.jobType,
      cronExpression,
      enabledEnvVar: descriptor.enabledEnvVar,
      enabledDefault: descriptor.defaultEnabled,
      connectionFilter: async () => {
        // `lazy` (#1206): the fan-out needs only `.connection`; deferring adapter
        // construction avoids building (and credential-resolving) a live adapter
        // per active connection every tick just to discard it.
        const adapters = await this.integrationsService.listCapabilityAdapters({
          capability: descriptor.capability,
          lazy: true,
        });
        return (adapters ?? []).map((a) => a.connection);
      },
      generatePayload: () => ({
        schemaVersion: 1,
        ...descriptor.extraPayload,
      }),
      generateIdempotencyKey: (connection, timestamp) =>
        descriptor.idempotencyKey(connection.id, timestamp),
    });
  }

  /**
   * Register the destination-taxonomy refresh (#1979, ADR-037).
   *
   * This one cannot be a `CORE_CAPABILITY_TASKS` row: the dedup subject is the
   * taxonomy OWNER, but `CoreCapabilityTaskDescriptor.idempotencyKey` is
   * synchronous over a `connectionId`, and resolving a connection to its owner
   * needs an async adapter probe. Do not "tidy" this back into the loop — doing
   * so silently restores a per-connection fan-out that syncs one shared
   * marketplace tree once per connection.
   *
   * Two mechanisms, deliberately both: the filter ELECTS one connection per
   * owner (which is what actually prevents the fan-out), and the owner-scoped
   * idempotency key collapses same-minute duplicates (the ADR's stated
   * invariant).
   */
  private registerDestinationTaxonomyTask(): void {
    const enabled = this.configService.get<string>('OL_TAXONOMY_SYNC_ENABLED', 'true');
    if (enabled === 'false') {
      return;
    }

    const cronExpression = this.configService.get<string>(
      'OL_TAXONOMY_SYNC_CRON',
      // Offset minute, clear of the */15, */20, */30, :17 and 03:00 tasks.
      '23 * * * *'
    );

    // Resolved once per tick by `connectionFilter`, then read by the payload and
    // key builders. Those three callbacks are invoked separately by
    // `executeTask` -> `enqueueJobForConnection` with no ordering guarantee, so
    // a miss must be LOUD: an `undefined` owner inside the key would collapse
    // every owner's job onto one key and drop all but one sync.
    const scopeByConnectionId = new Map<string, TaxonomyOwner | null>();
    const requireScope = (connectionId: string): TaxonomyOwner | null => {
      if (!scopeByConnectionId.has(connectionId)) {
        throw new Error(
          `Taxonomy scope not resolved for connection ${connectionId} — connectionFilter must run first`
        );
      }
      return scopeByConnectionId.get(connectionId) ?? null;
    };

    this.tasks.push({
      taskId: 'destination-taxonomy-sync',
      jobType: 'destination.taxonomy.sync',
      cronExpression,
      enabledEnvVar: 'OL_TAXONOMY_SYNC_ENABLED',
      connectionFilter: async () => {
        scopeByConnectionId.clear();

        const marketplace = await this.integrationsService.listCapabilityAdapters<unknown>({
          capability: 'OfferManager',
          lazy: true,
        });
        const shops = await this.integrationsService.listCapabilityAdapters<unknown>({
          capability: 'ProductPublisher',
          lazy: true,
        });

        const elected: Connection[] = [];
        const electedOwners = new Set<string>();

        // Marketplaces: one shared tree per owner, so elect a single source
        // connection. Sorted by id first so the election is deterministic
        // across ticks rather than dependent on listing order.
        const marketplaceConnections = (marketplace ?? [])
          .map((entry) => entry.connection)
          .sort((a, b) => a.id.localeCompare(b.id));

        for (const connection of marketplaceConnections) {
          const owner = await this.resolveOwnerForElection(connection.id);
          if (owner === null || electedOwners.has(owner)) {
            continue;
          }
          electedOwners.add(owner);
          scopeByConnectionId.set(connection.id, owner);
          elected.push(connection);
        }

        // Shops author their own tree, so every shop connection syncs its own.
        for (const entry of shops ?? []) {
          if (scopeByConnectionId.has(entry.connection.id)) {
            continue;
          }
          scopeByConnectionId.set(entry.connection.id, null);
          elected.push(entry.connection);
        }

        return elected;
      },
      generatePayload: (connection) => ({
        schemaVersion: 1,
        taxonomyOwner: requireScope(connection.id),
      }),
      generateIdempotencyKey: (connection, timestamp) => {
        const owner = requireScope(connection.id);
        return owner !== null
          ? `taxonomy:owner:${owner}:sync:${timestamp}`
          : `taxonomy:connection:${connection.id}:sync:${timestamp}`;
      },
    });
  }

  /**
   * The nil-UUID pseudo-connection a connection-less scheduled pass runs under.
   *
   * A real `Connection` built through its own constructor rather than a cast:
   * the scheduler reads only `id` (for the job row and the idempotency key) and
   * `name` (for logs), and the remaining positional arguments are inert filler
   * that no code path on these tasks touches.
   */
  private buildSystemConnection(): Connection {
    return new Connection(
      SYSTEM_CONNECTION_ID,
      'system',
      'system',
      'active',
      {},
      '',
      new Date(0),
      new Date(0),
      undefined,
      []
    );
  }

  /**
   * Register the connection-provenance backfill (#2317, ADR-058 ladder step
   * (ii)).
   *
   * Bespoke rather than a `CORE_CAPABILITY_TASKS` row because it has no
   * capability to scope by and no connection to run for. Its subject is a
   * predicate over one OL-owned table — `inventory_items.sourceConnectionId IS
   * NULL` — which is precisely the absence of a connection axis, so it runs
   * ONCE for the deployment under the nil-UUID system id via a synthetic
   * single-element `connectionFilter`.
   *
   * The pseudo-connection is a real `Connection` built through its own
   * constructor rather than a cast: the scheduler reads only `id` (for the job
   * row and the idempotency key) and `name` (for logs), and the remaining
   * positional arguments are inert filler that no code path on this task
   * touches. Constructing it honestly keeps the task type-checked against
   * `SchedulerTaskConfig` with no `as` anywhere.
   *
   * **Default ON.** It makes zero platform calls, is bounded per tick,
   * idempotent, and self-latches the moment it finishes — and until it does,
   * #2325 cannot run at all. That is the `master.product.reconcile` rationale:
   * a pass that unblocks a correctness fix and costs nothing external should
   * not wait for an operator to discover a flag.
   */
  private registerInventoryProvenanceBackfillTask(): void {
    const enabled = this.configService.get<string>(
      'OL_INVENTORY_PROVENANCE_BACKFILL_ENABLED',
      'true'
    );
    if (enabled === 'false') {
      return;
    }

    const cronExpression = this.configService.get<string>(
      'OL_INVENTORY_PROVENANCE_BACKFILL_CRON',
      // Every 5 minutes: the page is a single local UPDATE, so the cadence is
      // what sets the drain rate (~6k rows/hour at the default page). Once the
      // drain completes the handler short-circuits on its own latch, so the
      // steady-state cost of this frequency is one cursor read per tick.
      '*/5 * * * *'
    );

    // No connection axis exists for this pass — see the method docblock.
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'inventory-provenance-backfill',
      jobType: 'inventory.provenance.backfill',
      cronExpression,
      enabledEnvVar: 'OL_INVENTORY_PROVENANCE_BACKFILL_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `inventory:provenance:backfill:${timestamp}`,
    });
  }

  /**
   * Register the three reservation sweeps (#2346 / #2347 / #2349).
   *
   * Its own method, and that separation is load-bearing rather than tidiness.
   * These three were originally pushed from inside
   * `registerInventoryProvenanceBackfillTask`, behind that method's early
   * return — so setting `OL_INVENTORY_PROVENANCE_BACKFILL_ENABLED=false` also
   * unregistered reservation expiry, consume and shortfall, silently and with
   * no log line. That flag belongs to a LATCHING, completing pass whose own
   * docblock anticipates an operator eventually switching it off, and doing so
   * would have stopped releasing available-to-promise on a live install. Each
   * sweep's own `enabledEnvVar` is honoured per tick, so registration must not
   * be coupled to a foreign concern's flag.
   *
   * They share the nil-UUID system scope for one reason: reservations key on
   * (order, line, position) and carry no connection axis at all.
   */
  private registerReservationSweepTasks(): void {
    const systemConnection = this.buildSystemConnection();

    // #2346 — the state-dependent reservation expiry sweep. Global scope for the
    // same reason: reservations key on (order, line, position) and carry no
    // connection axis.
    //
    // Default ON. On a default install every hold is stamped `diagnostic`
    // (#2344), so neither an extension nor a release moves a published number;
    // and while `order_holds` (#2339) is absent the pass releases NOTHING at all.
    // It is registered now so the sweep exists the moment a real obligation
    // reader is bound, rather than being remembered later.
    this.tasks.push({
      taskId: 'reservation-expiry-sweep',
      jobType: 'inventory.reservations.expire',
      cronExpression: '15 * * * *',
      enabledEnvVar: 'OL_RESERVATION_EXPIRY_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `inventory:reservations:expire:${timestamp}`,
    });

    // #2347 — the reservation CONSUME sweep. Global scope for the same reason as
    // its expiry sibling: reservations key on (order, line, position) and
    // shipments on the order, so neither carries a connection axis.
    //
    // More frequent than expiry's hourly tick, deliberately: this pass RELEASES
    // available-to-promise the operator can resell, so lag here is lost sales
    // rather than a safety risk — the opposite direction from expiry, where
    // waiting is the safe choice.
    //
    // Default ON. On a default install every hold is stamped `diagnostic`
    // (#2344), so consuming moves no published number; on an existing install
    // the first cycles are a one-time, self-limiting marker backfill over
    // historical shipments (see the handler docblock).
    this.tasks.push({
      taskId: 'reservation-consume-sweep',
      jobType: 'inventory.reservations.consume',
      cronExpression: '*/10 * * * *',
      enabledEnvVar: 'OL_RESERVATION_CONSUME_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `inventory:reservations:consume:${timestamp}`,
    });

    // #2349 — the reservation SHORTFALL reconciler. Global scope for the same
    // reason as its two siblings: reservations key on (order, line, position)
    // and carry no connection axis.
    //
    // Default ON, and safe to be: it makes no platform call, writes only its
    // own episodes table, and REPAIRS nothing — no counter is clamped, no
    // reservation is touched, no quantity is published. The worst a
    // misconfiguration can do is record a fact nobody reads.
    //
    // Every 20 minutes rather than expiry's hourly tick: this pass is how an
    // operator learns an order is at risk, and the remediation is off-system
    // (buy stock, cancel, contact the buyer), so latency here is the operator's
    // reaction time.
    this.tasks.push({
      taskId: 'reservation-shortfall-sweep',
      jobType: 'inventory.reservations.shortfall',
      cronExpression: '*/20 * * * *',
      enabledEnvVar: 'OL_RESERVATION_SHORTFALL_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `inventory:reservations:shortfall:${timestamp}`,
    });
  }

  /**
   * Register ADR-054's timeout-as-rejection sweep (#2712).
   *
   * Its own method rather than a line inside `registerReservationSweepTasks`,
   * for that method's own stated reason: coupling a task's REGISTRATION to a
   * foreign concern's flag is how switching one thing off silently switches
   * another off. Each sweep's own `enabledEnvVar` is honoured per tick.
   *
   * Global scope under the nil-UUID system connection id, like the reservation
   * sweeps and for the same kind of reason: `IDX_fulfillment_works_request_status`
   * carries no connection axis, and a dispatch nobody answered is stalled
   * whoever holds it.
   *
   * **Default ON**, and safe to be. It makes no platform call and writes only
   * OL-owned rows; and it is INERT on every install that has not opted into
   * fulfilment routing, because routing is opt-in and an OMS connection is never
   * seeded (ADR-055), so `fulfillment_works` is empty and the frontier returns
   * nothing. What it replaces is a silent stall; what it creates is a visible,
   * actionable state.
   *
   * Hourly, offset from the reservation expiry sweep's `15 * * * *` so two
   * system-scoped `bulk` passes do not contend for the same lane slot on the
   * same minute. The cadence is the TICK, not a cycle: this pass has no cursor,
   * so each tick simply takes the oldest page of whatever is still stalled.
   */
  /**
   * Register the batch-issuing tick (#3583).
   *
   * Global scope under the nil-UUID system connection: the tick reads every
   * batched connection's schedule from config and enqueues one
   * `salesDocument.batch.run` per due slot, each under the batching
   * connection's own id. Every 5 minutes, which is the precision contract
   * ("18:00" runs between 18:00 and 18:05).
   *
   * **Default ON**, and safe to be: it makes no platform call and enqueues
   * nothing unless a connection sets a kind to `batched` and gives it a
   * schedule. The per-tick key is the timestamp; the at-most-once-per-slot
   * guarantee lives on the run job's slot-derived key, not here.
   */
  private registerSalesDocumentBatchTickTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'sales-document-batch-tick',
      jobType: 'salesDocument.batch.tick',
      cronExpression: '*/5 * * * *',
      enabledEnvVar: 'OL_SALES_DOCUMENT_BATCH_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `salesDocument:batch:tick:${timestamp}`,
    });
  }

  private registerFulfillmentTimeoutSweepTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'fulfillment-timeout-sweep',
      jobType: 'fulfillment.work.timeoutSweep',
      cronExpression: '35 * * * *',
      enabledEnvVar: 'OL_FULFILLMENT_TIMEOUT_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `fulfillment:work:timeout-sweep:${timestamp}`,
    });
  }

  /**
   * Register the dispatch-relay reconcile sweep (#2728).
   *
   * Its own method beside the timeout sweep's, for that method's own stated
   * reason: coupling a task's REGISTRATION to a foreign concern's flag is how
   * switching one thing off silently switches another off.
   *
   * Global scope under the nil-UUID system connection id. The frontier joins
   * `fulfillment_progress_claims` and carries no connection axis, and a work whose
   * source was never told it shipped is unrelayed whoever holds it.
   *
   * **Default ON**, and safe to be. It writes no OL row of its own; what it does is
   * re-enter a relay OL already decided to send, through the SAME
   * `claimDispatchRelay` an ordinary progress event would take, so the worst a
   * spurious run can do is answer `already-relayed`. No longer inert since #3525:
   * `IFulfillmentProgressService.record` now has a production caller
   * (`FulfillmentParcelClosureNotifierService`, fired when an OL-executed parcel
   * closes at the bench or through the desktop worklist), so a `shipped` progress
   * claim IS created and this frontier can find real candidates once a dispatch
   * relay fails transiently. What it replaces is a marketplace that silently never
   * learns an order shipped.
   *
   * Hourly at `50 * * * *`, offset from the timeout sweep's `35` for that task's own
   * reason — both are system-scoped `bulk` passes and would otherwise contend for
   * the same per-scope lane slot on the same minute. The cadence is the TICK, not a
   * cycle: this pass has no cursor, so each tick takes the oldest page of whatever
   * is still unrelayed.
   */
  private registerFulfillmentRelaySweepTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'fulfillment-relay-sweep',
      jobType: 'fulfillment.work.relaySweep',
      cronExpression: '50 * * * *',
      enabledEnvVar: 'OL_FULFILLMENT_RELAY_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `fulfillment:work:relay-sweep:${timestamp}`,
    });
  }

  /**
   * Register the reroute sweep (#3485, epic #3460).
   *
   * Its own method beside its two fulfilment-sweep siblings, for their stated
   * reason: coupling a task's REGISTRATION to a foreign concern's flag is how
   * switching one thing off silently switches another off.
   *
   * With the OMS on, an order the router refused (a line out of stock) or failed
   * to route is HELD in OpenLinker instead of being created in every product
   * master. Nothing about the order changes when stock arrives, so without this
   * pass it would stay held for ever. Global scope under the nil-UUID system
   * connection id; the route children it enqueues carry the selected router's
   * connection.
   *
   * **Default ON**, and safe to be: it makes no platform call (the route children
   * call the OL router, which reads OpenLinker's own tables), and it is INERT on
   * every install that has not opted into routing — no order carries a reroutable
   * block there, and with no router selected the pass enqueues nothing.
   *
   * Every 15 minutes rather than hourly: this is the path by which an order gets
   * back to the pack bench once stock arrives, so its delay is a customer's
   * delay. Minutes 7/22/37/52 avoid every other system-scoped sweep (the
   * every-10 and every-20-minute ones, and minutes 15, 35 and 50).
   */
  private registerFulfillmentRerouteSweepTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'fulfillment-reroute-sweep',
      jobType: 'fulfillment.work.rerouteSweep',
      cronExpression: '7,22,37,52 * * * *',
      enabledEnvVar: 'OL_FULFILLMENT_REROUTE_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `fulfillment:work:reroute-sweep:${timestamp}`,
    });
  }

  /**
   * Register the stranded-routing-decision reaper (#2731).
   *
   * Its own method beside its fulfilment-sweep siblings, for their stated reason:
   * coupling a task's REGISTRATION to a foreign concern's flag is how switching
   * one thing off silently switches another off.
   *
   * A routing decision left `live` after an in-doubt `route()` holds its order as
   * `routing-in-doubt`, which nothing else re-drives. This pass closes such a
   * decision once it is past `OL_ROUTING_DECISION_TTL_MS` and routes the order
   * again. Global scope under the nil-UUID system connection id; the route
   * children carry the stranded decision's router connection.
   *
   * **Default ON**, and safe to be: it makes no platform call, and it is INERT on
   * every install that does not route — `routing_decisions` is empty there.
   *
   * Every 15 minutes, so an order waits at most the TTL plus one tick. Minutes
   * 4/19/34/49 avoid every other system-scoped sweep (the every-10 and
   * every-20-minute ones, 7/22/37/52, 11/26/41/56, and minutes 15, 35 and 50).
   */
  private registerFulfillmentRoutingReapSweepTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'fulfillment-routing-reap-sweep',
      jobType: 'fulfillment.routing.reapSweep',
      cronExpression: '4,19,34,49 * * * *',
      enabledEnvVar: 'OL_FULFILLMENT_ROUTING_REAP_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `fulfillment:routing:reap-sweep:${timestamp}`,
    });
  }

  /**
   * Register the sale-decrement reconcile sweep (#3629, epic #3460).
   *
   * Bespoke rather than a `CORE_CAPABILITY_TASKS` row for the relay sweep's
   * reason: it has no capability to scope by and no connection to run for. Its
   * subject is a routed work whose decrement job was never enqueued. Global scope
   * under the nil-UUID system connection; default ON, since it is inert on any
   * install that does not route (no `fulfillment_works` rows).
   *
   * Every 15 minutes: a lost enqueue is a live oversell window, so the backstop
   * should close it in minutes, not hours. The cadence is the TICK, not a cycle -
   * there is no cursor, each tick takes the oldest page of what is still missing.
   */
  private registerSaleDecrementReconcileSweepTask(): void {
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'inventory-sale-decrement-reconcile-sweep',
      jobType: 'inventory.saleDecrement.reconcileSweep',
      cronExpression: '11,26,41,56 * * * *',
      enabledEnvVar: 'OL_SALE_DECREMENT_RECONCILE_SWEEP_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) =>
        `inventory:sale-decrement:reconcile-sweep:${timestamp}`,
    });
  }

  /**
   * Register the pass that drives again the orders which waited for their
   * account's shop or sales space (#4671, ADR-093). Once for the deployment: which
   * accounts wait is read from the orders. A quiet tick is one indexed read.
   */
  private registerOrdersAwaitingShopResumeTask(): void {
    const systemConnection = this.buildSystemConnection();
    this.tasks.push({
      taskId: 'orders-awaiting-shop-resume',
      jobType: 'orders.awaitingShop.resume',
      cronExpression: '*/10 * * * *',
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) => `orders:awaitingShop:resume:${timestamp}`,
    });
  }

  /**
   * Register the order-hold projection reconcile (#2340, DESIGN §6.3).
   *
   * Bespoke rather than a `CORE_CAPABILITY_TASKS` row for the same reason the
   * provenance backfill above is: it has no capability to scope by and no
   * connection to run for. Its subject is a disagreement between two OL-owned
   * tables — `order_holds` and the `order_records.activeHoldReason` cache — and
   * neither write path involves a platform at all, so it runs ONCE for the
   * deployment under the nil-UUID system id via a synthetic single-element
   * `connectionFilter`.
   *
   * **Default ON.** It makes zero platform calls, is bounded per tick, is
   * idempotent, and repairs a cache whose authority write is deliberately
   * best-effort — the `master.product.reconcile` rationale: a pass that closes a
   * correctness gap and costs nothing external should not wait for an operator
   * to discover a flag.
   *
   * **Hourly, and unlike the provenance backfill it never latches off** —
   * divergence can reappear at any time, so there is no completion stamp. The
   * steady-state cost of a tick is one indexed query returning zero rows.
   *
   * The drift window this cadence buys shows a stale phase badge, never a wrong
   * gate: both #2339 hold gates read `order_holds` directly.
   */
  private registerOrderHoldReconcileTask(): void {
    const enabled = this.configService.get<string>('OL_ORDER_HOLD_RECONCILE_ENABLED', 'true');
    if (enabled === 'false') {
      return;
    }

    const cronExpression = this.configService.get<string>(
      'OL_ORDER_HOLD_RECONCILE_CRON',
      '0 * * * *'
    );

    // No connection axis exists for this pass — see the method docblock.
    const systemConnection = this.buildSystemConnection();

    this.tasks.push({
      taskId: 'order-hold-reconcile',
      jobType: 'orders.holds.reconcile',
      cronExpression,
      enabledEnvVar: 'OL_ORDER_HOLD_RECONCILE_ENABLED',
      enabledDefault: true,
      connectionFilter: () => Promise.resolve([systemConnection]),
      generatePayload: () => ({ schemaVersion: 1 }),
      generateIdempotencyKey: (_connection, timestamp) => `orders:holds:reconcile:${timestamp}`,
    });
  }

  /**
   * Resolve a marketplace connection to the taxonomy owner it reads, or `null`
   * when it declares no taxonomy identity. Capability-driven: a borrower names
   * the owner it reuses, an owner declares its own tree — never inferred from
   * `platformType`, which cannot express an axis a platform splits its tree
   * along (#2063).
   */
  private async resolveOwnerForElection(connectionId: string): Promise<TaxonomyOwner | null> {
    try {
      const adapter = await this.integrationsService.getCapabilityAdapter<OfferManagerPort>(
        connectionId,
        'OfferManager'
      );

      // Shared with DestinationTaxonomyService so the election and the rows it
      // produces can never key on different owners.
      return resolveTaxonomyOwner(adapter);
    } catch (error) {
      // A connection mid-reauth or with failing credentials simply doesn't get
      // elected this tick; the next tick elects a different source.
      this.logger.debug(
        `Could not resolve taxonomy owner for connection ${connectionId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return null;
    }
  }
}
