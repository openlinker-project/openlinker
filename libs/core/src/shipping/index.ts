/**
 * Shipping — Public Barrel
 *
 * Pure contracts plus the NestJS wiring module. Anything exported here is
 * part of the cross-context surface plugins and apps can value-import
 * from `@openlinker/core/shipping`.
 *
 * @module libs/core/src/shipping
 */

// Module
export { ShippingModule } from './shipping.module';

// Tokens
export * from './shipping.tokens';

// Domain types
export {
  ShipmentStatusValues,
  SHIPMENT_STATUS,
  TerminalShipmentStatusValues,
} from './domain/types/shipment-status.types';
// "The goods left the building" (#2347). On the barrel since #2418, whose
// reopen refusal (spec D19) asks the identical question of the identical set —
// a box that has gone cannot be reopened in software. Shared rather than
// restated: a second departure vocabulary is how the two answers start to
// disagree about a parcel somebody is holding.
export { ReservationConsumeCandidateStatusValues } from './domain/types/shipment-status.types';
export type {
  ReservationConsumeCandidateStatus,
  ShipmentStatus,
  TerminalShipmentStatus,
} from './domain/types/shipment-status.types';

export type { ShipmentCancellationResult } from './domain/types/shipment-cancellation.types';
export { ShipmentDirectionValues } from './domain/types/shipment-direction.types';
export type { ShipmentDirection } from './domain/types/shipment-direction.types';
export {
  ShipmentLabelReasonValues,
  isShipmentLabelReason,
  relaysToParticipants,
  countsForOrder,
} from './domain/types/shipment-label-reason.types';
export type { ShipmentLabelReason } from './domain/types/shipment-label-reason.types';

// #4465 - the per-shop moment a sales channel is told the parcel shipped.
// Exported so the API and other contexts name the key rather than spelling it.
export {
  SHIPPING_CONFIG_KEY,
  TRACKING_NOTICE_MOMENT_CONFIG_KEY,
  TrackingNoticeMomentValues,
  readTrackingNoticeMoment,
} from './domain/types/dispatch-notification.types';
export type { TrackingNoticeMoment } from './domain/types/dispatch-notification.types';
// #2073 — the waybill-relay failure vocabulary and its two pure rules. The
// threshold constants are deliberately NOT exported: only
// `resolveWaybillRelayAlertThreshold` may produce the number a caller compares
// against, so a second call site cannot reopen the reported-vs-enforced gap.
export {
  WaybillRelayFailureReasonValues,
  readWaybillRelayFailureReason,
  resolveWaybillRelayAlertThreshold,
  isWaybillRelayStuck,
} from './domain/types/waybill-relay-failure.types';
export type {
  WaybillRelayFailureReason,
  WaybillRelayFailure,
  RecordWaybillRelayFailureInput,
} from './domain/types/waybill-relay-failure.types';
// #3506 (G02-7) — the delivered-relay bookkeeping `Shipment.deliveredRelay`
// carries. The re-drive bounds stay private to the status-sync service.
export { NO_DELIVERED_RELAY_STATE } from './domain/types/delivered-relay.types';
export type {
  DeliveredRelayState,
  FindDeliveredRelayPendingOptions,
} from './domain/types/delivered-relay.types';

export { ShippingMethodValues, SHIPPING_METHOD } from './domain/types/shipping-method.types';
export type { ShippingMethod } from './domain/types/shipping-method.types';
export { DeliveryIntentValues, DELIVERY_INTENT } from './domain/types/delivery-intent.types';
export type { DeliveryIntent } from './domain/types/delivery-intent.types';

export {
  PickupPointStatusValues,
  PICKUP_POINT_STATUS,
  PickupPointDayValues,
  PICKUP_POINT_DAY,
  PickupPointTypeValues,
  PICKUP_POINT_TYPE,
} from './domain/types/pickup-point.types';
export type {
  PickupPoint,
  PickupPointAddress,
  PickupPointStatus,
  PickupPointDay,
  PickupPointDayHours,
  PickupPointOpeningHours,
  PickupPointType,
  FindPickupPointsQuery,
} from './domain/types/pickup-point.types';

