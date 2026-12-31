/**
 * Orders Module Exports
 *
 * Public API for the orders module. Exports ports, types, and domain entities
 * for use by other modules and adapters.
 *
 * @module libs/core/src/orders
 */

// Ports
export { OrderSourcePort } from './domain/ports/order-source.port';
export { OrderProcessorManagerPort } from './domain/ports/order-processor-manager.port';

// Sub-capabilities (#472): optional capabilities extracted into distinct
// interfaces + co-located type guards. Mirrors the pattern established by the
// OfferManagerPort sub-capabilities in @openlinker/core/listings.
export type { DestinationOptionsReader } from './domain/ports/capabilities/destination-options-reader.capability';
export { isDestinationOptionsReader } from './domain/ports/capabilities/destination-options-reader.capability';
export type { SourceOptionsReader } from './domain/ports/capabilities/source-options-reader.capability';
export { isSourceOptionsReader } from './domain/ports/capabilities/source-options-reader.capability';
export type { NativeOrderStatusReader } from './domain/ports/capabilities/native-order-status-reader.capability';
export { isNativeOrderStatusReader } from './domain/ports/capabilities/native-order-status-reader.capability';
export type { PlatformPaymentMethodClassifier } from './domain/ports/capabilities/platform-payment-method-classifier.capability';
export { isPlatformPaymentMethodClassifier } from './domain/ports/capabilities/platform-payment-method-classifier.capability';
// Destination post-create fulfillment update (#858). Retained for order
// provisioning (OL driving an order it created), outside the relay path;
// the source-side dispatch notify folded into OrderStatusWriteback (#1168).
export type { OrderFulfillmentUpdater } from './domain/ports/capabilities/order-fulfillment-updater.capability';
export { isOrderFulfillmentUpdater } from './domain/ports/capabilities/order-fulfillment-updater.capability';
export type { OrderCreateStockEffect } from './domain/ports/capabilities/order-create-stock-effect.capability';
export {
  isOrderCreateStockEffect,
  lowersStockOnOrderCreate,
} from './domain/ports/capabilities/order-create-stock-effect.capability';
// Contact write-back for an order the destination already holds (#3814 review):
// asked on the create-skip path only, best-effort.
export type { OrderContactRefresher } from './domain/ports/capabilities/order-contact-refresher.capability';
export { isOrderContactRefresher } from './domain/ports/capabilities/order-contact-refresher.capability';
// Delivery-point edit of an order the destination already holds (#4195): asked
// on the create-skip path when the source changed the locker or shipping method.
export type { OrderDeliveryUpdater } from './domain/ports/capabilities/order-delivery-updater.capability';
export { isOrderDeliveryUpdater } from './domain/ports/capabilities/order-delivery-updater.capability';
export type {
  OrderDeliveryRefusalReason,
  OrderDeliveryUpdateOutcome,
  OrderDeliveryUpdateReport,
  OrderDeliveryUpdateResult,
} from './domain/types/order-delivery-update.types';
export {
  OrderDeliveryRefusalReasonValues,
  OrderDeliveryUpdateOutcomeValues,
  computeDeliveryFingerprint,
  isOrderDeliveryRefusalReason,
  isOrderDeliveryUpdateOutcome,
} from './domain/types/order-delivery-update.types';
// Read-back counterpart to OrderFulfillmentUpdater (#834): branch-1
// shipment-status projection from the OMP's view.
export type { FulfillmentStatusReader } from './domain/ports/capabilities/fulfillment-status-reader.capability';
export { isFulfillmentStatusReader } from './domain/ports/capabilities/fulfillment-status-reader.capability';
// Order status writeback (#1157 / ADR-027): the single platform-neutral,
// role-agnostic writeback contract the lifecycle relay dispatches through.
// Collapses the writeback role of OrderDispatchNotifier + OrderFulfillmentUpdater
// (event-as-data); per-participant support reported via OrderWritebackResult.
export type { OrderStatusWriteback } from './domain/ports/capabilities/order-status-writeback.capability';
export { isOrderStatusWriteback } from './domain/ports/capabilities/order-status-writeback.capability';
export type {
  OrderLifecycleEvent,
  OrderLifecycleEventType,
  OrderWritebackOutcome,
  OrderWritebackResult,
  OrderWritebackScope,
  OrderWritebackWarning,
} from './domain/types/order-lifecycle-event.types';
export {
  OrderLifecycleEventTypeValues,
  OrderWritebackOutcomeValues,
  OrderWritebackScopeValues,
  OrderWritebackWarningValues,
} from './domain/types/order-lifecycle-event.types';

// Billing-document uploader (#3549): attaches an issued sales document to the
// marketplace order it came from. Advertised-without-dispatch, like its sibling
// above - narrow the dispatched OrderSource adapter with the guard.
export type { OrderBillingDocumentUploader } from './domain/ports/capabilities/order-billing-document-uploader.capability';
export { isOrderBillingDocumentUploader } from './domain/ports/capabilities/order-billing-document-uploader.capability';
// Its link sibling: a marketplace that shows the buyer a link to the document.
export type { OrderBillingDocumentLinker } from './domain/ports/capabilities/order-billing-document-linker.capability';
export { isOrderBillingDocumentLinker } from './domain/ports/capabilities/order-billing-document-linker.capability';
export type {
  AttachBillingDocumentLinkInput,
  BillingDocumentUploadOutcome,
  UploadBillingDocumentInput,
  UploadBillingDocumentResult,
} from './domain/types/order-billing-document.types';
export {
  BillingDocumentUploadOutcomeValues,
  isShareableBillingDocumentUrl,
} from './domain/types/order-billing-document.types';

