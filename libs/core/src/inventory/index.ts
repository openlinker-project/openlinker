/**
 * Inventory Module Exports
 *
 * Public API for the inventory module. Exports ports, types, domain entities,
 * and services for use by other modules and adapters.
 *
 * @module libs/core/src/inventory
 */

// Module
export { InventoryModule } from './inventory.module';

// Tokens
export * from './inventory.tokens';

// Ports
export {
  InventoryMasterPort,
  Inventory,
  InventoryAdjustmentResult,
} from './domain/ports/inventory-master.port';
export { InventoryRepositoryPort } from './domain/ports/inventory-repository.port';
export { LocationRepositoryPort } from './domain/ports/location-repository.port';
// `ReservationRepositoryPort` (#2343) is deliberately NOT exported here. A
// `*RepositoryPort` is an intra-context contract — `check-cross-context-imports`
// denies the shape, and rightly: its consumers (#2344's ReservationService,
// #2345's ATP subtraction, #2349's reconciler) all live inside `inventory` and
// import it relatively. Anything outside this context reaches the ledger through
// an `I*Service`, never through the repository.
export {
  ReservationLedgerReaderPort,
  SumReservedInput,
  SumReservedByLocationInput,
  LocatedReservedSum,
  ReservationAtpEffect,
  ReservationAtpEffectValues,
} from './domain/ports/reservation-ledger-reader.port';

// InventoryMasterPort sub-capabilities (#2648, ADR-048 decision 1): optional
// rungs of the master ladder, narrowed off the dispatched adapter with the
// co-located guard. Guard-only - never advertised in a manifest.
export type { BulkInventoryReader } from './domain/ports/capabilities/bulk-inventory-reader.capability';
export { isBulkInventoryReader } from './domain/ports/capabilities/bulk-inventory-reader.capability';
export type { InventoryEventTargetResolver } from './domain/ports/capabilities/inventory-event-target-resolver.capability';
export { isInventoryEventTargetResolver } from './domain/ports/capabilities/inventory-event-target-resolver.capability';

// Domain Entities
export { InventoryItem as InventoryItemEntity } from './domain/entities/inventory-item.entity';
export { InventoryLocation } from './domain/entities/inventory-location.entity';
export { Reservation } from './domain/entities/reservation.entity';
export { ReservationShortfallEpisode } from './domain/entities/reservation-shortfall-episode.entity';
export { InventorySaleDecrement } from './domain/entities/inventory-sale-decrement.entity';
export { InventoryMovement } from './domain/entities/inventory-movement.entity';

// Domain exceptions
export { InventoryReturningUnsupportedError } from './domain/exceptions/inventory-returning-unsupported.error';
export { InventoryRowVanishedError } from './domain/exceptions/inventory-row-vanished.error';
export { InventoryCrossSourcePositionConflictError } from './domain/exceptions/inventory-cross-source-position-conflict.error';
export { DuplicateLocationCodeError } from './domain/exceptions/duplicate-location-code.error';
export { LocationNotFoundException } from './domain/exceptions/location-not-found.exception';
export { LocationInUseError } from './domain/exceptions/location-in-use.error';
export { LocationOwnerConnectionNotFoundError } from './domain/exceptions/location-owner-connection-not-found.error';
export { UnsupportedAvailabilityScopeError } from './domain/exceptions/unsupported-availability-scope.error';
export { InsufficientAvailabilityError } from './domain/exceptions/insufficient-availability.error';
export { ReservationPositionUnavailableError } from './domain/exceptions/reservation-position-unavailable.error';
export { ReservationNotHeldError } from './domain/exceptions/reservation-not-held.error';
export { ReservationLedgerConstraintError } from './domain/exceptions/reservation-ledger-constraint.error';
export {
  AmbiguousReservationPositionError,
  AmbiguousReservationPosition,
} from './domain/exceptions/ambiguous-reservation-position.error';