export type {
  GenerateLabelCommand,
  GenerateLabelResult,
} from './domain/types/generate-label.types';

export type {
  ShipmentRecipient,
  ShipmentAddress,
} from './domain/types/shipment-recipient.types';
export type {
  ShipmentParcel,
  ShipmentDimensions,
} from './domain/types/shipment-parcel.types';
export type { ShipmentParcelRecord } from './domain/types/shipment-parcel-record.types';
export type { ShipmentCod } from './domain/types/shipment-cod.types';
export type { ShipmentInsuredValue } from './domain/types/shipment-insured-value.types';

// Auto-dispatch parcel derivation (#3340, closing #2729) — pure functions the
// `fulfillment.work.autoDispatch` worker handler composes with a variant
// weight lookup and an order read. Exported at the barrel because a host app
// cannot reach a deep `libs/core/src/shipping/domain/*` path (#591).
export {
  AutoDispatchRefusalReasonValues,
  resolveAutoDispatchDeliveryIntent,
  resolveAutoDispatchParcel,
  resolveAutoDispatchRecipient,
  resolveOrderDispatchTarget,
  mergeAutoDispatchParcelOptions,
  findMissingParcelRequirement,
  planAutoDispatch,
  planAutoDispatchParcel,
  planAutoDispatchTarget,
  checkAutoDispatchParcelRequirements,
  classifyAutoDispatchJob,
  AutoDispatchRefusalBucketValues,
  AUTO_DISPATCH_OUTCOME_REASONS,
} from './domain/auto-dispatch';
export type {
  AutoDispatchPlan,
  AutoDispatchPlanConfig,
  AutoDispatchTargetPlan,
  AutoDispatchRefusalBucket,
  AutoDispatchRefusalCode,
  AutoDispatchOutcomeReason,
  AutoDispatchRefusalReason,
  AutoDispatchWorkLine,
  OrderDispatchTarget,
  AutoDispatchParcelProfile,
  AutoDispatchParcelOptions,
} from './domain/auto-dispatch';
export { resolveCarrierMethod } from './domain/delivery-intent-resolution';

export type { TrackingSnapshot, KnownCarrier, TrackingException } from './domain/types/tracking-snapshot.types';
export {
  KnownCarrierValues,
  TrackingExceptionValues,
  TRACKING_EXCEPTION_CODE_PREFIX,
  trackingExceptionProviderCode,
} from './domain/types/tracking-snapshot.types';
export type { KnownProviderRejectionCode } from './domain/types/shipping-provider-rejection.types';
export { KnownProviderRejectionCodeValues } from './domain/types/shipping-provider-rejection.types';
export type { RetryabilityClass } from './domain/types/shipping-provider-rejection.types';
export { RETRYABILITY_CLASS_VALUES } from './domain/types/shipping-provider-rejection.types';
export { carrierRefusalText, toParcelFacts } from './domain/parcel-facts';
export { deriveRetryabilityClass } from './domain/provider-code-retryability';

export type {
  CreateShipmentInput,
  UpdateShipmentInput,
} from './domain/types/shipment.types';

export { ShipmentViewValues } from './domain/types/shipment-query.types';
export type {
  ShipmentView,
  ShipmentFilters,
  ShipmentPagination,
  PaginatedShipments,
  ShipmentFailedCauseGroup,
  ShipmentSummary,
  ShipmentSummaryOptions,
} from './domain/types/shipment-query.types';
export { groupFailedShipmentCauses } from './domain/failed-shipment-causes';

// Domain entity
export { Shipment } from './domain/entities/shipment.entity';