// Return source reader (#2329 / ADR-060): the returns half of OrderSource.
// Advertised-without-dispatch — narrow the dispatched OrderSource adapter with
// the guard; never getCapabilityAdapter('ReturnSourceReader').
export type { OrderFulfillmentReadback } from './domain/ports/capabilities/order-fulfillment-readback.capability';
export { isOrderFulfillmentReadback } from './domain/ports/capabilities/order-fulfillment-readback.capability';
export type {
  SourceFulfillmentReadback,
  SourceFulfillmentReadbackOutcome,
  SourceFulfillmentWaybill,
} from './domain/types/source-fulfillment-readback.types';
export {
  SourceFulfillmentReadbackOutcomeValues,
  unavailableSourceFulfillmentReadback,
  unsupportedSourceFulfillmentReadback,
} from './domain/types/source-fulfillment-readback.types';
export type { OrderFeedBootstrap } from './domain/ports/capabilities/order-feed-bootstrap.capability';
export { isOrderFeedBootstrap } from './domain/ports/capabilities/order-feed-bootstrap.capability';
export type { OrderFeedDateBootstrap } from './domain/ports/capabilities/order-feed-date-bootstrap.capability';
export { isOrderFeedDateBootstrap } from './domain/ports/capabilities/order-feed-date-bootstrap.capability';
export type {
  OrderImportDirection,
  OrderWindowInput,
  OrderWindowPage,
  OrderWindowReader,
} from './domain/ports/capabilities/order-window-reader.capability';
export {
  OrderImportDirectionValues,
  isOrderWindowReader,
} from './domain/ports/capabilities/order-window-reader.capability';
export type { OrderReferenceResolver } from './domain/ports/capabilities/order-reference-resolver.capability';
export { isOrderReferenceResolver } from './domain/ports/capabilities/order-reference-resolver.capability';
export type { ReturnSourceReader } from './domain/ports/capabilities/return-source-reader.capability';
export { isReturnSourceReader } from './domain/ports/capabilities/return-source-reader.capability';
export type { EmbeddedReturnsReader } from './domain/ports/capabilities/embedded-returns-reader.capability';
export { isEmbeddedReturnsReader } from './domain/ports/capabilities/embedded-returns-reader.capability';
// The one return WRITE (#2333, ADR-060/ADR-044) — a capability of its own, NOT a
// method on the read-only `ReturnSourceReader`. See the capability's docblock.
export type { ReturnDecliner } from './domain/ports/capabilities/return-decliner.capability';
export { isReturnDecliner } from './domain/ports/capabilities/return-decliner.capability';
export type {
  CommissionRefundClaimCommand,
  CommissionRefundClaimOutcome,
  CommissionRefundClaimResult,
  CommissionRefundClaimer,
} from './domain/ports/capabilities/commission-refund-claimer.capability';
export {
  CommissionRefundClaimOutcomeValues,
  isCommissionRefundClaimer,
} from './domain/ports/capabilities/commission-refund-claimer.capability';
export type {
  ComplaintDecisionCommand,
  ComplaintItemReturnCommand,
  ComplaintResponder,
} from './domain/ports/capabilities/complaint-responder.capability';
export { isComplaintResponder } from './domain/ports/capabilities/complaint-responder.capability';
export type { ReturnAuthorizer } from './domain/ports/capabilities/return-authorizer.capability';
export { isReturnAuthorizer } from './domain/ports/capabilities/return-authorizer.capability';
// Buyer messaging (#3608, epic #3521) - advertised-without-dispatch; narrow the
// dispatched OrderSource adapter with these guards.
export type {
  BuyerMessageSender,
  BuyerMessagesElsewhere,
  BuyerReturnCommentReader,
  BuyerThreadReader,
  OrderCustomerNoteWriter,
  OrderMessageTypeSender,
} from './domain/ports/capabilities/buyer-messaging.capability';
export {
  isBuyerMessageSender,
  isBuyerReturnCommentReader,
  isBuyerThreadReader,
  isOrderCustomerNoteWriter,
  isOrderMessageTypeSender,
  readBuyerMessagesPanelName,
} from './domain/ports/capabilities/buyer-messaging.capability';

// The refund WRITE (#2371, ADR-056). Undeclared in every manifest: an adapter has
// it only on a connection whose operator turned it on. See the capability's docblock.
export type { RefundExecutor } from './domain/ports/capabilities/refund-executor.capability';
export { isRefundExecutor } from './domain/ports/capabilities/refund-executor.capability';
export type {
  FulfillmentStatus,
  FulfillmentStatusSnapshot,
} from './domain/types/fulfillment-status-snapshot.types';
export {
  FulfillmentStatusValues,
  FULFILLMENT_STATUS,
} from './domain/types/fulfillment-status-snapshot.types';
export type { DispatchCarrierHint } from './domain/types/dispatch-carrier-hint.types';
export type { MappingOption, MappingOptionKind } from './domain/types/mapping-option.types';
export { MappingOptionKindValues } from './domain/types/mapping-option.types';