// Application Services
export { IInventoryService } from './application/services/inventory.service.interface';
export { InventoryService } from './application/services/inventory.service';
export {
  PostSaleInventoryRefreshService,
  buildPostSaleInventoryRefreshKey,
} from './application/services/post-sale-inventory-refresh.service';
export type {
  IPostSaleInventoryRefreshService,
  PostSaleInventoryRefreshInput,
} from './application/services/post-sale-inventory-refresh.service.interface';
export { IInventorySyncService } from './application/services/inventory-sync.service.interface';
export { InventorySyncService } from './application/services/inventory-sync.service';
export {
  IMasterInventorySyncService,
  MasterInventorySyncResult,
  MasterInventoryBatchSyncFailure,
  MasterInventoryBatchSyncResult,
  MasterInventorySyncOptions,
} from './application/services/master-inventory-sync.service.interface';
export { MasterInventorySyncService } from './application/services/master-inventory-sync.service';
export { IInventoryQueryService } from './application/services/inventory-query.service.interface';
export {
  InventoryQueryService,
  MAX_DUPLICATE_POSITION_GROUPS,
  DEFAULT_DUPLICATE_POSITION_GROUPS,
} from './application/services/inventory-query.service';
export {
  IInventoryProvenanceBackfillService,
  InventoryProvenanceBackfillResult,
} from './application/services/inventory-provenance-backfill.service.interface';
export { InventoryProvenanceBackfillService } from './application/services/inventory-provenance-backfill.service';
export { ILocationService } from './application/services/location.service.interface';
export { LocationService } from './application/services/location.service';
export {
  IAvailabilityService,
  GetPromisableQuantitiesInput,
  ApplyPublishControlsInput,
  PublishControlResult,
} from './application/services/availability.service.interface';
export { AvailabilityService } from './application/services/availability.service';
export { IStockSourceService } from './application/services/stock-source.service.interface';
export { StockSourceService } from './application/services/stock-source.service';
export { IReservationService } from './application/services/reservation.service.interface';
export type {
  IMasterAbsorbedReservationService,
  ConsumeAbsorbedHoldsInput,
  ConsumeAbsorbedHoldsResult,
} from './application/services/master-absorbed-reservation.service.interface';
export { MasterAbsorbedReservationService } from './application/services/master-absorbed-reservation.service';
export {
  IReservationExpiryService,
  ExpireReservationsInput,
  ExpireReservationsResult,
} from './application/services/reservation-expiry.service.interface';
export { ReservationExpiryService } from './application/services/reservation-expiry.service';
export {
  ReservationObligationKindValues,
  ReservationObligationKind,
  ObligationVerdictValues,
  ObligationVerdict,
  ObligationReader,
  ObligationReaders,
  foldObligationVerdicts,
  resolveObligation,
} from './domain/types/reservation-obligation.types';
export { ReservationService } from './application/services/reservation.service';
export {
  IReservationShortfallService,
  DetectShortfallsInput,
} from './application/services/reservation-shortfall.service.interface';
export { ReservationShortfallService } from './application/services/reservation-shortfall.service';
export {
  IInventorySaleDecrementService,
  DecrementForWorkInput,
  DecrementForWorkResult,
  SaleDecrementLineInput,
  SaleDecrementLineOutcome,
} from './application/services/inventory-sale-decrement.service.interface';
export {
  BundleStockWriteBackOutcomeValues,
  type BundleStockWriteBackOutcome,
  type BundleStockWriteBackInput,
  type IBundleStockWriteBackService,
} from './application/services/bundle-stock-write-back.service.interface';
export { InventorySaleDecrementService } from './application/services/inventory-sale-decrement.service';
export {
  IInventorySaleReversalService,
  ReverseLineQuantityInput,
  ReverseLineToTargetInput,
  ReverseLineQuantityResult,
  ReverseSaleForOrderResult,
  SaleReversalLineOutcome,
} from './application/services/inventory-sale-reversal.service.interface';
export { InventorySaleReversalService } from './application/services/inventory-sale-reversal.service';
export { IInventoryMovementService } from './application/services/inventory-movement.service.interface';
export { InventoryMovementService } from './application/services/inventory-movement.service';
export { IInventoryCorrectionService } from './application/services/inventory-correction.service.interface';
export { InventoryCorrectionService } from './application/services/inventory-correction.service';
export {
  CorrectionConfirmationRequiredError,
  CorrectionContendedError,
  InventoryCorrectionRefusedError,
  InventoryCorrectionTargetRefusedError,
  InventoryCorrectionVariantNotFoundError,
} from './domain/exceptions/inventory-correction.errors';
export {
  InventoryCorrectionTargetRefusalReasonValues,
  InventoryCorrectionPreconditionReasonValues,
  InventoryCorrectionRefusalReasonValues,
  InventoryCorrectionModeValues,
  INVENTORY_CORRECTION_CONFIRM_ABSOLUTE_UNITS,
  INVENTORY_CORRECTION_CONFIRM_RELATIVE_SHARE,
  requiresLargeChangeConfirmation,
} from './domain/types/inventory-correction.types';
export type {
  CorrectStockInput,
  InventoryCorrectionAdjustmentOutcome,
  InventoryCorrectionMaster,
  InventoryCorrectionMode,
  InventoryCorrectionPreconditionReason,
  InventoryCorrectionRefusalReason,
  InventoryCorrectionResult,
  InventoryCorrectionStatus,
  InventoryCorrectionTarget,
  InventoryCorrectionTargetRefusalReason,
} from './domain/types/inventory-correction.types';