// Ports
export type { ShippingProviderManagerPort } from './domain/ports/shipping-provider-manager.port';
export type { ShipmentRepositoryPort } from './domain/ports/shipment-repository.port';
export type { PickupPointCachePort } from './domain/ports/pickup-point-cache.port';
export type { PickupPointSearchCachePort } from './domain/ports/pickup-point-search-cache.port';
export type { PickupPointQueryStatsPort } from './domain/ports/pickup-point-query-stats.port';

// Sub-capabilities (#763 — sub-port + co-located type guard pattern per
// engineering-standards §"Port sub-capabilities").
export type { ShipmentCanceller } from './domain/ports/capabilities/shipment-canceller.capability';
export { isShipmentCanceller } from './domain/ports/capabilities/shipment-canceller.capability';
export { isReturnLabelIssuer } from './domain/ports/capabilities/return-label-issuer.capability';
export type { ReturnLabelIssuer } from './domain/ports/capabilities/return-label-issuer.capability';
export type {
  ParcelRequirements,
  ParcelRequirementsReader,
} from './domain/ports/capabilities/parcel-requirements-reader.capability';
export type { WriteOutcomeUnknown } from './domain/types/write-outcome-unknown.types';
export {
  WRITE_OUTCOME_UNKNOWN_PROVIDER_CODE,
  isWriteOutcomeUnknown,
} from './domain/types/write-outcome-unknown.types';
export { isParcelRequirementsReader } from './domain/ports/capabilities/parcel-requirements-reader.capability';
export type { PickupPointFinder } from './domain/ports/capabilities/pickup-point-finder.capability';
export { isPickupPointFinder } from './domain/ports/capabilities/pickup-point-finder.capability';
export type { LabelDocumentReader } from './domain/ports/capabilities/label-document-reader.capability';
export { isLabelDocumentReader } from './domain/ports/capabilities/label-document-reader.capability';
export type { DispatchProtocolReader } from './domain/ports/capabilities/dispatch-protocol-reader.capability';
export {
  expectsDispatchProtocol,
  generateDispatchProtocols,
  isDispatchProtocolReader,
} from './domain/ports/capabilities/dispatch-protocol-reader.capability';
export type { ShipmentReferenceReconciler } from './domain/ports/capabilities/shipment-reference-reconciler.capability';
export { isShipmentReferenceReconciler } from './domain/ports/capabilities/shipment-reference-reconciler.capability';
export type { ShippingServiceCatalogReader } from './domain/ports/capabilities/shipping-service-catalog-reader.capability';
export { isShippingServiceCatalogReader } from './domain/ports/capabilities/shipping-service-catalog-reader.capability';
export type { ShippingServiceOption } from './domain/types/shipping-service.types';
export type { ReconciledShipment } from './domain/types/reconciled-shipment.types';
export type { LabelDocument, ProtocolDocument } from './domain/types/label-document.types';

// `FulfillmentStatusReader` (#834) lives in `@openlinker/core/orders`
// alongside `OrderFulfillmentUpdater` (#858) — both are sub-capabilities of
// `OrderProcessorManagerPort` and follow the same placement convention.
// The shipping context's `FulfillmentStatusSyncService` consumes it and
// projects the OMP's view onto the shipping-owned `ShipmentStatus`.