// Types
export {
  OrderFilters,
  OrderStatus,
  OrderStatusValues,
  Order,
  OrderItem,
  OrderTotals,
  PriceTaxTreatment,
  PriceTaxTreatmentValues,
  Address,
  OrderShipping,
  OrderPickupPoint,
  OrderPickupPointType,
  OrderDispatchWindow,
} from './domain/types/order.types';
export { OrderPickupPointTypeValues } from './domain/types/order.types';
export type { BuyerTaxId } from './domain/types/buyer-tax-id.types';
export type { BuyerNote, BuyerNoteListState } from './domain/types/buyer-note.types';
export {
  readSourceBuyerNote,
  decodeHtmlNoteText,
  hasBuyerNoteText,
  encodeBuyerNoteColumn,
  decodeBuyerNoteColumn,
  normaliseCountryColumn,
  classifyBuyerNoteForList,
  buildBuyerNotePreview,
  BuyerNoteListStateValues,
  BUYER_NOTE_PREVIEW_MAX_CHARACTERS,
} from './domain/types/buyer-note.types';
export {
  readBuyerTaxId,
  buyerHasTaxId,
  encodeBuyerTaxIdColumn,
  decodeBuyerTaxIdColumn,
  readSourceBuyerTaxId,
} from './domain/types/buyer-tax-id.types';
export type {
  DestinationRoutingBlockReason,
  DestinationRoutingBlock,
} from './domain/types/destination-routing-block.types';
export {
  DestinationRoutingBlockReasonValues,
  DestinationRoutingAttentionReasonValues,
  isDestinationRoutingBlockReason,
  buildDestinationRoutingDetail,
} from './domain/types/destination-routing-block.types';
export {
  PaymentStatusValues,
  PAYMENT_STATUS,
  isRoutingAwaitingPayment,
} from './domain/types/payment-status.types';
export type { PaymentStatus } from './domain/types/payment-status.types';
export {
  PaymentMethodValues,
  PAYMENT_METHOD,
  isPaymentMethod,
} from './domain/types/payment-method.types';
export type { PaymentMethod } from './domain/types/payment-method.types';
export {
  PaymentWritebackStateValues,
  PaymentWritebackReasonValues,
  readPaymentWriteback,
  isPaymentWritebackProblem,
  hasPaymentWritebackProblem,
  isCashOnDeliveryOrder,
  decidePaymentWriteback,
  paymentWritebackBlock,
} from './domain/types/payment-writeback.types';
export type {
  PaymentWriteback,
  PaymentWritebackEntry,
  PaymentWritebackState,
  PaymentWritebackReason,
  PaymentWritebackDecision,
  PaymentWritebackMode,
  PaymentWritebackDestinationInput,
  DecidePaymentWritebackInput,
} from './domain/types/payment-writeback.types';
export {
  ShippingNoticeStateValues,
  SHIPPING_NOTICE_DETAIL_MAX_LENGTH,
  readShippingNotice,
  truncateShippingNoticeDetail,
} from './domain/types/shipping-notice.types';
export type {
  ShippingNotice,
  ShippingNoticeEntry,
  ShippingNoticeState,
} from './domain/types/shipping-notice.types';
export {
  decideBuyerEmail,
  BUYER_EMAIL_SUPPRESSION_MESSAGE,
} from './domain/domain-services/buyer-email-gate.domain-service';
export type {
  BuyerEmailChannelKind,
  BuyerEmailGateInput,
  BuyerEmailGateDecision,
} from './domain/domain-services/buyer-email-gate.domain-service';
export {
  PaymentFactsViolationValues,
  checkPaymentFactsConsistency,
} from './domain/types/payment-facts-consistency.types';
export type {
  PaymentFacts,
  PaymentFactsViolation,
} from './domain/types/payment-facts-consistency.types';
export {
  PAYMENT_METHOD_MAP_CONFIG_KEY,
  PaymentMethodResolutionValues,
  normalizeSourcePaymentMethodKey,
  readPaymentMethodMap,
  findPaymentMethodMapKeyCollisions,
  resolveSourcePaymentMethod,
} from './domain/types/payment-method-map.types';
export type {
  PaymentMethodResolution,
  ResolvedSourcePaymentMethod,
} from './domain/types/payment-method-map.types';
export type { CodToCollect } from './domain/types/cod-to-collect.types';
export { toCodToCollect } from './domain/types/cod-to-collect.types';
export { OrderCreate, OrderRef, OrderSourceRef } from './domain/types/order-processor.types';
export {
  IncomingOrder,
  IncomingOrderItem,
  IncomingOrderItemRef,
  IncomingOrderTotals,
  IncomingOrderAddress,
  LineGift,
  GiftSource,
  GiftSourceValues,
  GiftDocumentForm,
  GiftDocumentFormValues,
  isGiftDocumentForm,
} from './domain/types/incoming-order.types';
export {
  OrderFeedEventTypeValues,
  OrderFeedEventType,
  OrderFeedInput,
  OrderFeedItem,
  OrderFeedOutput,
} from './domain/types/order-feed.types';
export {
  OrderRecordFilters,
  OrderRecordPagination,
  PaginatedOrderRecords,
  OrderSyncStatusFilter,
  OrderSyncStatusFilterValues,
  OrderRecordStatus,
  OrderRecordStatusValues,
  OrderHealth,
  OrderHealthValues,
  OrderHealthSummary,
  OrderHealthSummaryFilters,
  OrderRecordSort,
  OrderRecordSortValues,
  OrderRecordSortDirection,
  OrderRecordSortDirectionValues,
  FailedSyncValueSummary,
  SalesDocumentMatchedRuleWrite,
} from './domain/types/order-record.types';
// Ship-by SLA axis + fulfillment rollup (#1108)
export {
  SlaState,
  SlaStateValues,
  SLA_AT_RISK_WINDOW_MS,
  OrderSlaSummary,
} from './domain/types/order-sla.types';
export {
  FulfillmentRollupState,
  FulfillmentRollupStateValues,
  FulfillmentRollupStateOrNull,
} from './domain/types/order-fulfillment.types';
export { deriveSlaState } from './domain/order-sla';
// One status for an order and a shipment (#4661)
export {
  DisplayStatusKindValues,
  DisplayStatusReasonValues,
  DoNotSendReasonValues,
  OrderStopReasonValues,
} from './domain/types/display-status.types';
export type {
  DisplayStatus,
  DisplayStatusKind,
  DisplayStatusReason,
  DoNotSendReason,
  OrderDisplayFacts,
  OrderParcelContext,
  OrderStopReason,
  ParcelFacts,
} from './domain/types/display-status.types';
export {
  deriveOrderDisplayStatus,
  readOrderParcel,
  readParcelDisplayStatus,
  readOrderParcelContext,
  resolveDoNotSend,
} from './domain/domain-services/display-status.domain-service';
export type { IOrderParcelContextService } from './application/interfaces/order-parcel-context.service.interface';
export type { OrderParcelReading } from './domain/domain-services/display-status.domain-service';
export {
  displayStatusParams,
  shipmentDisplayKindSql,
} from './infrastructure/persistence/repositories/display-status.sql';
export { normalizeDeliveryTime, readDeliverBy } from './domain/types/order-delivery-window.types';
export type { OrderDeliveryWindow } from './domain/types/order-delivery-window.types';
export type {
  DeliveryCountryFact,
  DeliveryCountryExample,
  DeliveryCountryExampleLine,
} from './domain/types/delivery-country-facts.types';
export { toLiveOrderIssuanceFacts } from './domain/live-order-issuance-facts';
// Per-order reporting-currency snapshot (#2124, ADR-040).
export type { OrderFxIntent, OrderFxStamp } from './domain/types/order-fx.types';
export type { StampedReportingCurrencyCount } from './domain/types/order-fx-read.types';
// The stamp's own outcome vocabulary (#2125) — read by the worker handlers.
export { FX_STAMP_TERMINAL_REASONS } from './domain/types/order-fx-stamp.types';
export type {
  FxStampDeferredOutcome,
  FxStampOutcome,
  FxStampStampedOutcome,
  FxStampTerminalOutcome,
  FxStampTerminalReason,
  OrderFxSweepOptions,
  OrderFxSweepResult,
} from './domain/types/order-fx-stamp.types';
// Sales & channel analytics (#1987) — response shapes for
// IOrderRecordService.getSalesAndChannelAnalytics.
export {
  SalesAnalyticsFilters,
  SalesAnalyticsHeadline,
  ChannelSalesAnalytics,
  SalesAndChannelAnalytics,
  DailyTrendPoint,
  HourlyTrendPoint,
} from './domain/types/order-sales-analytics.types';
// Start page order pipeline (#4552).
export type {
  OrderPipelineSummary,
  OrderPipelineSummaryFilters,
} from './domain/types/order-pipeline.types';

// Data Coverage detection (epic #2452, mini-epic #2463) — shared vocabulary
// consumed by the currency-mismatch detector (#2464) and its sibling
// detectors (#2465/#2466).
export {
  CoverageCategoryValues,
  CoverageResolutionStatusValues,
  TaxCoverageCategoryValues,
} from './domain/types/coverage-detection.types';
export type {
  CoverageCategory,
  CoverageResolutionStatus,
  CoverageDetectionPagination,
  CurrencyMismatchOrderRow,
  PaginatedCurrencyMismatchOrders,
  TaxCoverageCategory,
  TaxCoverageOrderRow,
  TaxCoverageLineRateObservation,
  PaginatedTaxCoverageOrders,
  NetExcludedOrderCandidate,
  NetExcludedOrderCandidateCursor,
  NetExcludedOrderCandidatePage,
  TaxCoverageClassification,
  ProductMatchingErrorOrderRow,
  PaginatedProductMatchingErrorOrders,
} from './domain/types/coverage-detection.types';

// Top products analytics (#1988) — response shapes for
// IOrderRecordService.getTopProducts. VariantRankingRow/VariantChannelBreakdownRow/
// VariantSalesView/VariantSalesResult (#2765) are the per-product variant-sales
// drill-down's shapes, for IOrderRecordService.getTopProductVariantSales.
export { TopProductSortByValues } from './domain/types/top-products.types';
export type {
  TopProductSortBy,
  TopProductFilters,
  TopProductView,
  TopProductsResult,
  ProductChannelBreakdownRow,
  VariantRankingRow,
  VariantChannelBreakdownRow,
  VariantSalesView,
  VariantSalesResult,
} from './domain/types/top-products.types';

// Refund record capture (#2036); `RefundExecutedBy` + the `returnId` link (#2371).
export {
  RefundReason,
  RefundReasonValues,
  RefundSummary,
  CreateRefundRecordInput,
  RefundExecutedBy,
} from './domain/types/refund-record.types';
export { RefundExecutedByValues } from './domain/types/refund-record.types';

