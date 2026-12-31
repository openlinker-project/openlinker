/**
 * Orders Module
 *
 * NestJS module for orders functionality. Configures services and exports
 * the order sync service for use in other modules.
 *
 * @module libs/core/src/orders
 */
import { SalesSpacesModule } from '@openlinker/core/sales-spaces';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderSyncService } from './application/services/order-sync.service';
import { OrderIngestionService } from './application/services/order-ingestion.service';
import { OrderItemRefResolverService } from './application/services/order-item-ref-resolver.service';
import { OrderRecordService } from './application/services/order-record.service';
import { SalesDocumentViewService } from './application/services/sales-document-view.service';
import { OrderDocumentEmailService } from './application/services/order-document-email.service';
import { SalesDocumentBatchService } from './application/services/sales-document-batch.service';
import { SalesDocumentRuleReevaluationService } from './application/services/sales-document-rule-reevaluation.service';
import { SalesDocumentBatchRunRepository } from './infrastructure/persistence/repositories/sales-document-batch-run.repository';
import {
  SalesDocumentBatchRunItemOrmEntity,
  SalesDocumentBatchRunOrmEntity,
} from './infrastructure/persistence/entities/sales-document-batch-run.orm-entity';
import { OrderFxStampService } from './application/services/order-fx-stamp.service';
import { OrderFxRestatementService } from './application/services/order-fx-restatement.service';
import { OrderFxReadService } from './application/services/order-fx-read.service';
import { OrderDestinationRetryService } from './application/services/order-destination-retry.service';
import { SourceOrderFetchService } from './application/services/source-order-fetch.service';
import { OrderProvisioningResumeService } from './application/services/order-provisioning-resume.service';
import { OrderRoutingRetryService } from './application/services/order-routing-retry.service';
import { InvoiceMarketplaceUploadService } from './application/services/invoice-marketplace-upload.service';
import { InvoiceMarketplaceUploadOrmEntity } from './infrastructure/persistence/entities/invoice-marketplace-upload.orm-entity';
import { InvoiceMarketplaceUploadRepository } from './infrastructure/persistence/repositories/invoice-marketplace-upload.repository';
import { FulfillmentDispatchRelayService } from './application/services/fulfillment-dispatch-relay.service';
import { OrderCancellationEffectsService } from './application/services/order-cancellation-effects.service';
import { OrderSourceAmendmentEffectsService } from './application/services/order-source-amendment-effects.service';
import { OrderLifecycleRelayService } from './application/services/order-lifecycle-relay.service';
import { OrderShippingNoticeService } from './application/services/order-shipping-notice.service';
import { PaymentWritebackService } from './application/services/payment-writeback.service';
import { OrderRecordRepository } from './infrastructure/persistence/repositories/order-record.repository';
import { OrderLineItemRepository } from './infrastructure/persistence/repositories/order-line-item.repository';
import { OrderRecordOrmEntity } from './infrastructure/persistence/entities/order-record.orm-entity';
import { OrderParcelContextService } from './application/services/order-parcel-context.service';
import { OrderRefundService } from './application/services/order-refund.service';
import { OrderRefundObservationService } from './application/services/order-refund-observation.service';
import { OrderCancelPreflightService } from './application/services/order-cancel-preflight.service';
import { OrderRefundFeedService } from './application/services/order-refund-feed.service';
import { OrderRefundRelayService } from './application/services/order-refund-relay.service';
import { RefundRecordRepository } from './infrastructure/persistence/repositories/refund-record.repository';
import { RefundRecordOrmEntity } from './infrastructure/persistence/entities/refund-record.orm-entity';
import { OrderLineItemOrmEntity } from './infrastructure/persistence/entities/order-line-item.orm-entity';
import { OrderCancellationSignalRepository } from './infrastructure/persistence/repositories/order-cancellation-signal.repository';
import { OrderCancellationSignalOrmEntity } from './infrastructure/persistence/entities/order-cancellation-signal.orm-entity';
import { OrderUnmatchedLineAcceptanceOrmEntity } from './infrastructure/persistence/entities/order-unmatched-line-acceptance.orm-entity';
import { OrderUnmatchedLineAcceptanceRepository } from './infrastructure/persistence/repositories/order-unmatched-line-acceptance.repository';
import { OrderUnmatchedLinesService } from './application/services/order-unmatched-lines.service';
import { OrderColumnPresetRepository } from './infrastructure/persistence/repositories/order-column-preset.repository';
import { OrderColumnPresetOrmEntity } from './infrastructure/persistence/entities/order-column-preset.orm-entity';
import { OrderColumnPresetService } from './application/services/order-column-preset.service';
import { OrderNoteRepository } from './infrastructure/persistence/repositories/order-note.repository';
import { OrderNoteOrmEntity } from './infrastructure/persistence/entities/order-note.orm-entity';
import { BuyerEmailDeliveryOrmEntity } from './infrastructure/persistence/entities/buyer-email-delivery.orm-entity';
import { BuyerEmailDeliveryRepository } from './infrastructure/persistence/repositories/buyer-email-delivery.repository';
import { BuyerEmailNotificationService } from './application/services/buyer-email-notification.service';
import { OrderNoteRevisionOrmEntity } from './infrastructure/persistence/entities/order-note-revision.orm-entity';
import { OrderNoteService } from './application/services/order-note.service';
import { OrderTagRepository } from './infrastructure/persistence/repositories/order-tag.repository';
import { OrderTagOrmEntity } from './infrastructure/persistence/entities/order-tag.orm-entity';
import { OrderTagAssignmentOrmEntity } from './infrastructure/persistence/entities/order-tag-assignment.orm-entity';
import { OrderTagService } from './application/services/order-tag.service';
import { OrderExportRepository } from './infrastructure/persistence/repositories/order-export-run.repository';
import { OrderExportRunOrmEntity } from './infrastructure/persistence/entities/order-export-run.orm-entity';
import { OrderExportService } from './application/services/order-export.service';
import { OrderSearchTextReindexService } from './application/services/order-search-text-reindex.service';
import { BuyerDataRetentionService } from './application/services/buyer-data-retention.service';
import { OperationalSettingsModule } from '@openlinker/core/operational-settings';
import { OrderBuyerDataRetentionService } from './application/services/order-buyer-data-retention.service';
import { TaxRateBackfillService } from './application/services/tax-rate-backfill.service';
import { OrderTestFixtureService } from './application/services/order-test-fixture.service';
import { MarginAnalyticsService } from './application/services/margin-analytics.service';
import { CostCoverageService } from './application/services/cost-coverage.service';
import { OrderLineCostService } from './application/services/order-line-cost.service';
import { GiftReportService } from './application/services/gift-report.service';
import { OrderBundleDocumentService } from './application/services/order-bundle-document.service';
import { OrderGiftService } from './application/services/order-gift.service';
import { TaxCoverageDetectionService } from './application/services/tax-coverage-detection.service';
import { DisplayCurrencyConversionService } from './application/services/display-currency-conversion.service';
import {
  ORDER_SYNC_SERVICE_TOKEN,
  ORDER_INGESTION_SERVICE_TOKEN,
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  ORDER_FX_RESTATEMENT_SERVICE_TOKEN,
  ORDER_FX_STAMP_SERVICE_TOKEN,
  ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
  SOURCE_ORDER_FETCH_SERVICE_TOKEN,
  ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
  ORDER_ROUTING_RETRY_SERVICE_TOKEN,
  INVOICE_MARKETPLACE_UPLOAD_REPOSITORY_TOKEN,
  INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
  ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN,
  ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
  ORDER_SHIPPING_NOTICE_SERVICE_TOKEN,
  PAYMENT_WRITEBACK_SERVICE_TOKEN,
  ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN,
  ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
  ORDER_REFUND_RECORD_REPOSITORY_TOKEN,
  ORDER_PARCEL_CONTEXT_SERVICE_TOKEN,
  ORDER_REFUND_SERVICE_TOKEN,
  ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN,
  ORDER_REFUND_OBSERVATION_SERVICE_TOKEN,
  ORDER_REFUND_FEED_SERVICE_TOKEN,
  ORDER_REFUND_RELAY_SERVICE_TOKEN,
  ORDER_FX_READ_SERVICE_TOKEN,
  ORDER_LINE_ITEM_REPOSITORY_TOKEN,
  TAX_RATE_BACKFILL_SERVICE_TOKEN,
  ORDER_TEST_FIXTURE_SERVICE_TOKEN,
  FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN,
  SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
  MARGIN_ANALYTICS_SERVICE_TOKEN,
  COST_COVERAGE_SERVICE_TOKEN,
  ORDER_LINE_COST_SERVICE_TOKEN,
  ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
  GIFT_REPORT_SERVICE_TOKEN,
  ORDER_GIFT_REPORT_READER_TOKEN,
  ORDER_GIFT_SERVICE_TOKEN,
  ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
  BUYER_EMAIL_DELIVERY_REPOSITORY_TOKEN,
  BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN,
  SALES_DOCUMENT_BATCH_RUN_REPOSITORY_TOKEN,
  SALES_DOCUMENT_BATCH_SERVICE_TOKEN,
  SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
  TAX_COVERAGE_DETECTION_SERVICE_TOKEN,
  DISPLAY_CURRENCY_CONVERSION_SERVICE_TOKEN,
  ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN,
  UNMATCHED_LINE_ACCEPTANCE_REPOSITORY_TOKEN,
  ORDER_UNMATCHED_LINES_SERVICE_TOKEN,
  ORDER_COLUMN_PRESET_REPOSITORY_TOKEN,
  ORDER_COLUMN_PRESET_SERVICE_TOKEN,
  ORDER_NOTE_REPOSITORY_TOKEN,
  ORDER_NOTE_SERVICE_TOKEN,
  ORDER_TAG_REPOSITORY_TOKEN,
  ORDER_TAG_SERVICE_TOKEN,
  ORDER_EXPORT_REPOSITORY_TOKEN,
  ORDER_EXPORT_SERVICE_TOKEN,
  ORDER_SEARCH_TEXT_REINDEX_SERVICE_TOKEN,
  BUYER_DATA_RETENTION_SERVICE_TOKEN,
  ORDER_BUYER_DATA_RETENTION_SERVICE_TOKEN,
} from './orders.tokens';
import { OrderHoldsModule } from './order-holds.module';
import { OrderChangesModule } from './order-changes.module';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { SyncModule } from '@openlinker/core/sync';
import { ProductsModule } from '@openlinker/core/products';
import { MappingsModule } from '@openlinker/core/mappings';
// #2344: OL's own advisory reservation ledger, recorded at ingestion.
// One-way edge — `InventoryModule` imports none of `orders`.
import { InventoryModule } from '@openlinker/core/inventory';
import { CustomersModule } from '@openlinker/core/customers';
import { AutomationModule } from '@openlinker/core/automation';
import { PromotionsModule } from '@openlinker/core/promotions';
import { InvoicingModule } from '@openlinker/core/invoicing';
import { CurrencyModule } from '@openlinker/core/currency';
import { FulfillmentModule } from '@openlinker/core/fulfillment';
// #2516: the per-order sales-document projection reads the fiscal-registration
// records through `IFiscalRegistrationService`. FiscalizationModule imports
// InvoicingModule (never the reverse) and imports no orders module, so this
// edge adds no DI cycle - the same direction OrdersModule already takes into
// InvoicingModule above.
import { FiscalizationModule } from '@openlinker/core/fiscalization';
// #2516: the projection resolves the prospective document kind through
// `ISalesDocumentRulesService`. `sales-documents` is a sink with zero outbound
// edges to sibling core contexts, so importing it cannot close a cycle.
import {
  SalesDocumentsModule,
  SALES_DOCUMENT_ISSUED_LISTENER_TOKEN,
} from '@openlinker/core/sales-documents';
import { SalesDocumentIssuedAutomationListener } from './application/services/sales-document-issued-automation.listener';

