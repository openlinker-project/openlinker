/**
 * Sync Module Exports
 *
 * Central export point for the sync module. Exports ports, types, exceptions,
 * and tokens for use in other modules.
 *
 * @module libs/core/src/sync
 */

// Ports
export { JobEnqueuePort } from './domain/ports/job-enqueue.port';
export { SyncJobRepositoryPort } from './domain/ports/sync-job-repository.port';
export { SyncJobHandler } from './domain/ports/sync-job-handler.port';
export { ConnectionCursorRepositoryPort } from './domain/ports/connection-cursor-repository.port';
export { RetryClassifierPort, RetryDeferral } from './domain/ports/retry-classifier.port';
export { AuthFailureClassifierPort } from './domain/ports/auth-failure-classifier.port';
export {
  SyncJobQueuePort,
  EnqueueJobRequest,
  EnqueueJobOptions,
  EnqueueJobOutcome,
} from './application/ports/sync-job-queue.port';
export { SyncLockPort, SyncLockToken } from './application/ports/sync-lock.port';
export { shipmentDispatchLockKey } from './application/services/order-scoped-lock-keys';

// Domain Entities
// NOTE: the entity CLASS is aliased to `SyncJobEntity` because the `SyncJob`
// name is already taken by the persisted-shape TYPE below (`sync-job.types`).
// Consumers wanting the class typically write
// `import { SyncJobEntity as SyncJob } from '@openlinker/core/sync'`
// to keep their local references short. Tracking a follow-up to rename the
// type (`SyncJobRecord` / `SyncJobData`) and drop this alias entirely.
export { SyncJob as SyncJobEntity } from './domain/entities/sync-job.entity';

// Connection Cursor Types
export type {
  ConnectionCursor,
  ConnectionCursorFilters,
  ConnectionCursorPrefixSummary,
  ConnectionCursorPagination,
  PaginatedConnectionCursors,
} from './domain/types/connection-cursor.types';