// Application Types
export {
  ReserveOrderLineInput,
  ReserveForOrderInput,
  ReserveForOrderResult,
  CloseForOrderInput,
  CloseForOrderResult,
  NarrowForOrderInput,
  NarrowForOrderResult,
  NarrowOrderLineInput,
  SkippedReservationLine,
  SkippedReservationReason,
  SkippedReservationReasonValues,
} from './application/types/reservation-service.types';
export {
  InventoryItemView,
  InventoryViewProduct,
  PaginatedInventoryView,
} from './application/types/inventory-view.types';

// Types
export {
  InventoryAdjustment,
  InventoryAdjustmentReasonValues,
  InventoryAdjustmentReason,
  InventoryAdjustmentDispositionValues,
  InventoryAdjustmentDisposition,
  InventoryIdempotencySupportValues,
  InventoryIdempotencySupport,
  InventoryAdjustmentOutcome,
  InventoryFilters,
  InventoryPagination,
  PaginatedInventoryItems,
  VariantStockRow,
  VariantAvailability,
  ProductStockAggregate,
  PruneStaleVariantsResult,
  ProvenanceScope,
  ReportedLocationSet,
  DuplicatePositionRow,
  DuplicatePositionGroup,
  DuplicatePositionReport,
  InventoryPositionCandidate,
  InventoryOwnerPosition,
} from './domain/types/inventory.types';
export { LEGACY_SOURCE_CONNECTION_ID } from './domain/types/inventory.types';
export {
  InventoryOwnerBlockReasonValues,
  resolveInventoryPositionOwner,
  type InventoryOwnerBlockReason,
  type InventoryOwnerQuery,
  type InventoryOwnerResolution,
} from './domain/types/inventory-owner.types';
export {
  InventorySaleDecrementStatusValues,
  InventorySaleDecrementStatus,
  InventorySaleDecrementReasonValues,
  InventorySaleDecrementReason,
  SaleDecrementAttention,
  SaleDecrementAttentionRow,
  SaleDecrementOwnerResolution,
  buildSaleDecrementIdempotencyKey,
  buildUnresolvedSaleDecrementKey,
  buildSaleReversalIdempotencyKey,
  buildUnroutedSaleWorkId,
  classifySaleLine,
  type SaleLineClassificationSource,
  isUnroutedSaleWorkId,
  deriveSaleDecrementAttention,
  resolveSaleDecrementOwner,
  saleDecrementPositionLockKey,
  SALE_DECREMENT_POSITION_LOCK_TTL_MS,
} from './domain/types/inventory-sale-decrement.types';
export {
  StockViewPosition,
  StockViewHold,
  STOCK_VIEW_HOLDS_PER_VARIANT,
  VariantStockView,
  GetStockViewInput,
  MAX_STOCK_VIEW_VARIANT_IDS,
} from './domain/types/stock-view.types';
export {
  AvailabilityScope,
  AvailabilityProvenance,
  AvailabilityProvenanceValues,
  PromisableQuantity,
  AtpAnswer,
  AtpAnsweredBy,
  ScopedAtpResult,
  computeAtp,
  applyScopedLedgerSubtraction,
  toPromisableQuantity,
  unknownPromisableQuantity,
} from './domain/types/availability.types';
export {
  ReservationStatusValues,
  ReservationStatus,
  ReservationTerminalStatusValues,
  ReservationTerminalStatus,
  ReservationKey,
  ReservationClaimInput,
  ReservationClaimOutcome,
  ReleaseReservationInput,
  ExtendReservationExpiryInput,
  ReservationPositionUnavailableReasonValues,
  ReservationPositionUnavailableReason,
} from './domain/types/reservation.types';
export {
  ReservationShortfallCloseReasonValues,
  ReservationShortfallCloseReason,
  ShortfallPositionRow,
  ShortfallAttribution,
  OpenShortfallEpisodeInput,
  DetectShortfallsResult,
} from './domain/types/reservation-shortfall.types';
export {
  RESERVATION_TTL_MS_DEFAULT,
  RESERVATION_TTL_MS_MIN,
  RESERVATION_TTL_MS_MAX,
  RESERVATION_TTL_ENV_KEY,
  readReservationTtlMs,
  resolveReservationExpiry,
  RESERVATION_OBLIGATION_MAX_AGE_MS_DEFAULT,
  RESERVATION_OBLIGATION_MAX_AGE_MS_MIN,
  RESERVATION_OBLIGATION_MAX_AGE_MS_MAX,
  RESERVATION_OBLIGATION_MAX_AGE_ENV_KEY,
  readReservationObligationMaxAgeMs,
} from './domain/types/reservation-expiry.types';
export {
  InventoryLocationKindValues,
  InventoryLocationKind,
  InventoryLocationStatusValues,
  InventoryLocationStatus,
  CreateInventoryLocationInput,
  UpdateInventoryLocationInput,
  InventoryLocationFilters,
  InventoryLocationPagination,
  PaginatedInventoryLocations,
} from './domain/types/location.types';
export { BOOTSTRAP_LOCATION_SPECS } from './domain/types/location-bootstrap.types';
export type { LocationBootstrapResult } from './domain/types/location-bootstrap.types';