// The order's refund ceiling (#3289) — one pure predicate, read by both the
// returns pre-flight and the RefundRecord write.
export {
  evaluateRefundCeiling,
  assertRefundAmountPrecision,
  describeRefundCeilingVerdict,
  REFUND_CEILING_EXCEEDED_CODE,
  REFUND_CEILING_ACKNOWLEDGED_LOG_TOKEN,
  REFUND_CEILING_UNKNOWN_LOG_TOKEN,
  RefundCeilingUnknownReasonValues,
} from './domain/types/refund-ceiling.types';
export type {
  RefundCeilingContext,
  RefundCeilingOrderFacts,
  RefundCeilingVerdict,
  RefundCeilingUnknownReason,
  EvaluateRefundCeilingInput,
} from './domain/types/refund-ceiling.types';

// Refund-derived order state (#4130) - derived on read, never stored, so the
// poll that rewrites `paymentStatus` cannot overwrite it.
export { deriveOrderRefundState, OrderRefundStateValues } from './domain/types/refund-state.types';
export type { OrderRefundState, OrderRefundStateView } from './domain/types/refund-state.types';

// Refund EXECUTION (#2371, ADR-056) — the command/result a `RefundExecutor`
// speaks. Declared here rather than in `returns` because the vocabulary is
// orders' own and a refund is not inherently about a return.
export type {
  ExecuteRefundCommand,
  RefundExecutionResult,
  RefundExecutionOutcome,
} from './domain/types/refund-execution.types';
export { RefundExecutionOutcomeValues } from './domain/types/refund-execution.types';

// Analytics display-currency conversion read model (#2458, ADR-064).
export {
  DISPLAY_CURRENCY_RATE_BASIS_VALUES,
  MIXED_NATIVE_CURRENCIES_LABEL,
  isDisplayCurrencyRateBasis,
} from './domain/types/display-currency.types';
export type {
  AppliedRate,
  DisplayCurrencyRateBasis,
  NativeCurrencyAmount,
  CurrentRateConversionInput,
  NativeCurrencyBreakdown,
  CurrentRateConversionResult,
  OrderDateConversionInput,
  OrderDateConversionResult,
} from './domain/types/display-currency.types';

// Services
export {
  IOrderSyncService,
  OrderSyncRequest,
  OrderSyncResult,
} from './application/interfaces/order-sync.service.interface';
export {
  IOrderIngestionService,
  OrderIngestionOptions,
  OrderIngestionResult,
  OrderImportPageResult,
  SendOrderToPackingRefusal,
  SendOrderToPackingResult,
  SendOrderToPackingOptions,
  SendOrderToPackingRefusalValues,
} from './application/interfaces/order-ingestion.service.interface';

