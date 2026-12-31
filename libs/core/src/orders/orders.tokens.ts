/**
 * Dependency Injection Tokens
 *
 * Symbol tokens for dependency injection in the orders module.
 * These tokens are used to inject interfaces (which can't be used as values)
 * into services and other providers.
 *
 * @module libs/core/src/orders
 */

// Token for dependency injection (interfaces can't be used as values)
export const ORDER_SYNC_SERVICE_TOKEN = Symbol('IOrderSyncService');
export const ORDER_INGESTION_SERVICE_TOKEN = Symbol('IOrderIngestionService');
export const ORDER_RECORD_REPOSITORY_TOKEN = Symbol('OrderRecordRepositoryPort');
export const ORDER_RECORD_SERVICE_TOKEN = Symbol('IOrderRecordService');
export const ORDER_DESTINATION_RETRY_SERVICE_TOKEN = Symbol('IOrderDestinationRetryService');
export const SOURCE_ORDER_FETCH_SERVICE_TOKEN = Symbol('ISourceOrderFetchService');
// Re-enqueues the source-side provisioning run a released hold had suppressed (#2341).
export const ORDER_PROVISIONING_RESUME_SERVICE_TOKEN = Symbol('IOrderProvisioningResumeService');
// Re-routes a held order on an operator retry or a stock change (#3558).
export const ORDER_ROUTING_RETRY_SERVICE_TOKEN = Symbol('IOrderRoutingRetryService');
export const ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN = Symbol('IOrderItemRefResolverService');
export const ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN = Symbol('IOrderLifecycleRelayService');
// Stores what each connection answered to "this order shipped" (#4384).
export const ORDER_SHIPPING_NOTICE_SERVICE_TOKEN = Symbol('IOrderShippingNoticeService');
// Mirrors a late payment onto destination shops (#3963).
export const PAYMENT_WRITEBACK_SERVICE_TOKEN = Symbol('IPaymentWritebackService');
// Per-order reporting-currency stamp (#2125, ADR-040).
export const ORDER_FX_STAMP_SERVICE_TOKEN = Symbol('IOrderFxStampService');
export const ORDER_FX_RESTATEMENT_SERVICE_TOKEN = Symbol('IOrderFxRestatementService');
// FX aggregate reads consumed by the reporting-currency settings surface (#2126).
export const ORDER_FX_READ_SERVICE_TOKEN = Symbol('IOrderFxReadService');
// Refund record capture (#2036).
export const ORDER_REFUND_RECORD_REPOSITORY_TOKEN = Symbol('RefundRecordRepositoryPort');
export const ORDER_PARCEL_CONTEXT_SERVICE_TOKEN = Symbol('IOrderParcelContextService');
export const ORDER_REFUND_SERVICE_TOKEN = Symbol('IOrderRefundService');
export const ORDER_REFUND_OBSERVATION_SERVICE_TOKEN = Symbol('IOrderRefundObservationService');
/** Starts an order sync for an order that the source refunded (#4695). */
export const ORDER_REFUND_FEED_SERVICE_TOKEN = Symbol('IOrderRefundFeedService');
export const ORDER_REFUND_RELAY_SERVICE_TOKEN = Symbol('IOrderRefundRelayService');
export const ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN = Symbol('IOrderCancelPreflightService');
export const ORDER_LINE_ITEM_REPOSITORY_TOKEN = Symbol('OrderLineItemRepositoryPort');
// Tax-rate backfill sweep for pre-#2245 lines (#2440).
export const TAX_RATE_BACKFILL_SERVICE_TOKEN = Symbol('ITaxRateBackfillService');
// Durable early-cancellation signal for an order OL has not yet ingested
// (#2069). Keyed on (sourceConnectionId, externalOrderId) — see
// OrderCancellationSignalRepositoryPort for why no internal id exists yet.
export const ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN = Symbol(
  'OrderCancellationSignalRepositoryPort'
);
// Operator decisions to process an order line without a catalogue product (#4461).
export const UNMATCHED_LINE_ACCEPTANCE_REPOSITORY_TOKEN = Symbol(
  'UnmatchedLineAcceptanceRepositoryPort'
);
export const ORDER_UNMATCHED_LINES_SERVICE_TOKEN = Symbol('IOrderUnmatchedLinesService');
// Personal orders-list column presets + the D32 workspace default (#3530).
export const ORDER_COLUMN_PRESET_REPOSITORY_TOKEN = Symbol('OrderColumnPresetRepositoryPort');
export const ORDER_COLUMN_PRESET_SERVICE_TOKEN = Symbol('IOrderColumnPresetService');
// Internal order notes (#3531).
export const ORDER_NOTE_REPOSITORY_TOKEN = Symbol('OrderNoteRepositoryPort');
export const ORDER_NOTE_SERVICE_TOKEN = Symbol('IOrderNoteService');
// Order tags/labels + server-side filter (#3532).
export const ORDER_TAG_REPOSITORY_TOKEN = Symbol('OrderTagRepositoryPort');
export const ORDER_TAG_SERVICE_TOKEN = Symbol('IOrderTagService');
// Test-fixture-only writes unreachable via any real ingestion flow (#2855).
export const ORDER_TEST_FIXTURE_SERVICE_TOKEN = Symbol('IOrderTestFixtureService');
// Orders CSV/XLSX export runs (#3534, D35).
export const ORDER_EXPORT_REPOSITORY_TOKEN = Symbol('OrderExportRepositoryPort');
export const ORDER_EXPORT_SERVICE_TOKEN = Symbol('IOrderExportService');
// `order_records.searchText` re-derivation under the current PII mode (#3507 G03-14).
export const ORDER_SEARCH_TEXT_REINDEX_SERVICE_TOKEN = Symbol('IOrderSearchTextReindexService');
export const BUYER_DATA_RETENTION_SERVICE_TOKEN = Symbol('IBuyerDataRetentionService');
export const ORDER_BUYER_DATA_RETENTION_SERVICE_TOKEN = Symbol('IOrderBuyerDataRetentionService');