// Domain exceptions
export { ShipmentNotFoundException } from './domain/exceptions/shipment-not-found.exception';
export { UndispatchableResolutionException } from './domain/exceptions/undispatchable-resolution.exception';
export { OrderNotDispatchablePaymentStatusException } from './domain/exceptions/order-not-dispatchable-payment-status.exception';
export { OrderNotDispatchableHeldException } from './domain/exceptions/order-not-dispatchable-held.exception';
export { FulfillmentWorkDispatchConflictException } from './domain/exceptions/fulfillment-work-dispatch-conflict.exception';
export { LabelPurchaseUnsettledException } from './domain/exceptions/label-purchase-unsettled.exception';
export { ShipmentNotCancellableException } from './domain/exceptions/shipment-not-cancellable.exception';
export { ShipmentCancellationNotSupportedException } from './domain/exceptions/shipment-cancellation-not-supported.exception';
export { ReturnLabelUnsupportedException } from './domain/exceptions/return-label-unsupported.exception';
export { PickupPointFinderNotSupportedException } from './domain/exceptions/pickup-point-finder-not-supported.exception';
export {
  REJECTED_PROVIDER_SHIPMENT_IDS,
  PICKUP_ALREADY_BOOKED_CODE,
  rejectedProviderShipmentIdsOf,
  ShippingProviderRejectionException,
} from './domain/exceptions/shipping-provider-rejection.exception';
export { ShippingProviderAuthException } from './domain/exceptions/shipping-provider-auth.exception';
export { LabelDocumentNotSupportedException } from './domain/exceptions/label-document-not-supported.exception';
export { LabelNotAvailableException } from './domain/exceptions/label-not-available.exception';
export { LabelNotReadyException } from './domain/exceptions/label-not-ready.exception';
export { DispatchProtocolNotSupportedException } from './domain/exceptions/dispatch-protocol-not-supported.exception';
export { DispatchProtocolNotReadyException } from './domain/exceptions/dispatch-protocol-not-ready.exception';
export type { DropOffMethodsReader } from './domain/ports/capabilities/drop-off-methods.capability';
export { dropOffShippingMethodsOf } from './domain/ports/capabilities/drop-off-methods.capability';
export { InvalidProtocolBatchException } from './domain/exceptions/invalid-protocol-batch.exception';
export { CourierHandoverProtocolNotFoundException } from './domain/exceptions/courier-handover-protocol-not-found.exception';
export { CourierHandover, HandoverProtocolIssueValues, HandoverSourceValues } from './domain/entities/courier-handover.entity';
export type { HandoverProtocolIssue, HandoverProtocolPart, HandoverSource } from './domain/entities/courier-handover.entity';
export { CourierPickup } from './domain/entities/courier-pickup.entity';
export {
  CourierPickupNotFoundException,
  InvalidPickupBatchException,
  PickupCancellationNotSupportedException,
  PickupRetryNotSafeException,
  PickupSchedulingNotSupportedException,
  ShipmentAlreadyInPickupException,
} from './domain/exceptions/courier-pickup.exceptions';
export {
  ActiveCourierPickupStatusValues,
  COURIER_PICKUP_POLL_DELAYS_SECONDS,
  COURIER_PICKUP_STATUS,
  CourierPickupStatusValues,
  MAX_PICKUP_PARCELS,
  type BookPickupInput,
  type CourierPickupStatus,
  type ListPickupWindowsInput,
  type PickupAddress,
  type PickupBookingSnapshot,
  type PickupContact,
  type PickupContactFields,
  type PickupParcelSummary,
  type PickupProviderRef,
  type PickupWindow,
  type PickupWindowsAnswer,
} from './domain/types/courier-pickup.types';
export {
  isBookingIdempotent,
  isPickupScheduler,
  pickupAddressOf,
  pickupContactFieldsOf,
  type PickupScheduler,
} from './domain/ports/capabilities/pickup-scheduler.capability';
export {
  acceptsDayOnlyPickup,
  isPickupWindowProposer,
  type PickupWindowProposer,
} from './domain/ports/capabilities/pickup-window-proposer.capability';
export {
  cancelsConfirmedPickup,
  isPickupCanceller,
  type PickupCanceller,
} from './domain/ports/capabilities/pickup-canceller.capability';
export type {
  BookCourierPickupInput,
  ICourierPickupService,
  PickupBatchInput,
  PickupCapabilities,
} from './application/interfaces/courier-pickup.service.interface';
export {
  HandoverShipmentOutcomeValues,
  type HandoverShipmentOutcome,
  type HandoverShipmentResult,
  type HandoverParcel,
} from './domain/types/courier-handover.types';
export type {
  CourierHandoverInput,
  CourierHandoverResult,
  ICourierHandoverService,
  ListedCourierHandover,
} from './application/interfaces/courier-handover.service.interface';
export { ShipmentDispatchContendedException } from './domain/exceptions/shipment-dispatch-contended.exception';
export {
  AdditionalLabelRefusedException,
  AdditionalLabelRefusalValues,
} from './domain/exceptions/additional-label-refused.exception';
export type { AdditionalLabelRefusal } from './domain/exceptions/additional-label-refused.exception';
export { ReplacementCancelFailedException } from './domain/exceptions/replacement-cancel-failed.exception';