// #2408: the fulfilment-router resolution seam moved OUT of this context and
// onto `FulfillmentRouterResolverPort` (`@openlinker/core/fulfillment`). It had
// to: resolving a router needs an inventory read, a location read, a work read
// and the operator's ruleset, and a module function can obtain none of them,
// while `orders` may not import `@openlinker/oms` where the one implementation
// lives. Still exactly ONE body — a second copy is a double shipment.
export { IOrderRecordService } from './application/interfaces/order-record.service.interface';
export { OrderRecordService } from './application/services/order-record.service';
export { ISalesDocumentViewService } from './application/interfaces/sales-document-view.service.interface';
export { SalesDocumentViewService } from './application/services/sales-document-view.service';
// #3550 - manual "send this sales document to the buyer".
export type {
  IOrderDocumentEmailService,
  OrderDocumentEmailResult,
  SendInvoiceEmailInput,
  SendReceiptEmailInput,
} from './application/interfaces/order-document-email.service.interface';
export {
  ORDER_DOCUMENT_EMAIL_REFUSAL_MESSAGE,
  OrderDocumentEmailRefusalValues,
  type OrderDocumentEmailLocale,
  type OrderDocumentEmailRefusal,
} from './domain/types/order-document-email.types';
// Batch issuing (#3583).
export type {
  ISalesDocumentBatchService,
  ExecuteSalesDocumentBatchRunInput,
  ExecuteSalesDocumentBatchRunResult,
  SalesDocumentBatchRunDetail,
  SalesDocumentBatchRunItemView,
  RequeueUntargetedBatchedResult,
  SalesDocumentBatchOverview,
  SalesDocumentQueueSummary,
  SalesDocumentBatchKindOverview,
  RequestSalesDocumentBatchRunResult,
} from './application/interfaces/sales-document-batch.service.interface';
export { batchedDocumentKinds, documentKindsIssuedBy } from './domain/batched-document-kinds';
// Rule re-evaluation and the composer preview (#4488).
export {
  SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS,
  SALES_DOCUMENT_REEVALUATION_PAGE_SIZE,
  SALES_DOCUMENT_RULE_PREVIEW_CAP,
  SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE,
  type ISalesDocumentRuleReevaluationService,
  type SalesDocumentRulePreview,
  type SalesDocumentRuleSetPreview,
  type SalesDocumentRuleSetPreviewOutcome,
  type SalesDocumentRuleReevaluationResult,
  type RequeueRetiredUnresolvedResult,
} from './application/interfaces/sales-document-rule-reevaluation.service.interface';
export {
  SalesDocumentBatchRun,
  SalesDocumentBatchRunItem,
} from './domain/entities/sales-document-batch-run.entity';
export {
  SalesDocumentBatchRunTriggerValues,
  SalesDocumentBatchRunStatusValues,
  SalesDocumentBatchRunFailureReasonValues,
  SalesDocumentBatchRunRefusalValues,
  SalesDocumentBatchRunItemResultValues,
  SalesDocumentBatchItemOutcomeValues,
  deriveBatchItemOutcome,
  isBatchQueueB2b,
  buildScheduledBatchRunKey,
  buildManualBatchRunKey,
} from './domain/types/sales-document-batch-run.types';
export type {
  SalesDocumentBatchRunTrigger,
  SalesDocumentBatchRunStatus,
  SalesDocumentBatchRunFailureReason,
  SalesDocumentBatchRunRefusal,
  SalesDocumentBatchRunItemResult,
  SalesDocumentBatchItemOutcome,
  SalesDocumentBatchQueueEntry,
  SalesDocumentBatchQueueFilter,
  CreateSalesDocumentBatchRunInput,
  FinishSalesDocumentBatchRunInput,
  AppendSalesDocumentBatchRunItemInput,
} from './domain/types/sales-document-batch-run.types';
export type {
  SalesDocumentListAmount,
  SalesDocumentListCursor,
  SalesDocumentListFilters,
  SalesDocumentListItem,
  SalesDocumentListPage,
  SalesDocumentListPagination,
} from './domain/types/sales-document-list.types';
export {
  SALES_DOCUMENT_ORDER_CHECK_OUTCOME_CAP,
  SalesDocumentFactFilterValues,
  SalesDocumentOrderCheckTabValues,
} from './domain/types/sales-document-order-check.types';
export type {
  SalesDocumentFactFilter,
  SalesDocumentOrderCheckCursor,
  SalesDocumentOrderCheckRow,
  SalesDocumentOrderCheckFilters,
  SalesDocumentOrderCheckIssuedRef,
  SalesDocumentOrderCheckItem,
  SalesDocumentOrderCheckOutcome,
  SalesDocumentOrderCheckPage,
  SalesDocumentOrderCheckPagination,
  SalesDocumentOrderCheckSummary,
  SalesDocumentOrderCheckTab,
} from './domain/types/sales-document-order-check.types';
export type { IOrderFxStampService } from './application/interfaces/order-fx-stamp.service.interface';
export type { IOrderFxRestatementService } from './application/interfaces/order-fx-restatement.service.interface';
export type {
  FxRestatementPageInput,
  FxRestatementPageResult,
  FxRestatementRemainingSummary,
} from './domain/types/order-fx-restatement.types';
// FX aggregate reads for the reporting-currency settings surface (#2126).
export type { IOrderFxReadService } from './application/interfaces/order-fx-read.service.interface';
export {
  IOrderDestinationRetryService,
  OrderDestinationRetryInput,
  OrderDestinationRetryResult,
} from './application/interfaces/order-destination-retry.service.interface';
export { MULTIPACK_WITHOUT_BUNDLE_REASON_CODE } from './application/services/multipack-hold';
export type {
  OrderBundleComponent,
  OrderBundleLine,
  RawMultipackLine,
} from './domain/types/order-bundle-line.types';
// Release -> provisioning resume (#2341). Closes the gap #2339 stated: releasing
// a hold un-blocks the next run but nothing enqueued it, and a cursor-based
// source journal never re-delivers the original event.
export type {
  IOrderProvisioningResumeService,
  MultipackReleaseResult,
  OrderProvisioningResumeResult,
  ProvisioningResumeSkipReason,
} from './application/interfaces/order-provisioning-resume.service.interface';
export type {
  IOrderRoutingRetryService,
  OrderRoutingRetryResult,
  OrderRoutingRetryRefusal,
  RerouteHeldOrdersForVariantInput,
  RerouteHeldOrdersResult,
} from './application/interfaces/order-routing-retry.service.interface';
export { OrderRoutingRetryRefusalValues } from './application/interfaces/order-routing-retry.service.interface';
export { ProvisioningResumeSkipReasonValues } from './application/interfaces/order-provisioning-resume.service.interface';
// Issued document -> marketplace order upload (#3549).
export type {
  IInvoiceMarketplaceUploadService,
  InvoiceMarketplaceUploadResult,
} from './application/interfaces/invoice-marketplace-upload.service.interface';
export type {
  InvoiceMarketplaceUpload,
  InvoiceMarketplaceUploadFailureCode,
  InvoiceMarketplaceUploadStatus,
  RecordInvoiceMarketplaceUploadOutcome,
} from './domain/types/invoice-marketplace-upload.types';
export {
  InvoiceMarketplaceUploadFailureCodeValues,
  InvoiceMarketplaceUploadStatusValues,
  UPLOAD_CLAIM_LEASE_MS,
} from './domain/types/invoice-marketplace-upload.types';
export type {
  IOrderLifecycleRelayService,
  OrderLifecycleRelayInput,
  OrderLifecycleRelayResult,
  OrderLifecycleRelayTargetResult,
} from './application/interfaces/order-lifecycle-relay.service.interface';
export type { IOrderShippingNoticeService } from './application/interfaces/order-shipping-notice.service.interface';
export type {
  IPaymentWritebackService,
  PlanPaymentWritebackInput,
  PushPaymentWritebackInput,
  PushPaymentWritebackOutcome,
} from './application/interfaces/payment-writeback.service.interface';
// #2401: the `dispatch` fulfilment-progress intent consumer.
export type {
  FulfillmentDispatchIntent,
  FulfillmentDispatchRelayOutcome,
  IFulfillmentDispatchRelayService,
} from './application/interfaces/fulfillment-dispatch-relay.service.interface';
export { FULFILLMENT_DISPATCH_RELAY_ORIGIN } from './application/services/fulfillment-dispatch-relay.service';
export type { IOrderRefundService } from './application/interfaces/order-refund.service.interface';
export { OrderRefundService } from './application/services/order-refund.service';
export type {
  IOrderRefundObservationService,
  RefundObservationResult,
} from './application/interfaces/order-refund-observation.service.interface';
export {
  OrderRefundObservationService,
  buildObservedRefundIdempotencyKey,
} from './application/services/order-refund-observation.service';
export type {
  IOrderRefundRelayService,
  RefundRelayResult,
} from './application/interfaces/order-refund-relay.service.interface';
export { OrderRefundRelayService } from './application/services/order-refund-relay.service';
export type { SourceRefundObservation } from './domain/types/source-refund-observation.types';
export type { OrderCancelPreflight } from './domain/ports/capabilities/order-cancel-preflight.capability';
export {
  isOrderCancelPreflight,
  ORDER_CANCEL_PREFLIGHT_CAPABILITY,
} from './domain/ports/capabilities/order-cancel-preflight.capability';
export {
  OrderCancelBlockReasonValues,
  readOrderCancelPreflightAnswer,
} from './domain/types/order-cancel-preflight.types';
export type {
  OrderCancelBlockReason,
  OrderCancelPreflightAnswer,
  OrderCancelPreflightVerdict,
} from './domain/types/order-cancel-preflight.types';
export type {
  IOrderCancelPreflightService,
  OrderCancelPreflightInput,
} from './application/interfaces/order-cancel-preflight.service.interface';
export {
  ORDER_CANCEL_PREFLIGHT_BUDGET_MS,
  OrderCancelPreflightService,
} from './application/services/order-cancel-preflight.service';
export type { RefundSourceReader } from './domain/ports/capabilities/refund-source-reader.capability';
export { isRefundSourceReader } from './domain/ports/capabilities/refund-source-reader.capability';
// Which orders a source refunded, and the payment behind a refund it accepted (#4695).
export type { RefundFeedReader } from './domain/ports/capabilities/refund-feed-reader.capability';
export { isRefundFeedReader } from './domain/ports/capabilities/refund-feed-reader.capability';
export type {
  RefundFeedInput,
  RefundFeedOutput,
  SourceRefundFeedItem,
} from './domain/types/source-refund-feed.types';
export type {
  IOrderRefundFeedService,
  RefundFeedPollResult,
  RefundFeedSkipReason,
} from './application/interfaces/order-refund-feed.service.interface';
export type {
  RefundPaymentReader,
  RefundPaymentRetrier,
} from './domain/ports/capabilities/refund-payment.capability';
export {
  isRefundPaymentReader,
  isRefundPaymentRetrier,
} from './domain/ports/capabilities/refund-payment.capability';
export { SourceRefundPaymentStateValues } from './domain/types/refund-payment.types';
export type {
  SourceRefundPayment,
  SourceRefundPaymentQuery,
  SourceRefundPaymentState,
} from './domain/types/refund-payment.types';
export { RefundPaymentRetryRefusedError } from './domain/exceptions/refund-payment-retry-refused.error';
export {
  isPresentButInvalidRefundObservation,
  isRefundObservationEnabled,
  isRefundObservationOn,
  readRefundObservationSetting,
  REFUND_OBSERVATION_CONFIG_KEY,
  REFUND_OBSERVATION_ENV_VAR,
  resolveRefundObservationDefault,
} from './domain/types/refund-observation-flag.types';
export type {
  ITaxRateBackfillService,
  TaxRateBackfillPageInput,
  TaxRateBackfillPageResult,
} from './application/services/tax-rate-backfill.service.interface';
export type { IMarginAnalyticsService } from './application/services/margin-analytics.service.interface';
export {
  MarginBucketValues,
  MarginSortByValues,
} from './domain/types/order-margin-analytics.types';
export type {
  MarginAnalytics,
  MarginBucket,
  MarginChannel,
  MarginFigures,
  MarginGapSum,
  MarginProductFilters,
  MarginProductsResult,
  MarginProductVariantsResult,
  MarginProductView,
  MarginSortBy,
  MarginTrendPoint,
  MarginVariantView,
} from './domain/types/order-margin-analytics.types';
export type {
  IOrderBundleDocumentService,
  GiftSlotCostLine,
} from './application/services/order-bundle-document.service.interface';
export type { IGiftReportService } from './application/services/gift-report.service.interface';
export {
  summarizeGiftReport,
  bucketGiftCosts,
  GiftReportSourceFilterValues,
} from './domain/types/gift-report.types';
export type {
  BundleComponentDemandRow,
  BundleReport,
  BundleReportComponent,
  BundleReportRow,
  GiftCostBasis,
  GiftCostGranularity,
  GiftCostPoint,
  GiftCostSeries,
  GiftReportEntry,
  GiftReportFilters,
  GiftReportGroup,
  GiftReportSourceFilter,
  GiftReportSummary,
  GiftReportTotals,
} from './domain/types/gift-report.types';
export type {
  IOrderGiftService,
  ApplyGiftRulesInput,
  ApplyGiftRulesResult,
  GiftPreviewInput,
  GiftPreviewResult,
} from './application/services/order-gift.service.interface';
export type { IOrderLineCostService } from './application/services/order-line-cost.service.interface';
export type {
  OrderLineCostView,
  OrderGiftSlotCostView,
  OrderLineCostsResult,
} from './domain/types/order-line-cost.types';
export type { ICostCoverageService } from './application/services/cost-coverage.service.interface';
export {
  COST_COVERAGE_DEFAULT_DAYS,
  COST_COVERAGE_MAX_DAYS,
  COST_COVERAGE_MIN_DAYS,
  COST_WORKLIST_SALES_WINDOW_DAYS,
  CostWorklistTabValues,
} from './domain/types/cost-coverage.types';
export type {
  CostCoverageResult,
  CostCoverageTopVariant,
  CostSummary,
  CostWorklistCountFilters,
  CostWorklistFilters,
  CostWorklistResult,
  CostWorklistRow,
  CostWorklistTab,
} from './domain/types/cost-coverage.types';
export { MarginGapReasonValues } from './domain/order-line-cost-snapshot';
export type { MarginGapReason } from './domain/order-line-cost-snapshot';
export type { ITaxCoverageDetectionService } from './application/services/tax-coverage-detection.service.interface';
export type { IOrderTestFixtureService } from './application/interfaces/order-test-fixture.service.interface';
export type { IDisplayCurrencyConversionService } from './application/interfaces/display-currency-conversion.service.interface';
// Orders-list column presets (#3530).
export type { IOrderColumnPresetService } from './application/services/order-column-preset.service.interface';
export type {
  OrderColumnPreset,
  CreateOrderColumnPresetInput,
  UpdateOrderColumnPresetInput,
} from './domain/types/order-column-preset.types';
export { OrderColumnPresetNotFoundError } from './domain/exceptions/order-column-preset-not-found.error';
// Internal order notes (#3531).
export type { IOrderNoteService } from './application/services/order-note.service.interface';
export type {
  OrderNote,
  CreateOrderNoteInput,
  UpdateOrderNoteInput,
  OrderNoteTimelineEntry,
  OrderNoteTimelineEventKind,
} from './domain/types/order-note.types';
export { OrderNoteTimelineEventKindValues } from './domain/types/order-note.types';
export { OrderNoteNotFoundError } from './domain/exceptions/order-note-not-found.error';
export { OrderNoteNotAuthoredError } from './domain/exceptions/order-note-not-authored.error';
// Order tags (#3532, D34).
export type { IOrderTagService } from './application/services/order-tag.service.interface';
export type {
  OrderTag,
  OrderTagColor,
  OrderTagWithCount,
  BulkAssignOrderTagResult,
  BulkUnassignOrderTagResult,
} from './domain/types/order-tag.types';
export { OrderTagColorValues, ORDER_TAG_WORKSPACE_LIMIT } from './domain/types/order-tag.types';
export { OrderTagLimitReachedError } from './domain/exceptions/order-tag-limit-reached.error';
export { OrderTagNotFoundError } from './domain/exceptions/order-tag-not-found.error';
// Orders CSV/XLSX export (#3534, D35).
export type { IOrderExportService } from './application/services/order-export.service.interface';
export { OrderExportRun } from './domain/entities/order-export-run.entity';
export type {
  OrderExportFile,
  OrderExportFormat,
  OrderExportScope,
  OrderExportStatus,
  CreateOrderExportRunInput,
} from './domain/types/order-export.types';
export {
  OrderExportFormatValues,
  OrderExportScopeValues,
  OrderExportStatusValues,
  ORDER_EXPORT_BACKGROUND_THRESHOLD,
  ORDER_EXPORT_TTL_DAYS,
} from './domain/types/order-export.types';
export {
  ORDER_EXPORT_COLUMN_IDS,
  ORDER_EXPORT_COLUMN_LABELS,
  ORDER_EXPORT_DEFAULT_COLUMNS,
  ORDER_EXPORT_PII_COLUMNS,
  narrowOrderExportColumns,
  resolveOrderExportCell,
} from './domain/order-export-columns';
export type { OrderExportColumnId, OrderExportCellValue, OrderExportStatuses } from './domain/order-export-columns';
export { buildOrderExportCsv } from './domain/order-export-csv';
// `searchText` re-derivation under the current PII mode (#3507 G03-14).
export type { IOrderSearchTextReindexService } from './application/services/order-search-text-reindex.service.interface';
export type { IOrderBuyerDataRetentionService } from './application/services/order-buyer-data-retention.service.interface';
export type {
  OrderBuyerDataRetentionRunResult,
  OrderBuyerDataRetentionConnectionResult,
} from './domain/types/order-buyer-data-retention.types';
export { redactOrderSnapshotBuyerData } from './domain/order-buyer-data-redaction';
export type {
  OrderSearchTextReindexRow,
  OrderSearchTextRewrite,
  OrderSearchTextReindexRunResult,
} from './domain/types/order-search-text-reindex.types';
// Buyer data retention (#4289).
export type { IBuyerDataRetentionService } from './application/services/buyer-data-retention.service.interface';
export type {
  BuyerDataAgeBucket,
  BuyerDataAgeHistogram,
  BuyerDataSkippedByReason,
  BuyerDataRetentionCounts,
  BuyerDataRetentionPreview,
  BuyerDataRetentionPreviewInput,
  BuyerDataRetentionRunResult,
  BuyerDataRetentionSample,
} from './domain/types/buyer-data-retention.types';
export {
  BUYER_PLACEHOLDER_PREFIX,
  buildBuyerPlaceholder,
  eraseBuyerPersonalDataFromSnapshot,
} from './domain/buyer-data-retention';
export * from './orders.tokens';
export type {
  OrderLabelVoiderPort,
  OrderLabelVoidOutcome,
} from './domain/ports/order-label-voider.port';