export {
  InventoryMovementReasonValues,
  InventoryMovementReason,
  InventoryMovementStatusValues,
  InventoryMovementStatus,
  InventoryMovementSourceKindValues,
  InventoryMovementSourceKind,
  InventoryMovementOperatorReasonValues,
  InventoryMovementOperatorReason,
  InventoryHistoryKindValues,
  InventoryHistoryKind,
  InventoryHistoryKindFilterValues,
  InventoryHistoryKindFilter,
  InventoryMovementAttribution,
  InventoryMovementAttachment,
  InventoryMovementContext,
  InventoryMovementFilters,
  InventoryMovementPagination,
  InventoryHistoryRow,
  PaginatedInventoryHistory,
  AppendInventoryMovementInput,
  InsertPendingInventoryMovementInput,
  SettleInventoryMovementInput,
  isInventoryMovementAttachment,
  INVENTORY_MOVEMENT_RETENTION_DAYS_DEFAULT,
} from './domain/types/inventory-movement.types';

// What OpenLinker sent each channel (#4062)
export {
  ChannelQuantityPushOutcomeValues,
  ChannelQuantityPushOutcome,
  ChannelQuantityPush,
  AppendChannelQuantityPushInput,
  LastChannelQuantityPush,
} from './domain/types/channel-quantity-push.types';

// Offer quantity write-order guard (#2617)
export {
  OFFER_QUANTITY_WRITE_LOCK_TTL_MS,
  isWritableQuantityObservation,
  offerQuantityObservationCursorKey,
  offerQuantityWriteLockKey,
} from './domain/types/offer-quantity-write-order.types';

// ORM entities are exposed on the host-only `@openlinker/core/inventory/orm-entities`
// sub-path (#594). Plugins must not import them from here.