// Application — dispatch seam (#835). Interface + types only; the service
// class is injected via SHIPMENT_DISPATCH_SERVICE_TOKEN (exported above via
// `export * from './shipping.tokens'`), never value-imported.
export type { IShipmentDispatchService } from './application/interfaces/shipment-dispatch.service.interface';
export type { IReturnLabelService, IssueReturnLabelInput } from './application/interfaces/return-label.service.interface';
export type {
  ShipmentDispatchInput,
  AdditionalLabelRequest,
  ShipmentDispatchResult,
} from './application/types/shipment-dispatch.types';

// Application — bulk-dispatch + handover-protocol seam (#964, ADR-019).
// Interface + types only; the service is injected via
// BULK_SHIPMENT_DISPATCH_SERVICE_TOKEN.
export type { IBulkShipmentDispatchService } from './application/interfaces/bulk-shipment-dispatch.service.interface';
export type {
  BulkShipmentDispatchInput,
  BulkShipmentDispatchItem,
  BulkShipmentDispatchResult,
  PerOrderDispatchResult,
} from './application/types/bulk-shipment-dispatch.types';

// Application — read + cancel seams (#846). Interfaces only; services are
// injected via SHIPMENT_QUERY_SERVICE_TOKEN / SHIPMENT_CANCELLATION_SERVICE_TOKEN.
export type { IShipmentQueryService } from './application/interfaces/shipment-query.service.interface';
export type { IShipmentCancellationService } from './application/interfaces/shipment-cancellation.service.interface';

// Application — label-document fetch seam (#884). Interface only; the service
// is injected via SHIPMENT_LABEL_SERVICE_TOKEN.
export type { IShipmentLabelService } from './application/interfaces/shipment-label.service.interface';

// Application — reservation-consume sweep seam (#2347). Interface + I/O types
// only; the service is injected via SHIPMENT_RESERVATION_CONSUME_SERVICE_TOKEN.
export type {
  IShipmentReservationConsumeService,
  ConsumeShipmentReservationsInput,
  ConsumeShipmentReservationsResult,
} from './application/services/shipment-reservation-consume.service.interface';

// Application — pickup-point lookup seam (#766). Interface only; the service is
// injected via PICKUP_POINT_LOOKUP_SERVICE_TOKEN.
export type { IPickupPointLookupService } from './application/interfaces/pickup-point-lookup.service.interface';

// Application — pickup-point background-refresh seam (#849). Interface + result
// type only; the service is injected via PICKUP_POINT_REFRESH_SERVICE_TOKEN.
export type { IPickupPointRefreshService } from './application/interfaces/pickup-point-refresh.service.interface';
export type { PickupPointRefreshResult } from './application/types/pickup-point-refresh.types';

// Application — dispatch-notify seam (#837). Interface + result types only; the
// service is injected via SHIPMENT_DISPATCH_NOTIFICATION_SERVICE_TOKEN.
export type { IShipmentDispatchNotificationService } from './application/interfaces/shipment-dispatch-notification.service.interface';
export type {
  ShipmentDispatchNotificationInput,
  ShipmentDispatchNotificationResult,
} from './application/types/shipment-dispatch-notification.types';