// Domain entities
export { OrderRecord } from './domain/entities/order-record.entity';
export { RefundRecord } from './domain/entities/refund-record.entity';
export {
  OrderSyncStatus,
  SyncAttempt,
  SYNC_ATTEMPTS_PER_DESTINATION_CAP,
} from './domain/types/order-sync.types';

// Domain exceptions
export { OrderRecordNotFoundException } from './domain/exceptions/order-record-not-found.exception';
export { OrderSyncStartUnavailableError } from './domain/exceptions/order-sync-start-unavailable.error';
export { NoBuyerNoteException } from './domain/exceptions/no-buyer-note.exception';
export { MissingOrderItemMappingError } from './domain/exceptions/missing-order-item-mapping.error';
export { OrderDestinationNotFoundException } from './domain/exceptions/order-destination-not-found.exception';
export { OrderDestinationNotRetryableException } from './domain/exceptions/order-destination-not-retryable.exception';
export { SourceOrderNotFoundException } from './domain/exceptions/source-order-not-found.exception';
export { SourceOrderLookupFailedException } from './domain/exceptions/source-order-lookup-failed.exception';
export { SourceOrderSyncInProgressException } from './domain/exceptions/source-order-sync-in-progress.exception';
export type {
  ISourceOrderFetchService,
  SourceOrderPreview,
  SourceOrderPreviewLine,
  SourceOrderReferenceKind,
  SourceOrderSyncResult,
} from './application/interfaces/source-order-fetch.service.interface';
export { SourceOrderReferenceKindValues } from './application/interfaces/source-order-fetch.service.interface';
export { DeliveryKindValues, readDeliveryKind, type DeliveryKind } from './domain/types/delivery-kind.types';
export {
  NO_ORDER_DESTINATION,
  ONE_SHOP_ORDER_DESTINATION,
  ORDER_DESTINATION_CONFIG_KEY,
  chooseOrderShop,
  canTakeOrders,
  isOrderShop,
  type OrderShopChoice,
} from './domain/types/order-shop-choice.types';
export { OrderDestinationHandledByRoutingException } from './domain/exceptions/order-destination-handled-by-routing.exception';
export { MissingSourceExternalIdException } from './domain/exceptions/missing-source-external-id.exception';
export { OrderCreateContendedException } from './domain/exceptions/order-create-contended.exception';
export { OrderSnapshotUnavailableError } from './domain/exceptions/order-snapshot-unavailable.error';
export { DuplicateRefundRecordException } from './domain/exceptions/duplicate-refund-record.exception';
export { RefundCurrencyMismatchException } from './domain/exceptions/refund-currency-mismatch.exception';
export { decideRefundCeiling } from './domain/domain-services/refund-ceiling.domain-service';
export type { RefundCeilingDisposition } from './domain/domain-services/refund-ceiling.domain-service';
export { RefundAmountPrecisionException } from './domain/exceptions/refund-amount-precision.exception';
export { RefundRecordContendedException } from './domain/exceptions/refund-record-contended.exception';
export { RefundLockUnavailableException } from './domain/exceptions/refund-lock-unavailable.exception';
export { RefundCeilingExceededException } from './domain/exceptions/refund-ceiling-exceeded.exception';
export { OrderChangeVocabularyError } from './domain/exceptions/order-change-vocabulary.error';
export { TaxCoveragePageCeilingExceededError } from './domain/exceptions/tax-coverage-page-ceiling-exceeded.error';