// ADR-044 change proposals (#2333). `OrderChangesModule` is a LEAF module inside
// this context — a sibling context imports that, never `OrdersModule`, and
// reaches the record through `IOrderChangeService`, never the repository port.
export const ORDER_CHANGE_REPOSITORY_TOKEN = Symbol('OrderChangeRepositoryPort');
export const ORDER_CHANGE_SERVICE_TOKEN = Symbol('IOrderChangeService');

// Order holds (#2338, DESIGN §6.3 / REVIEW §3 H9). `OrderHoldsModule` is a LEAF
// module inside this context — #2339's service imports THAT, never
// `OrdersModule`, and a sibling context reaches holds through
// `IOrderHoldService` rather than the repository port.
export const ORDER_HOLD_REPOSITORY_TOKEN = Symbol('OrderHoldRepositoryPort');

// The cross-context seam for holds (#2339). Exported by `OrderHoldsModule` and
// re-exported through `OrdersModule`, so shipping's dispatch gate can inject it
// without deep-importing anything.
export const ORDER_HOLD_SERVICE_TOKEN = Symbol('IOrderHoldService');

/** #2340 — the `order_records.activeHoldReason` cache's only write statement. */
export const ORDER_HOLD_PROJECTION_REPOSITORY_TOKEN = Symbol('OrderHoldProjectionRepositoryPort');

/** #2340 — the bounded `orders.holds.reconcile` repair pass. */
export const ORDER_HOLD_PROJECTION_RECONCILE_SERVICE_TOKEN = Symbol(
  'IOrderHoldProjectionReconcileService'
);