// Re-export tokens for convenience
export { ORDER_SYNC_SERVICE_TOKEN } from './orders.tokens';

@Module({
  imports: [
    ConfigModule, // Required for OrderTestFixtureService's OL_ALLOW_TEST_FIXTURES read (#2855)
    TypeOrmModule.forFeature([
      OrderRecordOrmEntity,
      RefundRecordOrmEntity,
      OrderLineItemOrmEntity,
      OrderCancellationSignalOrmEntity,
      OrderUnmatchedLineAcceptanceOrmEntity,
      OrderColumnPresetOrmEntity,
      OrderNoteOrmEntity,
      BuyerEmailDeliveryOrmEntity,
      OrderNoteRevisionOrmEntity,
      OrderTagOrmEntity,
      OrderTagAssignmentOrmEntity,
      OrderExportRunOrmEntity,
      InvoiceMarketplaceUploadOrmEntity,
      SalesDocumentBatchRunOrmEntity,
      SalesDocumentBatchRunItemOrmEntity,
    ]),
    IntegrationsModule, // Required for INTEGRATIONS_SERVICE_TOKEN and ADAPTER_FACTORY_RESOLVER_TOKEN
    IdentifierMappingModule, // Required for IDENTIFIER_MAPPING_SERVICE_TOKEN
    SalesSpacesModule, // An order stays within its sales space (ADR-093)
    SyncModule, // Required for cursor repository, job queue, and locks
    ProductsModule, // Required for PRODUCT_VARIANT_REPOSITORY_TOKEN
    MappingsModule, // Required for MAPPING_CONFIG_SERVICE_TOKEN and FULFILLMENT_ROUTING_SERVICE_TOKEN
    InventoryModule, // Required for RESERVATION_SERVICE_TOKEN (#2344)
    CustomersModule, // Required for CUSTOMER_IDENTITY_RESOLVER_SERVICE_TOKEN
    OperationalSettingsModule, // Required for the buyer data retention rule defaults (#4289)
    // One-way edge (F3): OrderIngestionService injects AUTO_ISSUE_TRIGGER_SERVICE_TOKEN.
    // InvoicingModule does NOT import OrdersModule — its trigger service consumes
    // an orders runtime value (PAYMENT_STATUS) via a dependency-free leaf import,
    // never the orders barrel — so no module-graph cycle.
    InvoicingModule,
    // One-way edge (#2360): OrderRecordService injects
    // AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN to fire T5 `order.packed`.
    // AutomationModule does NOT import OrdersModule back — the T4 sweep composes
    // its own order read at the worker handler instead, so `automation` imports no
    // sibling context and there is no module cycle to survive (#2100's direction).
    AutomationModule,
    // #3935: gift promotions applied at ingestion. One-way: promotions imports nothing from orders.
    PromotionsModule,
    // One-way edge to a LEAF context (#2125): OrderFxStampService injects
    // CURRENCY_RATE_SERVICE_TOKEN + REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN.
    // `currency` imports no sibling core context, so no cycle is possible.
    // The module is deliberately static (never `forRoot`) so the provider
    // registry `@openlinker/integrations-fx` writes into is the one read here.
    CurrencyModule,
    // Order holds (#2338). A LEAF module in this same context, imported rather
    // than inlined so #2339's `OrderHoldService` — and anything else needing
    // only the hold seam — can take it WITHOUT the eight-context graph above.
    // The edge is directional: importing the leaf here does not give the leaf
    // any of these dependencies.
    OrderHoldsModule,
    // Leaf (#3540): an inbound cancel confirms an operator's open cancel request.
    OrderChangesModule,
    // One-way edge to a ZERO-SIBLING-EDGE LEAF (#2401): FulfillmentDispatchRelayService
    // injects FULFILLMENT_RELAY_GATE_SERVICE_TOKEN to take the work's at-most-once
    // dispatch-relay claim. `fulfillment` imports NO sibling core context at all
    // (barrel-purity.spec.ts pins it per leaf), so no cycle is possible — and the
    // direction is forced: firing the relay from `fulfillment` would mean importing
    // `@openlinker/core/orders` there, which two guards independently forbid.
    FulfillmentModule,
    FiscalizationModule,
    SalesDocumentsModule,
  ],
  providers: [
    // Provide classes directly first
    OrderSyncService,
    OrderIngestionService,
    OrderItemRefResolverService,
    OrderRecordService,
    SalesDocumentViewService,
    OrderDocumentEmailService,
    SalesDocumentBatchService,
    SalesDocumentBatchRunRepository,
    OrderFxStampService,
    OrderFxRestatementService,
    OrderDestinationRetryService,
    SourceOrderFetchService,
    OrderProvisioningResumeService,
    OrderLifecycleRelayService,
    PaymentWritebackService,
    OrderShippingNoticeService,
    OrderCancelPreflightService,
    OrderCancellationEffectsService,
    OrderSourceAmendmentEffectsService,
    FulfillmentDispatchRelayService,
    OrderRecordRepository,
    OrderFxReadService,
    OrderRefundService,
    OrderRefundObservationService,
    OrderRefundFeedService,
    OrderRefundRelayService,
    RefundRecordRepository,
    OrderLineItemRepository,
    TaxRateBackfillService,
    OrderTestFixtureService,
    TaxCoverageDetectionService,
    MarginAnalyticsService,
    CostCoverageService,
    OrderLineCostService,
    OrderBundleDocumentService,
    OrderGiftService,
    { provide: ORDER_GIFT_SERVICE_TOKEN, useExisting: OrderGiftService },
    DisplayCurrencyConversionService,
    OrderCancellationSignalRepository,
    OrderUnmatchedLineAcceptanceRepository,
    {
      provide: UNMATCHED_LINE_ACCEPTANCE_REPOSITORY_TOKEN,
      useExisting: OrderUnmatchedLineAcceptanceRepository,
    },
    OrderUnmatchedLinesService,
    { provide: ORDER_UNMATCHED_LINES_SERVICE_TOKEN, useExisting: OrderUnmatchedLinesService },
    OrderColumnPresetRepository,
    OrderColumnPresetService,
    OrderNoteRepository,
    OrderNoteService,
    OrderTagRepository,
    OrderTagService,
    OrderExportRepository,
    OrderExportService,
    OrderSearchTextReindexService,
    OrderBuyerDataRetentionService,
    // Then provide token bindings using useExisting
    {
      provide: ORDER_SYNC_SERVICE_TOKEN,
      useExisting: OrderSyncService,
    },
    {
      provide: ORDER_INGESTION_SERVICE_TOKEN,
      useExisting: OrderIngestionService,
    },
    {
      provide: ORDER_RECORD_REPOSITORY_TOKEN,
      useExisting: OrderRecordRepository,
    },
    {
      provide: ORDER_RECORD_SERVICE_TOKEN,
      useExisting: OrderRecordService,
    },
    {
      provide: ORDER_FX_STAMP_SERVICE_TOKEN,
      useExisting: OrderFxStampService,
    },
    {
      provide: ORDER_FX_RESTATEMENT_SERVICE_TOKEN,
      useExisting: OrderFxRestatementService,
    },
    {
      provide: ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
      useExisting: OrderDestinationRetryService,
    },
    {
      provide: SOURCE_ORDER_FETCH_SERVICE_TOKEN,
      useExisting: SourceOrderFetchService,
    },
    {
      // #2341 — beside the retry service because it takes the same seams
      // (record repository, identifier mapping, job enqueue), plus the record
      // SERVICE since #2588 review I-2, which needs the clock-stamping
      // `updateSyncStatus` to strand-mark withheld destinations.
      provide: ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
      useExisting: OrderProvisioningResumeService,
    },
    OrderRoutingRetryService,
    {
      // #3558 - re-routes a held order; reads the record repository, the
      // connection list (router selection) and the job queue.
      provide: ORDER_ROUTING_RETRY_SERVICE_TOKEN,
      useExisting: OrderRoutingRetryService,
    },
    InvoiceMarketplaceUploadRepository,
    {
      provide: INVOICE_MARKETPLACE_UPLOAD_REPOSITORY_TOKEN,
      useExisting: InvoiceMarketplaceUploadRepository,
    },
    InvoiceMarketplaceUploadService,
    {
      // #3549 - attaches an issued document to the marketplace order. In orders,
      // not invoicing: it needs the order record, and InvoicingModule must never
      // import an orders token.
      provide: INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
      useExisting: InvoiceMarketplaceUploadService,
    },
    {
      provide: ORDER_ITEM_REF_RESOLVER_SERVICE_TOKEN,
      useExisting: OrderItemRefResolverService,
    },
    {
      provide: ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
      useExisting: OrderLifecycleRelayService,
    },
    {
      provide: ORDER_SHIPPING_NOTICE_SERVICE_TOKEN,
      useExisting: OrderShippingNoticeService,
    },
    {
      provide: PAYMENT_WRITEBACK_SERVICE_TOKEN,
      useExisting: PaymentWritebackService,
    },
    {
      provide: ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN,
      useExisting: OrderCancellationEffectsService,
    },
    {
      provide: ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
      useExisting: OrderSourceAmendmentEffectsService,
    },
    {
      provide: FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN,
      useExisting: FulfillmentDispatchRelayService,
    },
    {
      provide: ORDER_REFUND_RECORD_REPOSITORY_TOKEN,
      useExisting: RefundRecordRepository,
    },
    {
      provide: ORDER_CANCELLATION_SIGNAL_REPOSITORY_TOKEN,
      useExisting: OrderCancellationSignalRepository,
    },
    OrderParcelContextService,
    {
      provide: ORDER_PARCEL_CONTEXT_SERVICE_TOKEN,
      useExisting: OrderParcelContextService,
    },
    {
      provide: ORDER_REFUND_SERVICE_TOKEN,
      useExisting: OrderRefundService,
    },
    {
      provide: ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN,
      useExisting: OrderCancelPreflightService,
    },
    {
      provide: ORDER_REFUND_OBSERVATION_SERVICE_TOKEN,
      useExisting: OrderRefundObservationService,
    },
    {
      provide: ORDER_REFUND_FEED_SERVICE_TOKEN,
      useExisting: OrderRefundFeedService,
    },
    {
      provide: ORDER_REFUND_RELAY_SERVICE_TOKEN,
      useExisting: OrderRefundRelayService,
    },
    {
      provide: ORDER_FX_READ_SERVICE_TOKEN,
      useExisting: OrderFxReadService,
    },
    {
      provide: ORDER_LINE_ITEM_REPOSITORY_TOKEN,
      useExisting: OrderLineItemRepository,
    },
    {
      provide: TAX_RATE_BACKFILL_SERVICE_TOKEN,
      useExisting: TaxRateBackfillService,
    },
    {
      provide: ORDER_TEST_FIXTURE_SERVICE_TOKEN,
      useExisting: OrderTestFixtureService,
    },
    {
      provide: ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
      useExisting: OrderDocumentEmailService,
    },
    BuyerEmailDeliveryRepository,
    {
      provide: BUYER_EMAIL_DELIVERY_REPOSITORY_TOKEN,
      useExisting: BuyerEmailDeliveryRepository,
    },
    BuyerEmailNotificationService,
    {
      provide: BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN,
      useExisting: BuyerEmailNotificationService,
    },
    // #3554: `invoicing` / `fiscalization` resolve this lazily (ModuleRef,
    // strict: false) to fire `order.document_issued`; no module edge back.
    SalesDocumentIssuedAutomationListener,
    {
      provide: SALES_DOCUMENT_ISSUED_LISTENER_TOKEN,
      useExisting: SalesDocumentIssuedAutomationListener,
    },
    {
      provide: SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
      useExisting: SalesDocumentViewService,
    },
    {
      provide: SALES_DOCUMENT_BATCH_RUN_REPOSITORY_TOKEN,
      useExisting: SalesDocumentBatchRunRepository,
    },
    {
      provide: SALES_DOCUMENT_BATCH_SERVICE_TOKEN,
      useExisting: SalesDocumentBatchService,
    },
    SalesDocumentRuleReevaluationService,
    {
      provide: SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
      useExisting: SalesDocumentRuleReevaluationService,
    },
    {
      provide: TAX_COVERAGE_DETECTION_SERVICE_TOKEN,
      useExisting: TaxCoverageDetectionService,
    },
    {
      provide: MARGIN_ANALYTICS_SERVICE_TOKEN,
      useExisting: MarginAnalyticsService,
    },
    {
      provide: COST_COVERAGE_SERVICE_TOKEN,
      useExisting: CostCoverageService,
    },
    {
      provide: ORDER_LINE_COST_SERVICE_TOKEN,
      useExisting: OrderLineCostService,
    },
    {
      provide: ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
      useExisting: OrderBundleDocumentService,
    },
    { provide: ORDER_GIFT_REPORT_READER_TOKEN, useExisting: OrderRecordRepository },
    GiftReportService,
    {
      provide: GIFT_REPORT_SERVICE_TOKEN,
      useExisting: GiftReportService,
    },
    {
      provide: DISPLAY_CURRENCY_CONVERSION_SERVICE_TOKEN,
      useExisting: DisplayCurrencyConversionService,
    },
    {
      provide: ORDER_COLUMN_PRESET_REPOSITORY_TOKEN,
      useExisting: OrderColumnPresetRepository,
    },
    {
      provide: ORDER_COLUMN_PRESET_SERVICE_TOKEN,
      useExisting: OrderColumnPresetService,
    },
    {
      provide: ORDER_NOTE_REPOSITORY_TOKEN,
      useExisting: OrderNoteRepository,
    },
    {
      provide: ORDER_NOTE_SERVICE_TOKEN,
      useExisting: OrderNoteService,
    },
    {
      provide: ORDER_TAG_REPOSITORY_TOKEN,
      useExisting: OrderTagRepository,
    },
    {
      provide: ORDER_TAG_SERVICE_TOKEN,
      useExisting: OrderTagService,
    },
    {
      provide: ORDER_EXPORT_REPOSITORY_TOKEN,
      useExisting: OrderExportRepository,
    },
    {
      provide: ORDER_EXPORT_SERVICE_TOKEN,
      useExisting: OrderExportService,
    },
    {
      provide: ORDER_SEARCH_TEXT_REINDEX_SERVICE_TOKEN,
      useExisting: OrderSearchTextReindexService,
    },
    BuyerDataRetentionService,
    {
      provide: BUYER_DATA_RETENTION_SERVICE_TOKEN,
      useExisting: BuyerDataRetentionService,
    },
    {
      provide: ORDER_BUYER_DATA_RETENTION_SERVICE_TOKEN,
      useExisting: OrderBuyerDataRetentionService,
    },
  ],
  exports: [
    OrderRecordService, // Export service class for direct injection
    OrderRefundService, // Export service class for direct injection
    ORDER_SYNC_SERVICE_TOKEN,
    ORDER_INGESTION_SERVICE_TOKEN,
    ORDER_RECORD_REPOSITORY_TOKEN,
    ORDER_RECORD_SERVICE_TOKEN,
    // Exported so the worker's `marketplace.order.fxStamp` + `.fxStampSweep`
    // handlers can inject the stamp seam (#2125).
    ORDER_FX_STAMP_SERVICE_TOKEN,
    ORDER_FX_RESTATEMENT_SERVICE_TOKEN,
    ORDER_DESTINATION_RETRY_SERVICE_TOKEN,
    SOURCE_ORDER_FETCH_SERVICE_TOKEN,
    ORDER_PROVISIONING_RESUME_SERVICE_TOKEN,
    ORDER_UNMATCHED_LINES_SERVICE_TOKEN,
    // Exported for the worker's inventory propagation handler (#3558).
    ORDER_ROUTING_RETRY_SERVICE_TOKEN,
    // Exported so the worker's upload handler and the API's status/retry routes
    // resolve it by token (#3549).
    INVOICE_MARKETPLACE_UPLOAD_SERVICE_TOKEN,
    ORDER_LIFECYCLE_RELAY_SERVICE_TOKEN,
    ORDER_SHIPPING_NOTICE_SERVICE_TOKEN,
    // Exported for the worker's writeback handler and the API's retry routes (#3963).
    PAYMENT_WRITEBACK_SERVICE_TOKEN,
    ORDER_CANCELLATION_EFFECTS_SERVICE_TOKEN,
    ORDER_CANCEL_PREFLIGHT_SERVICE_TOKEN,
    // Exported so the API's "Check again" / "Keep as is" routes reach it (#3961).
    ORDER_SOURCE_AMENDMENT_EFFECTS_SERVICE_TOKEN,
    FULFILLMENT_DISPATCH_RELAY_SERVICE_TOKEN,
    ORDER_PARCEL_CONTEXT_SERVICE_TOKEN,
    ORDER_REFUND_SERVICE_TOKEN,
    ORDER_REFUND_OBSERVATION_SERVICE_TOKEN,
    ORDER_REFUND_FEED_SERVICE_TOKEN,
    ORDER_FX_READ_SERVICE_TOKEN,
    // Exported so the worker's `orders.taxRate.backfill` handler can inject
    // the backfill seam (#2440).
    TAX_RATE_BACKFILL_SERVICE_TOKEN,
    // Exported so the API's orders controller can inject the test-fixture
    // seam (#2855).
    ORDER_TEST_FIXTURE_SERVICE_TOKEN,
    // Re-exported so a consumer of `OrdersModule` reaches the hold repository
    // without also importing `OrderHoldsModule` (#2338). It is the MODULE that
    // is re-exported, not the token: Nest refuses to export a provider it does
    // not own, and re-exporting an imported module is the supported way to pass
    // its exports through.
    OrderHoldsModule,
    // Exported so the API's orders controller can compose the per-order
    // sales-document projection for the list and the detail panel (#2516).
    SALES_DOCUMENT_VIEW_SERVICE_TOKEN,
    ORDER_DOCUMENT_EMAIL_SERVICE_TOKEN,
    // Read by the automation send-email executor and the order timeline (#3554).
    BUYER_EMAIL_NOTIFICATION_SERVICE_TOKEN,
    // Batch issuing (#3583): the worker's run handler and the API's batch
    // controller both drive a connection's queue through this seam.
    SALES_DOCUMENT_BATCH_SERVICE_TOKEN,
    // Rule re-evaluation (#4488): the worker's job handler and batch tick, and
    // the API's rules controller (enqueue + composer preview).
    SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
    // Exported so the `/analytics/coverage` endpoint (#2466) can inject the
    // tax A/B/C detector seam (#2465).
    TAX_COVERAGE_DETECTION_SERVICE_TOKEN,
    // Exported so `/analytics/margin*` and the no-cost coverage row can inject the margin reads (#3588).
    MARGIN_ANALYTICS_SERVICE_TOKEN,
    // Exported so `/products/cost-coverage` and the cost work list can inject the cost reads (#3588).
    COST_COVERAGE_SERVICE_TOKEN,
    ORDER_LINE_COST_SERVICE_TOKEN,
    ORDER_BUNDLE_DOCUMENT_SERVICE_TOKEN,
    // Exported so the `/analytics/gifts*` report reads can inject it (#3943).
    GIFT_REPORT_SERVICE_TOKEN,
    // Exported so the gift-rule dry run (apps/api) can preview a rule (#3938).
    ORDER_GIFT_SERVICE_TOKEN,
    // Exported so the `/analytics` display-currency read surface (a later
    // phase of #2452) can inject this seam (#2458, ADR-064).
    DISPLAY_CURRENCY_CONVERSION_SERVICE_TOKEN,
    // Exported so the API's orders controller can inject the column-preset
    // seam (#3530).
    ORDER_COLUMN_PRESET_SERVICE_TOKEN,
    // Exported so the API's orders controller AND the bench API module can
    // inject the note seam (#3531) — the bench reads packer-visible notes.
    ORDER_NOTE_SERVICE_TOKEN,
    // Exported so the API's orders controller can inject the tag seam (#3532).
    ORDER_TAG_SERVICE_TOKEN,
    // Exported so the API's export controller AND the worker's job handler
    // can inject the export seam (#3534).
    ORDER_EXPORT_SERVICE_TOKEN,
    // Exported so the worker's `maintenance` role can run the PII-mode
    // `searchText` reindex pass (#3507 G03-14).
    ORDER_SEARCH_TEXT_REINDEX_SERVICE_TOKEN,
    // Exported so the API's preview endpoint and the worker's `maintenance`
    // role can run the buyer data retention trial and sweep (#4289).
    BUYER_DATA_RETENTION_SERVICE_TOKEN,
    ORDER_BUYER_DATA_RETENTION_SERVICE_TOKEN,
  ],
})
export class OrdersModule {}