// Typed-Order accessor for cross-context command composition (#1119).
export { orderFromReadySnapshot } from './domain/order-from-ready-snapshot';
export { projectOrderForRouting } from './domain/project-order-for-routing';
export type { OrderRoutingProjection } from './domain/project-order-for-routing';
export type { OrderFromReadySnapshotOptions } from './domain/order-from-ready-snapshot';

// Order-identity list projection for Shipments/Invoices (#1995).
export { diffOrderAmendment, OrderAmendmentChangeKindValues } from './domain/order-amendment-diff';
export type {
  OrderAmendmentChange,
  OrderAmendmentChangeKind,
  OrderAmendmentDiffOptions,
} from './domain/order-amendment-diff';
export { redactAddress, REDACTED_PLACEHOLDER } from './domain/order-address-redaction';
// #4624 E3: the receive screen names the buyer the same way the export does.
export { readOrderLabel } from './domain/order-label';
export type { OrderLabel } from './domain/order-label';
export type { RedactableAddress, RedactedAddress } from './domain/order-address-redaction';

export { buildOrderSummary } from './domain/order-summary-projection';
export { readShipTo } from './domain/order-label';
export type { ShipTo } from './domain/order-label';
export type { OrderSummary } from './domain/order-summary-projection';

// Ports
export { OrderRecordRepositoryPort } from './domain/ports/order-record-repository.port';
export type { HeldOrderRef } from './domain/ports/order-record-repository.port';

// ADR-044 change proposals (#2333) — the Wave-2 gate. `OrderChangeRepositoryPort`
// is deliberately NOT exported: it is intra-context, and a sibling reaches the
// record through `IOrderChangeService` alone.
export {
  OrderChangeKindValues,
  OrderChangeStatusValues,
  OPEN_ORDER_CHANGE_STATUSES,
  isOrderChangeKind,
  isOrderChangeStatus,
  isOpenOrderChangeStatus,
  OrderAmendmentRequestKindValues,
  isOrderAmendmentRequestKind,
  OrderCorrectionChangeKindValues,
  isOrderCorrectionChangeKind,
  cancelRequestTargetRef,
  cancelCorrectionTargetRef,
  OrderOperatorEditKindValues,
  isOrderOperatorEditKind,
  addressEditTargetRef,
  lineQuantityEditTargetRef,
  deliveryMethodEditTargetRef,
  giftEditTargetRef,
  discountEditTargetRef,
  discountRefundTargetRef,
  discountCorrectionTargetRef,
} from './domain/types/order-change.types';
// #3542 — the operator-edit overlay and its pure merge.
export { freezeGiftUnitCost } from './application/services/gift-unit-cost';
export type { FrozenGiftCost } from './application/services/gift-unit-cost';
export {
  readOrderEdits,
  applyOrderEditsToSnapshot,
  applyOrderEditsToOrder,
  effectiveLineQuantity,
  orderEditLockKey,
  describeEditedTotals,
  resolveTotalUnitPrice,
  readLineEditTreatments,
  findUnmatchedLineEdits,
  olGiftLineKey,
  addedLineToOrderItem,
  OL_GIFT_LINE_KEY_PREFIX,
  OPERATOR_GIFT_LINE_KEY_PREFIX,
} from './domain/types/order-edits.types';
export type {
  OrderEdits,
  OrderAddressEdit,
  OrderLineEdit,
  OrderAddedLineEdit,
  OrderDeliveryMethodEdit,
  OrderEditedTotals,
  ApplyOrderEditInput,
  LineEditTreatments,
  UnmatchedLineEdit,
} from './domain/types/order-edits.types';
// #3543 — the order-level discount money event and its pure split.
export {
  readOrderDiscountEdit,
  effectiveDiscountAmount,
  planOrderDiscount,
  goodsGrossValue,
  lineGrossTotal,
  discountedUnitPriceGross,
  isDecimalAmountText,
  decimalPlaces,
} from './domain/types/order-discount.types';
export type {
  OrderDiscountEdit,
  OrderDiscountLine,
  PlannedOrderDiscount,
  DiscountableLine,
} from './domain/types/order-discount.types';
// #3540 — why an operator cancels an order.
export {
  OrderCancelReasonValues,
  isOrderCancelReason,
  orderCancelReasonRequiresNote,
  OPERATOR_ORDER_ORIGIN_ID,
  orderStockRestoreDedupeKey,
  CANCEL_ABANDONED_LABEL_NOT_VOIDABLE,
  ORDER_CANCELLED_HOLD_RELEASE_NOTE,
  OrderCancelCorrectionUnavailableReasonValues,
} from './domain/types/order-cancel.types';
export type {
  OrderCancelReason,
  OrderCancelCorrectionPayload,
  OrderCancelCorrectionProposal,
  OrderCancelCorrectionProposalLine,
  OrderCancelCorrectionUnavailableReason,
} from './domain/types/order-cancel.types';
export type {
  IOrderCancellationEffectsService,
  ApplyOrderCancellationEffectsInput,
  OrderCancellationEffectsResult,
} from './application/interfaces/order-cancellation-effects.service.interface';
// #3961 - a line change the order source reports after routing.
export type {
  IOrderSourceAmendmentEffectsService,
  ReconcileSourceAmendmentInput,
  AcceptSourceChangeInput,
  SourceAmendmentReconcileOutcome,
  SourceAmendmentReconcileResult,
} from './application/interfaces/order-source-amendment-effects.service.interface';
export {
  SourceChangeHoldCauseValues,
  isSourceChangeHoldCause,
  planSourceAmendment,
  sourceChangeAcceptTargetRef,
} from './domain/types/source-amendment-plan.types';
export type {
  SourceChangeHoldCause,
  SourceAmendmentLine,
  SourceAmendmentPlan,
  SourceAmendmentPlanInput,
} from './domain/types/source-amendment-plan.types';
export type {
  OrderAmendmentRequestKind,
  OrderCorrectionChangeKind,
  OrderOperatorEditKind,
  OrderChangeKind,
  OrderChangeStatus,
  CreateOrderChangeInput,
} from './domain/types/order-change.types';
export { OrderChange } from './domain/entities/order-change.entity';