/** Cleanup a cancelled order owes, shared by the operator and observed paths (#3540). */
export const ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN = Symbol('IOrderCancellationEffectsService');
export const ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN = Symbol(
  'IOrderSourceAmendmentEffectsService'
);

/**
 * Voids a cancelled order's bought labels (#3540, 4a). Bound by `ShippingModule`
 * and resolved lazily by the effects service - never injected, because shipping
 * imports orders and a constructor dependency would close the module cycle.
 */
export const ORDER_LABEL_VOIDER_TOKEN = Symbol('OrderLabelVoiderPort');

/** Fulfilment dispatch relay (#2401). `FulfillmentDispatchRelayService` binds here. */
export const FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN = Symbol('IFulfillmentDispatchRelayService');
// One per-order sales-document read (#2516, ADR-065).
export const SALES_DOCUMENT_VIEW_SERVICE_TOKEN = Symbol('ISalesDocumentViewService');
// Batch issuing (#3583): run records + queue read, and the service that runs a queue.
export const SALES_DOCUMENT_BATCH_RUN_REPOSITORY_TOKEN = Symbol(
  'SalesDocumentBatchRunRepositoryPort'
);
export const SALES_DOCUMENT_BATCH_SERVICE_TOKEN = Symbol('ISalesDocumentBatchService');
// Rule re-evaluation and the composer preview (#4488).
export const SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN = Symbol(
  'ISalesDocumentRuleReevaluationService'
);
// Data Coverage tax A/B/C detector (#2465).
export const TAX_COVERAGE_DETECTION_SERVICE_TOKEN = Symbol('ITaxCoverageDetectionService');
// Margin reads on net revenue + the no-cost coverage count (#3588, D27).
export const MARGIN_ANALYTICS_SERVICE_TOKEN = Symbol('IMarginAnalyticsService');
// Cost coverage + the missing-cost work list (#3588, mockup M30).
export const COST_COVERAGE_SERVICE_TOKEN = Symbol('ICostCoverageService');
export const ORDER_LINE_COST_SERVICE_TOKEN = Symbol('IOrderLineCostService');
// Bundle components for documents and the gift slot cost read (#3934).
export const ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN = Symbol('IOrderBundleDocumentService');
export const ORDER_GIFT_REPORT_READER_TOKEN = Symbol('OrderGiftReportReaderPort');
export const GIFT_REPORT_SERVICE_TOKEN = Symbol('IGiftReportService');
// Analytics display-currency conversion read model (#2458, ADR-064).
export const DISPLAY_CURRENCY_CONVERSION_SERVICE_TOKEN = Symbol(
  'IDisplayCurrencyConversionService'
);

/**
 * Binding token for the {@link InvoiceMarketplaceUploadRepositoryPort} (#3549):
 * the per-(invoice, target connection) state of attaching an issued document to
 * the marketplace order it was issued for. Lives in `orders`, not `invoicing`:
 * the service that writes it needs the order record, and `InvoicingModule` must
 * never import an orders token (the one-way edge the auto-issue trigger's F3
 * boot spec guards).
 */
export const INVOICE_MARKETPLACE_UPLOAD_REPOSITORY_TOKEN = Symbol(
  'InvoiceMarketplaceUploadRepositoryPort'
);

/** Binding token for the {@link IInvoiceMarketplaceUploadService} (#3549). */
export const INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN = Symbol('IInvoiceMarketplaceUploadService');
/** Manual "send this sales document to the buyer" for every provider (#3550). */
export const ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN = Symbol('IOrderDocumentEmailService');
/** Automatic buyer emails, opt-in per connection (#3554). */
export const BUYER_EMAIL_DELIVERY_REPOSITORY_TOKEN = Symbol('BuyerEmailDeliveryRepositoryPort');
export const BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN = Symbol('IBuyerEmailNotificationService');

// OpenLinker gift rules applied at ingestion (#3938).
export const ORDER_GIFT_SERVICE_TOKEN = Symbol('IOrderGiftService');
