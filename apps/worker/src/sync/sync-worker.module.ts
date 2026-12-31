/**
 * Sync Worker Module
 *
 * NestJS module for worker-specific sync functionality. Registers job intake
 * consumer, job runner, handler registry, job handlers, and handler registration service.
 *
 * @module apps/worker/src/sync
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RedisClientType } from 'redis';
import { createClient } from 'redis';
import {
  SyncModule,
  InboundRoutingPolicyService,
  InboundQueueDrainService,
  INBOUND_ROUTING_POLICY_TOKEN,
  INBOUND_QUEUE_DRAIN_SERVICE_TOKEN,
} from '@openlinker/core/sync';
import { EventsModule } from '@openlinker/core/events';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { ProductsModule } from '@openlinker/core/products';
import { InventoryModule } from '@openlinker/core/inventory';
import { AutomationModule } from '@openlinker/core/automation';
import { MailerTransportModule } from '@openlinker/core/mailer';
import { OperationalSettingsModule } from '@openlinker/core/operational-settings';
import { OrdersModule } from '@openlinker/core/orders';
import { ReturnsModule } from '@openlinker/core/returns';
import { BuyerMessagesModule } from '@openlinker/core/buyer-messages';
import { AnalyticsModule as CoreAnalyticsModule } from '@openlinker/core/analytics';
import { CurrencyModule } from '@openlinker/core/currency';
import { ListingsModule } from '@openlinker/core/listings/services';
import { MappingsModule } from '@openlinker/core/mappings';
import { ShippingModule } from '@openlinker/core/shipping';
import { FulfillmentModule } from '@openlinker/core/fulfillment';
import { InvoicingModule } from '@openlinker/core/invoicing';
import { FiscalizationModule } from '@openlinker/core/fiscalization';
import { WorkerContentModule } from '../content/worker-content.module';
import { PriceChangeObserverBindingModule } from './price-change-observer-binding.module';
import { JobIntakeConsumer } from './job-intake.consumer';
import { JOB_INTAKE_REDIS_CLIENT_BLOCKING_TOKEN } from './sync-worker.tokens';
import { SyncJobRunner } from './sync-job.runner';
import { SyncJobHandlerRegistry } from './handlers/sync-job-handler.registry';
import { InventoryPropagateToMarketplacesHandler } from './handlers/inventory-propagate-to-marketplaces.handler';
import { OrdersPollHandler } from './handlers/orders-poll.handler';
import { NotificationsDrainHandler } from './handlers/notifications-drain.handler';
import { OrdersImportHandler } from './handlers/orders-import.handler';
import { MarketplaceOrderSyncHandler } from './handlers/marketplace-order-sync.handler';
import { MarketplaceOrderFxStampHandler } from './handlers/marketplace-order-fx-stamp.handler';
import { MarketplaceOrderFxStampSweepHandler } from './handlers/marketplace-order-fx-stamp-sweep.handler';
import { OrdersTaxRateBackfillHandler } from './handlers/orders-tax-rate-backfill.handler';
import { MarketplaceOfferQuantityUpdateHandler } from './handlers/marketplace-offer-quantity-update.handler';
import { MarketplaceOfferQuantityReconcileHandler } from './handlers/marketplace-offer-quantity-reconcile.handler';
import { MarketplaceOfferFieldUpdateHandler } from './handlers/marketplace-offer-field-update.handler';
import { PriceChangeApplyHandler } from './handlers/price-change-apply.handler';
import { MarketplaceOfferCreateHandler } from './handlers/marketplace-offer-create.handler';
import { MarketplaceOfferPollCreationStatusHandler } from './handlers/marketplace-offer-poll-creation-status.handler';
import { MarketplaceOffersSyncHandler } from './handlers/marketplace-offers-sync.handler';
import { MarketplaceOfferStatusSyncHandler } from './handlers/marketplace-offer-status-sync.handler';
import { MarketplaceReturnsPollHandler } from './handlers/marketplace-returns-poll.handler';
import { MarketplaceBuyerMessagesPollHandler } from './handlers/marketplace-buyer-messages-poll.handler';
import { MarketplaceReturnSyncHandler } from './handlers/marketplace-return-sync.handler';
import { ReturnOrderLineResolverService } from './return-order-line-resolver.service';
import { MarketplaceReturnsStatusSyncHandler } from './handlers/marketplace-returns-status-sync.handler';
import { ReturnsOrphanReconcileHandler } from './handlers/returns-orphan-reconcile.handler';
import { MarketplaceOfferRefreshSnapshotHandler } from './handlers/marketplace-offer-refresh-snapshot.handler';
import { MarketplaceOfferStockRestoreHandler } from './handlers/marketplace-offer-stock-restore.handler';
import { MarketplaceOfferPauseStaleHandler } from './handlers/marketplace-offer-pause-stale.handler';
import { MarketplaceOfferPauseStaleSweepHandler } from './handlers/marketplace-offer-pause-stale-sweep.handler';
import { SubiektBridgeReachabilitySweepHandler } from './handlers/subiekt-bridge-reachability-sweep.handler';
import { OrderPaymentWritebackHandler } from './handlers/order-payment-writeback.handler';
import { MarketplaceShipmentStatusSyncHandler } from './handlers/marketplace-shipment-status-sync.handler';
import { MarketplaceShipmentSyncByExternalIdHandler } from './handlers/marketplace-shipment-sync-by-external-id.handler';
import { ShippingShipmentNotifyDispatchedHandler } from './handlers/shipping-shipment-notify-dispatched.handler';
import { ShippingCourierPickupStatusPollHandler } from './handlers/shipping-courier-pickup-status-poll.handler';
import { MarketplaceFulfillmentStatusSyncHandler } from './handlers/marketplace-fulfillment-status-sync.handler';
import { FulfillmentWorkStatusSyncHandler } from './handlers/fulfillment-work-status-sync.handler';
import { MasterProductSyncHandler } from './handlers/master-product-sync.handler';
import { MasterProductSyncBatchHandler } from './handlers/master-product-sync-batch.handler';
import { MasterInventorySyncHandler } from './handlers/master-inventory-sync.handler';
import { MasterInventorySyncBatchHandler } from './handlers/master-inventory-sync-batch.handler';
import { AutoMatchVariantsHandler } from './handlers/auto-match-variants.handler';
import { MasterInventorySyncAllHandler } from './handlers/master-inventory-sync-all.handler';
import { MasterProductSyncAllHandler } from './handlers/master-product-sync-all.handler';
import { MasterProductSyncDeltaHandler } from './handlers/master-product-sync-delta.handler';
import { MasterProductReconcileHandler } from './handlers/master-product-reconcile.handler';
import { InventoryProvenanceBackfillHandler } from './handlers/inventory-provenance-backfill.handler';
import { ReservationExpiryHandler } from './handlers/reservation-expiry.handler';
import { ReservationShortfallHandler } from './handlers/reservation-shortfall.handler';
import { ReservationConsumeHandler } from './handlers/reservation-consume.handler';
import { OrdersAwaitingShopResumeHandler } from './handlers/orders-awaiting-shop-resume.handler';
import { OrdersHoldsReconcileHandler } from './handlers/orders-holds-reconcile.handler';
import { PickupPointRefreshHandler } from './handlers/pickup-point-refresh.handler';
import { ShopProductPublishHandler } from './handlers/shop-product-publish.handler';
import { AutomationTriggerDeadlineSweepHandler } from './handlers/automation-trigger-deadline-sweep.handler';
import { ShopProductStatusSyncHandler } from './handlers/shop-product-status-sync.handler';
import { ShopCatalogueStreamHandler } from './handlers/shop-catalogue-stream.handler';
import { ShopProductLinkHandler } from './handlers/shop-product-link.handler';
import { DestinationTaxonomySyncHandler } from './handlers/destination-taxonomy-sync.handler';
import { InvoicingIssueHandler } from './handlers/invoicing-issue.handler';
import { InvoicingMarketplaceUploadHandler } from './handlers/invoicing-marketplace-upload.handler';
import { FiscalizationRegisterHandler } from './handlers/fiscalization-register.handler';
import { FiscalizationRegistrationReconcileHandler } from './handlers/fiscalization-registration-reconcile.handler';
import { RegulatoryStatusReconcileHandler } from './handlers/regulatory-status-reconcile.handler';
import { OfflineResubmitHandler } from './handlers/offline-resubmit.handler';
import { PendingRecoveryHandler } from './handlers/pending-recovery.handler';
import { FulfillmentWorkDispatchHandler } from './handlers/fulfillment-work-dispatch.handler';
import { FulfillmentWorkAutoDispatchHandler } from './handlers/fulfillment-work-auto-dispatch.handler';
import { FulfillmentWorkRouteHandler } from './handlers/fulfillment-work-route.handler';
import { FulfillmentWorkRelaySweepHandler } from './handlers/fulfillment-work-relay-sweep.handler';
import { FulfillmentWorkStatusPollHandler } from './handlers/fulfillment-work-status-poll.handler';
import { InventorySaleDecrementHandler } from './handlers/inventory-sale-decrement.handler';
import { FulfillmentWorkRerouteSweepHandler } from './handlers/fulfillment-work-reroute-sweep.handler';
import { InventorySaleDecrementReconcileSweepHandler } from './handlers/inventory-sale-decrement-reconcile-sweep.handler';
import { MarketplaceSourceFulfillmentStatusSyncHandler } from './handlers/marketplace-source-fulfillment-status-sync.handler';
import { FulfillmentWorkTimeoutSweepHandler } from './handlers/fulfillment-work-timeout-sweep.handler';
import { FulfillmentRoutingReapSweepHandler } from './handlers/fulfillment-routing-reap-sweep.handler';
import { SalesDocumentBatchRunHandler } from './handlers/sales-document-batch-run.handler';
import { SalesDocumentRulesReevaluateHandler } from './handlers/sales-document-rules-reevaluate.handler';
import { SalesDocumentBatchTickHandler } from './handlers/sales-document-batch-tick.handler';
import { PaymentStatusRefreshHandler } from './handlers/payment-status-refresh.handler';
import { AnalyticsCurrencyRecalculateHandler } from './handlers/analytics-currency-recalculate.handler';
import { OrdersExportHandler } from './handlers/orders-export.handler';
import { HandlerRegistrationService } from './handlers/handler-registration.service';

@Module({
  imports: [
    SyncModule, // Import SyncModule to access SYNC_JOB_REPOSITORY_TOKEN
    EventsModule, // #2301, D48 — exposes STREAM_DEAD_LETTERS_SERVICE_TOKEN for JobIntakeConsumer's poison-entry terminal write
    IntegrationsModule, // Import IntegrationsModule to access INTEGRATIONS_SERVICE_TOKEN
    IdentifierMappingModule, // Import IdentifierMappingModule to access IDENTIFIER_MAPPING_SERVICE_TOKEN
    ProductsModule, // Import ProductsModule to access PRODUCTS_SERVICE_TOKEN
    InventoryModule, // Import InventoryModule to access INVENTORY_SERVICE_TOKEN
    OperationalSettingsModule, // #2651 — operator-settable sweep budgets, read per tick by the sweep handlers
    OrdersModule, // Import OrdersModule to access ORDER_SYNC_SERVICE_TOKEN
    ListingsModule, // Import ListingsModule to access OFFER_MAPPING_SYNC_SERVICE_TOKEN
    // #3143 — binds PRICE_CHANGE_OBSERVER_TOKEN (owned by ProductsModule) to
    // ListingsModule's PriceChangeDetectionService, so MasterProductSyncService's
    // @Optional() injection resolves under this role.
    PriceChangeObserverBindingModule,
    BuyerMessagesModule, // #3608 - BUYER_MESSAGES_SERVICE_TOKEN for the poll handler
    ReturnsModule, // #2330 — exposes RETURN_INGESTION_SERVICE_TOKEN + RETURN_STATUS_SYNC_SERVICE_TOKEN
    MappingsModule, // #3651 — exposes FULFILLMENT_ROUTING_SERVICE_TOKEN for the auto-dispatch handler's parcel profile
    ShippingModule, // Import ShippingModule to access SHIPMENT_STATUS_SYNC_SERVICE_TOKEN (#838)
    // #2399 — exposes FULFILLMENT_HANDSHAKE_SERVICE_TOKEN. A leaf module: it
    // imports no sibling context, so this edge adds no cycle risk.
    FulfillmentModule,
    InvoicingModule, // OL #1120/#1121 — exposes INVOICE_SERVICE_TOKEN + AUTO_ISSUE_TRIGGER_SERVICE_TOKEN (OrderIngestionService) + REGULATORY_STATUS_RECONCILIATION_SERVICE_TOKEN
    FiscalizationModule, // #2156 — exposes FISCAL_REGISTRATION_SERVICE_TOKEN for the fiscalization.register handler
    WorkerContentModule, // Worker-side ContentModule for #737 — exposes CONTENT_SUGGESTION_SERVICE_TOKEN
    // #2360 — exposes AUTOMATION_RULES_SERVICE_TOKEN + AUTOMATION_TRIGGER_EMISSION_SERVICE_TOKEN
    // for `automation.trigger.deadlineSweep`. OrdersModule imports AutomationModule too (for T5's
    // write-site emission) but does not re-export it, and Nest imports are not transitive.
    AutomationModule,
    // The send-email automation step resolves MAILER_TOKEN lazily by token; without this
    // binding every worker-side firing (the deadline sweeps) ended `failed` (#3552).
    MailerTransportModule,
    CoreAnalyticsModule, // #2468 — exposes ANALYTICS_REMEDIATION_RUN_SERVICE_TOKEN for the analytics.currency.recalculate handler
    CurrencyModule, // #2468 — exposes REPORTING_CURRENCY_SETTINGS_SERVICE_TOKEN; OrdersModule imports it but does not re-export the token
  ],
  providers: [
    JobIntakeConsumer,
    SyncJobRunner,
    SyncJobHandlerRegistry,
    InventoryPropagateToMarketplacesHandler,
    OrdersPollHandler,
    // #4179 — pull-based inbound notifications. The routing policy is bound
    // host-side, as the API's WebhooksModule binds it; its only dependency is
    // JOB_ENQUEUE_TOKEN from SyncModule.
    InboundRoutingPolicyService,
    { provide: INBOUND_ROUTING_POLICY_TOKEN, useExisting: InboundRoutingPolicyService },
    InboundQueueDrainService,
    { provide: INBOUND_QUEUE_DRAIN_SERVICE_TOKEN, useExisting: InboundQueueDrainService },
    NotificationsDrainHandler,
    OrdersImportHandler,
    MarketplaceOrderSyncHandler,
    MarketplaceOrderFxStampHandler,
    MarketplaceOrderFxStampSweepHandler,
    OrdersTaxRateBackfillHandler,
    AnalyticsCurrencyRecalculateHandler,
    OrdersExportHandler,
    MarketplaceOfferQuantityUpdateHandler,
    MarketplaceOfferQuantityReconcileHandler,
    MarketplaceOfferFieldUpdateHandler,
    PriceChangeApplyHandler,
    MarketplaceOfferCreateHandler,
    MarketplaceOfferPollCreationStatusHandler,
    MarketplaceOffersSyncHandler,
    MarketplaceOfferStatusSyncHandler,
    MarketplaceReturnsPollHandler,
    MarketplaceBuyerMessagesPollHandler,
    MarketplaceReturnSyncHandler,
    // #3171 — the worker-side order read the returns context deliberately does
    // not take; the rule and the write live in core.
    ReturnOrderLineResolverService,
    MarketplaceReturnsStatusSyncHandler,
    ReturnsOrphanReconcileHandler,
    MarketplaceOfferRefreshSnapshotHandler,
    MarketplaceOfferStockRestoreHandler,
    MarketplaceOfferPauseStaleHandler,
    MarketplaceOfferPauseStaleSweepHandler,
    SubiektBridgeReachabilitySweepHandler,
    OrderPaymentWritebackHandler,
    MarketplaceShipmentStatusSyncHandler,
    MarketplaceShipmentSyncByExternalIdHandler,
    ShippingShipmentNotifyDispatchedHandler,
    ShippingCourierPickupStatusPollHandler,
    MarketplaceFulfillmentStatusSyncHandler,
    MarketplaceSourceFulfillmentStatusSyncHandler,
    FulfillmentWorkStatusSyncHandler,
    MasterProductSyncHandler,
    MasterProductSyncBatchHandler,
    MasterInventorySyncHandler,
    MasterInventorySyncBatchHandler,
    AutoMatchVariantsHandler,
    MasterInventorySyncAllHandler,
    MasterProductSyncAllHandler,
    MasterProductSyncDeltaHandler,
    MasterProductReconcileHandler,
    InventoryProvenanceBackfillHandler,
    ReservationExpiryHandler,
    ReservationShortfallHandler,
    ReservationConsumeHandler,
    OrdersHoldsReconcileHandler,
    OrdersAwaitingShopResumeHandler,
    PickupPointRefreshHandler,
    ShopProductPublishHandler,
    AutomationTriggerDeadlineSweepHandler,
    ShopProductStatusSyncHandler,
    ShopCatalogueStreamHandler,
    ShopProductLinkHandler,
    DestinationTaxonomySyncHandler,
    InvoicingIssueHandler,
    InvoicingMarketplaceUploadHandler,
    FiscalizationRegisterHandler,
    FiscalizationRegistrationReconcileHandler,
    RegulatoryStatusReconcileHandler,
    OfflineResubmitHandler,
    PendingRecoveryHandler,
    PaymentStatusRefreshHandler,
    FulfillmentWorkDispatchHandler,
    FulfillmentWorkAutoDispatchHandler,
    FulfillmentWorkRouteHandler,
    FulfillmentWorkTimeoutSweepHandler,
    FulfillmentRoutingReapSweepHandler,
    FulfillmentWorkRelaySweepHandler,
    FulfillmentWorkStatusPollHandler,
    SalesDocumentBatchTickHandler,
    SalesDocumentBatchRunHandler,
    SalesDocumentRulesReevaluateHandler,
    InventorySaleDecrementHandler,
    FulfillmentWorkRerouteSweepHandler,
    InventorySaleDecrementReconcileSweepHandler,
    HandlerRegistrationService,
    {
      // Dedicated client for JobIntakeConsumer's blocking XREADGROUP loop. On
      // the shared 'REDIS_CLIENT' the read held the connection for up to 5 s at
      // a time, so the cross-process rate limiter (and every lock and cache
      // call) queued behind it, timed out after 1 s and degraded to
      // per-process limiting. Closed by the consumer's onModuleDestroy.
      provide: JOB_INTAKE_REDIS_CLIENT_BLOCKING_TOKEN,
      useFactory: async (configService: ConfigService): Promise<RedisClientType> => {
        const client = createClient({
          socket: {
            host: configService.get<string>('REDIS_HOST', 'localhost'),
            port: configService.get<number>('REDIS_PORT', 6379),
          },
          password: configService.get<string>('REDIS_PASSWORD'),
          database: configService.get<number>('REDIS_DB', 0),
        });
        try {
          await client.connect();
        } catch (error) {
          throw new Error(
            `SyncWorkerModule: Failed to connect JOB_INTAKE_REDIS_CLIENT_BLOCKING: ${error instanceof Error ? error.message : String(error)}`
          );
        }
        return client as RedisClientType;
      },
      inject: [ConfigService],
    },
  ],
})
export class SyncWorkerModule {}