// Types
export type {
  SyncJob,
  SyncJobRequest,
  SyncJobHandlerResult,
  SyncJobDeadFailure,
  EnqueueJobResult,
  JobType,
  JobStatus,
  JobOutcome,
  JobOutcomeReason,
  SyncJobFilters,
  SyncJobPagination,
  PaginatedSyncJobs,
  SyncJobGroup,
  SyncJobGroupsResult,
  SyncJobGroupFilters,
  ConnectionJobHistoryResult,
  ConnectionJobHistoryFilter,
  ConnectionJobHistoryPage,
  BulkRetryResult,
  PenaltyFreeRequeuePatch,
} from './domain/types/sync-job.types';
export {
  JobTypeValues,
  JobStatusValues,
  JobOutcomeValues,
  JobOutcomeReasonValues,
  ORDER_PLACED_BEFORE_SYNC_START_REASON,
  BULK_RETRY_MAX_BATCH_SIZE,
  ConnectionJobHistoryResultValues,
  ConnectionWideJobTypeValues,
  isConnectionWideJobType,
} from './domain/types/sync-job.types';
export type {
  ConnectionBacklogStatus,
  ConnectionBacklogStats,
  ActiveOrderImport,
  OrderImportStats,
  OrderStartStatus,
  OrderImportFailureCode,
  OrderImportFailureReason,
  OrderImportFailureCodeValues,
  OrderImportStatus,
  ConnectionSyncStatus,
} from './domain/types/connection-sync-status.types';
export {
  ConnectionBacklogStatusValues,
  BACKLOG_OBSERVATION_WINDOW_MS,
  BACKLOG_ALERT_HORIZON_MS,
  BACKLOG_HISTORY_WINDOW_MS,
  BACKLOG_MIN_ALERT_JOBS,
} from './domain/types/connection-sync-status.types';
export {
  classifyConnectionBacklog,
  deriveAlertThresholdJobs,
  deriveBacklogSignal,
  estimateClearanceMs,
  toRatePerHour,
} from './domain/domain-services/connection-backlog.domain-service';
export type { IConnectionSyncStatusService } from './application/services/connection-sync-status.service.interface';
export type { SyncJobLane } from './domain/types/sync-job-lane.types';
export {
  SyncJobLaneValues,
  resolveJobScope,
  isHookScope,
  hookScopeClass,
  HOOK_INVENTORY_SCOPE_SUFFIX,
  HOOK_SYNC_SCOPE_SUFFIX_BY_JOB_TYPE,
  HOOK_SCOPE_SUFFIX,
  HOOK_SYNC_JOB_TYPES,
} from './domain/types/sync-job-lane.types';
export {
  MarketplaceOrdersPollPayloadV1,
  MarketplaceNotificationsDrainPayloadV1,
  MarketplaceOrdersImportPayloadV1,
  MarketplaceOrderSyncPayloadV1,
  MarketplaceOrderFxStampPayloadV1,
  MarketplaceOrderFxStampSweepPayloadV1,
  MarketplaceOfferQuantityUpdatePayloadV1,
  MarketplaceOfferFieldUpdatePayloadV1,
  MarketplaceOffersSyncPayloadV1,
  MarketplaceOfferCreatePayloadV1,
  MarketplaceOfferCreatePayloadV2,
  MarketplaceOfferPollCreationStatusPayloadV1,
  MarketplaceOfferStatusSyncPayloadV1,
  MarketplaceOfferQuantityReconcilePayloadV1,
  MarketplaceOfferRefreshSnapshotPayloadV1,
  MarketplaceOfferStockRestorePayloadV1,
  OrderPaymentWritebackPushPayloadV1,
  MarketplaceOfferPauseStalePayloadV1,
  MarketplaceOfferPauseStaleSweepPayloadV1,
  MarketplaceShipmentStatusSyncPayloadV1,
  MarketplaceShipmentSyncByExternalIdPayloadV1,
  ShippingShipmentNotifyDispatchedPayloadV1,
  ShippingCourierPickupStatusPollPayloadV1,
  MarketplaceFulfillmentStatusSyncPayloadV1,
  MarketplaceSourceFulfillmentStatusSyncPayloadV1,
  OfferDescriptionTone,
} from './domain/types/marketplace-job-payloads.types';
export { OfferDescriptionToneValues } from './domain/types/marketplace-job-payloads.types';
export {
  OFFER_REFRESH_SNAPSHOT_DELAYS_SECONDS,
  OFFER_REFRESH_SNAPSHOT_MAX_ATTEMPTS,
  buildOfferRefreshSnapshotIdempotencyKey,
} from './domain/types/marketplace-job-payloads.types';
export {
  MasterProductSyncByExternalIdPayloadV1,
  MasterInventorySyncByExternalIdPayloadV1,
  MasterInventorySyncBatchPayloadV1,
  MasterInventorySyncAllPayloadV1,
  MasterProductSyncAllPayloadV1,
  MasterProductSyncBatchPayloadV1,
  MasterProductSyncDeltaPayloadV1,
  MasterProductReconcilePayloadV1,
} from './domain/types/master-job-payloads.types';
export type {
  MarketplaceReturnsPollPayloadV1,
  MarketplaceReturnSyncPayloadV1,
  MarketplaceReturnsStatusSyncPayloadV1,
  ReturnsOrphanReconcilePayloadV1,
} from './domain/types/returns-job-payloads.types';
export type {
  InventoryProvenanceBackfillPayloadV1,
  InventorySaleDecrementPayloadV1,
} from './domain/types/inventory-job-payloads.types';
export {
  ShopProductPublishPayloadV1,
  ShopProductPublishPayloadV2,
  ShopProductPublishPayload,
  ShopProductStatusSyncPayloadV1,
} from './domain/types/shop-job-payloads.types';
export type { DestinationTaxonomySyncPayloadV1 } from './domain/types/taxonomy-job-payloads.types';
export type {
  InvoicingIssuePayloadV1,
  InvoicingIssueBuyerV1,
} from './domain/types/invoicing-job-payloads.types';
export type { RegulatoryStatusReconcilePayloadV1 } from './domain/types/invoicing-job-payloads.types';
export type { InvoicingMarketplaceUploadPayloadV1 } from './domain/types/invoicing-job-payloads.types';
export type { FulfillmentWorkDispatchPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentWorkAutoDispatchPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentWorkRoutePayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentWorkTimeoutSweepPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type {
  SalesDocumentBatchRunPayloadV1,
  SalesDocumentRulesReevaluatePayloadV1,
  SalesDocumentBatchTickPayloadV1,
} from './domain/types/sales-document-batch-job-payloads.types';
export type { FulfillmentWorkRelaySweepPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentWorkStatusPollPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentWorkRerouteSweepPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { FulfillmentRoutingReapSweepPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { InventorySaleDecrementReconcileSweepPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export type { OfflineResubmitPayloadV1 } from './domain/types/invoicing-job-payloads.types';
export type { PendingRecoverySweepPayloadV1 } from './domain/types/invoicing-job-payloads.types';
export type { PaymentStatusRefreshByExternalIdPayloadV1 } from './domain/types/invoicing-job-payloads.types';
export type {
  FiscalizationRegisterPayloadV1,
  FiscalizationRegistrationReconcilePayloadV1,
} from './domain/types/fiscalization-job-payloads.types';
export type { OrdersTaxRateBackfillPayloadV1 } from './domain/types/orders-job-payloads.types';
export type { OrdersHoldsReconcilePayloadV1 } from './domain/types/orders-job-payloads.types';
export type { FulfillmentWorkStatusSyncPayloadV1 } from './domain/types/fulfillment-job-payloads.types';
export {
  ANALYTICS_CURRENCY_RECALCULATE_MAX_POLLS,
  ANALYTICS_CURRENCY_RECALCULATE_POLL_DELAY_SECONDS,
  buildAnalyticsCurrencyRecalculateIdempotencyKey,
} from './domain/types/analytics-job-payloads.types';
export type { AnalyticsCurrencyRecalculatePayloadV1 } from './domain/types/analytics-job-payloads.types';

// Exceptions
export { SyncJobExecutionError } from './domain/exceptions/sync-job-execution.error';
export { InvalidSyncJobStateError } from './domain/exceptions/invalid-sync-job-state.error';
export { SyncJobNotFoundError } from './domain/exceptions/sync-job-not-found.error';
export { ContendedWriteError } from './domain/exceptions/contended-write.error';

// Infrastructure exports (for testing/mocking)
export { RedisStreamsJobEnqueueService } from './infrastructure/adapters/redis-streams-job-enqueue.service';
export type { IRetryClassifierRegistry } from './infrastructure/adapters/retry-classifier-registry.service.interface';
export { RetryClassifierRegistryService } from './infrastructure/adapters/retry-classifier-registry.service';
export { AuthFailureClassifierRegistryService } from './infrastructure/adapters/auth-failure-classifier-registry.service';
export { SchedulerTaskRegistryService } from './infrastructure/adapters/scheduler-task-registry.service';

// Scheduler task contract (consumed by integration modules to contribute cron tasks)
export type { SchedulerTaskConfig } from './domain/types/scheduler-task.types';
export {
  SCHEDULED_JOB_TYPES_BY_CAPABILITY,
  jobTypesToDiscardOnCapabilityOff,
} from './domain/types/capability-scheduled-job-types.types';

// Master sweep cursor-key vocabulary (#2258) — value exports: the builders are
// runtime functions called by the worker sweeps (writers) and catalog-trust
// (reader). Single source of truth for the `connection_cursors` key formats.
export type { MasterSweepKind } from './domain/types/master-sweep-cursor.types';
export {
  MasterSweepKindValues,
  masterSweepCursorKey,
  masterSweepCompletedAtCursorKey,
  masterSweepRemainingCountCursorKey,
  masterSweepLockKey,
} from './domain/types/master-sweep-cursor.types';

// Order feed seed marker key (#4228)
export {
  ORDER_FEED_SEEDED_AT_SUFFIX,
  orderFeedSeededAtCursorKey,
} from './domain/types/order-feed-seed-cursor.types';

// Order sync start intent (#4228)
export type {
  OrderSyncStart,
  OrderSyncStartMode,
  OrderSyncStartOrder,
  OrderSyncStartedRecord,
} from './domain/types/order-sync-start.types';
export {
  DEFAULT_ORDER_SYNC_START_MODES,
  ORDER_SYNC_START_CURSOR_KEY,
  ORDER_SYNC_STARTED_CURSOR_KEY,
  ORDERS_PLACED_FROM_CURSOR_KEY,
  describeInvalidOrdersPlacedFrom,
  isPlacedBeforeFloor,
  ordersPlacedFromForStart,
  parseOrdersPlacedFrom,
  parseOrderSyncStarted,
  serializeOrderSyncStarted,
  ORDER_SYNC_START_MAX_AGE_YEARS,
  OrderSyncStartModeValues,
  OrderSyncStartOrderValues,
  describeInvalidOrderSyncStartDate,
  parseOrderSyncStart,
  resolveOrderSyncStartModes,
  serializeOrderSyncStart,
} from './domain/types/order-sync-start.types';

// Cursor overview + guarded rewind (#4023)
export type {
  CursorFamily,
  CursorRewindTarget,
  CursorCatalogueEntry,
} from './domain/types/cursor-key-catalogue.types';
export {
  CursorFamilyValues,
  CursorRewindTargetValues,
  OFFER_QUANTITY_WRITE_MARK_PREFIX,
  resolveCursorCatalogueEntry,
  catalogueWriterJobTypes,
} from './domain/types/cursor-key-catalogue.types';
export type {
  CursorLastRun,
  CursorOverview,
  CursorOverviewConnection,
  CursorOverviewItem,
  CursorWriteMarksSummary,
  CursorRewindInput,
  CursorRewindResult,
} from './domain/types/cursor-overview.types';
export type { CursorRewindRefusal } from './domain/exceptions/cursor-rewind-refused.error';
export {
  CursorRewindRefusedError,
  CursorRewindRefusalValues,
} from './domain/exceptions/cursor-rewind-refused.error';
export type { ICursorOverviewService } from './application/services/cursor-overview.service.interface';

// Application Services (interfaces)
export type { ISyncJobRetryService } from './application/services/sync-job-retry.service.interface';
export type { ISyncJobBulkRetryService } from './application/services/sync-job-bulk-retry.service.interface';
export type { ISyncJobsService } from './application/services/sync-jobs.service.interface';
export type { ScheduleJobInput } from './application/services/sync-jobs.types';
export type { ISyncCursorsService } from './application/services/sync-cursors.service.interface';

// Inbound routing policy (ADR-015) — class is value-exported so the API webhooks
// module can bind it; deps (IIntegrationsService, JobEnqueuePort) resolve there.
export { InboundRoutingPolicyService } from './application/services/inbound-routing-policy.service';
export { buildInboundJobIdempotencyKey } from './application/services/inbound-job-idempotency-key';
export type { IInboundRoutingPolicyService } from './application/interfaces/inbound-routing-policy.service.interface';
export { InboundQueueDrainService } from './application/services/inbound-queue-drain.service';
export type { IInboundQueueDrainService } from './application/interfaces/inbound-queue-drain.service.interface';
export type {
  InboundQueueDrainInput,
  InboundQueueDrainResult,
} from './application/types/inbound-queue-drain.types';
export type {
  RoutingOutcome,
  InboundRouteResolution,
} from './application/types/inbound-routing-policy.types';

// Module and tokens
export { SyncModule } from './sync.module';
export * from './sync.tokens';

// ORM entities are exposed on the host-only `@openlinker/core/sync/orm-entities`
// sub-path (#594). Plugins must not import them from here.
// `ConnectionCursorOrmEntity` has no external consumer and is intentionally not
// promoted to the sub-barrel — add it if/when a test fixture needs it.

export {
  generateOrdersImportNonce,
  buildOrdersImportRequest,
} from './domain/types/orders-import-run.types';