// Application — shipment-status-sync seam (#838). Interface + result types only; the
// service is injected via SHIPMENT_STATUS_SYNC_SERVICE_TOKEN. The cursor-based
// worker handler drives it the same way OfferStatusSync (#816) drives its service.
export type { IShipmentStatusSyncService } from './application/interfaces/shipment-status-sync.service.interface';

// Application - operator retry of a waybill relay that did not land (#4464).
// Interface + result types only; injected via WAYBILL_RELAY_RETRY_SERVICE_TOKEN.
export type { IWaybillRelayRetryService } from './application/interfaces/waybill-relay-retry.service.interface';
export {
  WaybillRelayRetryPathValues,
  type WaybillRelayRetryPath,
  type WaybillRelayRetryResult,
} from './application/types/waybill-relay-retry.types';
export type {
  ShipmentStatusSyncOptions,
  ShipmentStatusSyncResult,
} from './application/types/shipment-status-sync.types';

// Application — branch-1 fulfillment-status-sync seam (#834). Interface +
// result types only; the service is injected via
// FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN. Sister-service to
// ShipmentStatusSyncService; disjoint by branch (branch-1 vs branches 2/3).
export type { IFulfillmentStatusSyncService } from './application/interfaces/fulfillment-status-sync.service.interface';
export type {
  FulfillmentStatusSyncOptions,
  FulfillmentStatusSyncResult,
} from './application/types/fulfillment-status-sync.types';
export { DEFAULT_UPDATED_SINCE_DAYS } from './application/types/fulfillment-status-sync.types';

// Application - source-side fulfilment read-back (ADR-012 amendment). The
// source-side twin of the seam above: one page of an order SOURCE's own view of
// its orders' fulfilment, recorded as source-observed branch-1 rows. Interface +
// result types only; the service is injected via
// SOURCE_FULFILLMENT_STATUS_SYNC_SERVICE_TOKEN.
export type { ISourceFulfillmentStatusSyncService } from './application/interfaces/source-fulfillment-status-sync.service.interface';
export type {
  SourceFulfillmentStatusSyncOptions,
  SourceFulfillmentStatusSyncResult,
} from './application/types/source-fulfillment-status-sync.types';

// Application — shipment-first dispatch routing for a fulfilment work (#3506,
// G02-4). Interface + outcome types only; the service is injected via
// FULFILLMENT_WORK_DISPATCH_ROUTER_SERVICE_TOKEN by the API's parcel-closure
// notifier and the worker's `fulfillment.work.relaySweep` handler.
export type { IFulfillmentWorkDispatchRouterService } from './application/interfaces/fulfillment-work-dispatch-router.service.interface';
export type {
  WorkDispatchRouteOutcome,
  WorkDispatchRouteStatus,
} from './application/types/fulfillment-work-dispatch-router.types';

// Domain + application — line-grain shipment read model (#2727,
// `DECISION-oms-fulfilment-grain` option C). Contracts and the pure capacity
// rule only; the service is injected via SHIPMENT_LINE_SERVICE_TOKEN and the
// repository via SHIPMENT_LINE_REPOSITORY_TOKEN (both exported above by
// `export * from './shipping.tokens'`).
//
// The ORM entities are deliberately NOT here: they are TypeORM-decorated
// infrastructure, private to `ShippingModule` per engineering-standards
// §"ORM ↔ Domain Mapping".
export { ShipmentLineActKindValues } from './domain/types/shipment-line.types';
export type {
  ShipmentLine,
  ShipmentLineAct,
  ShipmentLineActKind,
  ShipmentLineCapacityInput,
  FulfillmentQuantityCoverage,
} from './domain/types/shipment-line.types';
export {
  checkShipmentLineCapacity,
  netShippedQuantity,
} from './domain/types/shipment-line.types';
export type {
  ShipmentLineRepositoryPort,
  UpsertShipmentLineInput,
  RecordShipmentLineActInput,
  OrderLineQuantities,
} from './domain/ports/shipment-line-repository.port';
export type { IShipmentLineService } from './application/interfaces/shipment-line.service.interface';