// Order holds (#2338) — the first OL-owned lifecycle write.
// `OrderHoldRepositoryPort` is deliberately NOT exported: it is intra-context,
// and a sibling reaches the record through `IOrderHoldService` (#2339) alone —
// the `OrderChangeRepositoryPort` precedent directly above.
export { OrderHold } from './domain/entities/order-hold.entity';
export type {
  OrderHoldPlacedBy,
  OrderHoldReleasedBy,
  PlaceOrderHoldInput,
  ReleaseOrderHoldInput,
} from './domain/types/order-hold.types';
// #3455 — why the fulfilment intercept deliberately did not route an order.
export {
  FulfillmentRoutingSkipReasonValues,
  isFulfillmentRoutingSkipReason,
  type FulfillmentRoutingSkipReason,
} from './domain/types/fulfillment-routing-eligibility.types';
export { OrderAlreadyOnHoldError } from './domain/exceptions/order-already-on-hold.error';
export { TestFixturesDisabledException } from './domain/exceptions/test-fixtures-disabled.exception';
export { OrderHoldContendedError } from './domain/exceptions/order-hold-contended.error';
export { HoldAlreadyReleasedError } from './domain/exceptions/hold-already-released.error';
export { OrderHoldNotFoundError } from './domain/exceptions/order-hold-not-found.error';
export { OrderHoldVocabularyError } from './domain/exceptions/order-hold-vocabulary.error';
export { HoldReleaseNoteRequiredError } from './domain/exceptions/hold-release-note-required.error';
export { HoldReleaseNotPermittedError } from './domain/exceptions/hold-release-not-permitted.error';
// The hold seam a sibling context uses (#2339) — service interface + its request
// shapes. The repository port stays unexported, one line above.
export type {
  IOrderHoldService,
  OrderHoldTransition,
  PlaceHoldRequest,
  ReleaseHoldRequest,
} from './application/interfaces/order-hold.service.interface';
export type {
  IOrderChangeService,
  OpenOrderChangeResult,
  OrderChangeListItem,
} from './application/services/order-change.service.interface';

// The automation facts projection (#2363). Exported because it has two callers
// that must agree — the T5 packed emission here and the §5.6(a) dry run in
// `apps/api` — and a preview built from a different projection than the firing
// is a preview of something else.
export {
  buildOrderAutomationFacts,
  readSnapshotCountry,
} from './domain/order-automation-facts-projection';

// ORM entities are exposed on the host-only `@openlinker/core/orders/orm-entities`
// sub-path (#594). Plugins must not import them from here.

// Module
export { OrdersModule } from './orders.module';
// Leaf module carrying `order_changes` only — see its docblock for why a
// sibling context must import THIS rather than `OrdersModule` (#2333).
export { OrderChangesModule } from './order-changes.module';
// Leaf module carrying `order_holds` only (#2338). `OrdersModule` imports it,
// but #2339's `OrderHoldService` takes THIS rather than `OrdersModule` — see
// its docblock for why the narrow seam matters.
// #2340 — the `order_records.activeHoldReason` reconcile seam. The worker
// handler reaches the pass through this interface; the projection REPOSITORY
// port stays intra-context (a cache's write statement is nobody else's
// business, and no hold gate may read the column at all).
export type { IOrderHoldProjectionReconcileService } from './application/interfaces/order-hold-projection-reconcile.service.interface';
export type { HoldProjectionReconcileResult } from './domain/types/order-hold-projection.types';
export { OrderHoldsModule } from './order-holds.module';
export * from './domain/types/order-discount-split.types';
export * from './domain/types/unmatched-line-acceptance.types';
export type {
  IOrderUnmatchedLinesService,
  AcceptUnmatchedLinesInput,
  MatchUnmatchedOfferInput,
  MatchUnmatchedOfferResult,
  UnmatchedLinesResumeResult,
} from './application/interfaces/order-unmatched-lines.service.interface';
export * from './domain/exceptions/unmatched-line.exceptions';

// Automatic buyer emails, opt-in per connection (#3554).
export { BuyerEmailDelivery } from './domain/entities/buyer-email-delivery.entity';
export {
  BuyerEmailOutcomeValues,
  BuyerEmailSuppressionReasonValues,
  BuyerEmailTestRefusalReasonValues,
  BUYER_EMAIL_TEST_SEND_LIMIT,
  BUYER_EMAIL_TEST_SEND_WINDOW_SECONDS,
  isBuyerEmailOutcome,
  type BuyerEmailOutcome,
  type BuyerEmailSuppressionReason,
  type BuyerEmailTestRefusalReason,
} from './domain/types/buyer-email-delivery.types';
export type {
  IBuyerEmailNotificationService,
  SendBuyerEmailInput,
  SendBuyerEmailResult,
  SendBuyerEmailTestInput,
  SendBuyerEmailTestResult,
} from './application/interfaces/buyer-email-notification.service.interface';
export type {
  ObservedSourcePaymentMethod,
  PaymentMethodFillCandidate,
} from './domain/types/observed-source-payment-method.types';
export type { OrderActivity } from './domain/types/order-activity.types';
