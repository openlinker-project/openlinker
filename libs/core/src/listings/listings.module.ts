/**
 * Listings Module
 *
 * NestJS module for marketplace offer linking and mapping sync.
 *
 * @module libs/core/src/listings
 */
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IntegrationsModule } from '@openlinker/core/integrations';
import { IdentifierMappingModule } from '@openlinker/core/identifier-mapping';
import { IdentifierMappingOrmEntity } from '@openlinker/core/identifier-mapping/orm-entities';
import { ProductsModule } from '@openlinker/core/products';
import { InventoryModule } from '@openlinker/core/inventory';
import { OrdersModule } from '@openlinker/core/orders';
import { MappingsModule } from '@openlinker/core/mappings';
import { SyncModule } from '@openlinker/core/sync';
// #2348 — the cancellation sequence asks `IShipmentQueryService` whether the
// order's goods already shipped (`Shipment.reservationConsumedAt`). ACYCLIC and
// must stay so: no core module imports `ListingsModule`, and `shipping` must
// never import `listings` back — `ShippingModule` already carries the same
// standing rule about `inventory`. Note where that is ENFORCED: no script
// covers this pair (`check-cross-context-imports` polices symbol SHAPES, not
// module direction), so a cycle introduced here surfaces as a DI failure on the
// app-boot integration specs, not as a lint error.
import { ShippingModule } from '@openlinker/core/shipping';
import { OfferLinkingService } from './application/services/offer-linking.service';
import { OfferMappingSyncService } from './application/services/offer-mapping-sync.service';
import { OfferMappingsService } from './application/services/offer-mappings.service';
import { CategoryResolutionService } from './application/services/category-resolution.service';
import { AttributeProjectionService } from './application/services/attribute-projection.service';
import { BundleOfferPreviewService } from './application/services/bundle-offer-preview.service';
import { AttributeProjectionPreviewService } from './application/services/attribute-projection-preview.service';
import { OfferMappingRepository } from './infrastructure/persistence/repositories/offer-mapping.repository';
import { ShopProductMappingRepository } from './infrastructure/persistence/repositories/shop-product-mapping.repository';
import { PublishedVariantsService } from './application/services/published-variants.service';
import { ShopProductMappingsService } from './application/services/shop-product-mappings.service';
import { OfferCreationRecordOrmEntity } from './infrastructure/persistence/entities/offer-creation-record.orm-entity';
import { OfferCreationRecordRepository } from './infrastructure/persistence/repositories/offer-creation-record.repository';
import { BulkListingBatchOrmEntity } from './infrastructure/persistence/entities/bulk-listing-batch.orm-entity';
import { BulkListingBatchRepository } from './infrastructure/persistence/repositories/bulk-listing-batch.repository';
import { BulkBatchAdvancementOrmEntity } from './infrastructure/persistence/entities/bulk-batch-advancement.orm-entity';
import { BulkBatchAdvancementRepository } from './infrastructure/persistence/repositories/bulk-batch-advancement.repository';
import { BulkListingProgressService } from './application/services/bulk-listing-progress.service';
import { OfferBuilderService } from './application/services/offer-builder.service';
import { OfferCreationExecutionService } from './application/services/offer-creation-execution.service';
import { ListingCreationRecordOrmEntity } from './infrastructure/persistence/entities/listing-creation-record.orm-entity';
import { ListingCreationRecordRepository } from './infrastructure/persistence/repositories/listing-creation-record.repository';
import { ProductPublishBuilderService } from './application/services/product-publish-builder.service';
import { ProductPublishExecutionService } from './application/services/product-publish-execution.service';
import { ProductPublishEnqueueService } from './application/services/product-publish-enqueue.service';
import { ListingCreationQueryService } from './application/services/listing-creation-query.service';
import { BulkShopPublishSubmitService } from './application/services/bulk-shop-publish-submit.service';
import { BulkShopPublishRetryService } from './application/services/bulk-shop-publish-retry.service';
import { ShopStatusSyncService } from './application/services/shop-status-sync.service';
import { ShopProductStatusSnapshotOrmEntity } from './infrastructure/persistence/entities/shop-product-status-snapshot.orm-entity';
import { ShopProductStatusSnapshotRepository } from './infrastructure/persistence/repositories/shop-product-status-snapshot.repository';
import { ListingSaleHoldOrmEntity } from './infrastructure/persistence/entities/listing-sale-hold.orm-entity';
import { ListingSaleHoldRepository } from './infrastructure/persistence/repositories/listing-sale-hold.repository';
import { ListingSaleStatusService } from './application/services/listing-sale-status.service';
import { CatalogueStreamItemOrmEntity } from './infrastructure/persistence/entities/catalogue-stream-item.orm-entity';
import { CatalogueStreamRepository } from './infrastructure/persistence/repositories/catalogue-stream.repository';
import { CatalogueStreamService } from './application/services/catalogue-stream.service';
import { ShopProductLinkCheckOrmEntity } from './infrastructure/persistence/entities/shop-product-link-check.orm-entity';
import { ShopProductLinkOrmEntity } from './infrastructure/persistence/entities/shop-product-link.orm-entity';
import { ShopProductLinkCheckRepository } from './infrastructure/persistence/repositories/shop-product-link-check.repository';
import { ShopProductLinkRepository } from './infrastructure/persistence/repositories/shop-product-link.repository';
import { ShopProductLinkRunService } from './application/services/shop-product-link-run.service';
import { ShopProductLinkService } from './application/services/shop-product-link.service';
import { SellerPoliciesCacheOrmEntity } from './infrastructure/persistence/entities/seller-policies-cache.orm-entity';
import { SellerPoliciesCacheRepository } from './infrastructure/persistence/repositories/seller-policies-cache.repository';
import { SellerPoliciesService } from './application/services/seller-policies.service';
import { ResponsibleProducerService } from './application/services/responsible-producer.service';
import { DeliveryPriceListService } from './application/services/delivery-price-list.service';
import { DescriptionFormatReadService } from './application/services/description-format-read.service';
import { ShopCategoryBrowseService } from './application/services/shop-category-browse.service';
import { DestinationTaxonomyService } from './application/services/destination-taxonomy.service';
import { DestinationCategoryRepository } from './infrastructure/persistence/repositories/destination-category.repository';
import { DestinationCategoryOrmEntity } from './infrastructure/persistence/entities/destination-category.orm-entity';
import { ShopAttributeReadService } from './application/services/shop-attribute-read.service';
import { OfferCreationEnqueueService } from './application/services/offer-creation-enqueue.service';
import { BulkListingSubmitService } from './application/services/bulk-listing-submit.service';
import { BulkListingRetryService } from './application/services/bulk-listing-retry.service';
import { OfferStatusPollService } from './application/services/offer-status-poll.service';
import { OfferStatusSyncService } from './application/services/offer-status-sync.service';
import { OfferQuantityAckReconcileService } from './application/services/offer-quantity-ack-reconcile.service';
import { OfferStatusReadService } from './application/services/offer-status-read.service';
import { OfferCommercialReadService } from './application/services/offer-commercial-read.service';
import { OfferStockRestoreService } from './application/services/offer-stock-restore.service';
import { OfferStatusSnapshotOrmEntity } from './infrastructure/persistence/entities/offer-status-snapshot.orm-entity';
import { OfferStatusSnapshotRepository } from './infrastructure/persistence/repositories/offer-status-snapshot.repository';
import { OfferCommercialSnapshotOrmEntity } from './infrastructure/persistence/entities/offer-commercial-snapshot.orm-entity';
import { OfferCommercialSnapshotRepository } from './infrastructure/persistence/repositories/offer-commercial-snapshot.repository';
import { StaleOfferPauseService } from './application/services/stale-offer-pause.service';
import { CoverageGapReadService } from './application/services/coverage-gap-read.service';
import { StockAtRiskReadService } from './application/services/stock-at-risk-read.service';
import { PriceChangeEpisodeOrmEntity } from './infrastructure/persistence/entities/price-change-episode.orm-entity';
import { PriceChangeEpisodeRepository } from './infrastructure/persistence/repositories/price-change-episode.repository';
import { PriceChangeDetectionService } from './application/services/price-change-detection.service';
import { PriceChangeAutoAppliedLogOrmEntity } from './infrastructure/persistence/entities/price-change-auto-applied-log.orm-entity';
import { PriceChangeAutoAppliedLogRepository } from './infrastructure/persistence/repositories/price-change-auto-applied-log.repository';
import { PriceChangeApplyService } from './application/services/price-change-apply.service';
import { PriceChangesService } from './application/services/price-changes.service';
import { DestinationCurrencyResolutionService } from './application/services/destination-currency-resolution.service';
import {
  OFFER_LINKING_SERVICE_TOKEN,
  OFFER_MAPPING_SYNC_SERVICE_TOKEN,
  OFFER_MAPPINGS_SERVICE_TOKEN,
  OFFER_MAPPING_REPOSITORY_TOKEN,
  OFFER_CREATION_RECORD_REPOSITORY_TOKEN,
  BULK_LISTING_BATCH_REPOSITORY_TOKEN,
  BULK_BATCH_ADVANCEMENT_REPOSITORY_TOKEN,
  BULK_LISTING_PROGRESS_SERVICE_TOKEN,
  CATEGORY_RESOLUTION_SERVICE_TOKEN,
  ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
  ATTRIBUTE_PROJECTION_PREVIEW_SERVICE_TOKEN,
  BUNDLE_OFFER_PREVIEW_SERVICE_TOKEN,
  OFFER_BUILDER_SERVICE_TOKEN,
  OFFER_CREATION_EXECUTION_SERVICE_TOKEN,
  OFFER_CREATION_ENQUEUE_SERVICE_TOKEN,
  BULK_LISTING_SUBMIT_SERVICE_TOKEN,
  BULK_LISTING_RETRY_SERVICE_TOKEN,
  OFFER_STATUS_POLL_SERVICE_TOKEN,
  OFFER_STATUS_SYNC_SERVICE_TOKEN,
  OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN,
  OFFER_STATUS_READ_SERVICE_TOKEN,
  OFFER_COMMERCIAL_READ_SERVICE_TOKEN,
  OFFER_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
  OFFER_COMMERCIAL_SNAPSHOT_REPOSITORY_TOKEN,
  SELLER_POLICIES_SERVICE_TOKEN,
  SELLER_POLICIES_CACHE_TOKEN,
  RESPONSIBLE_PRODUCER_SERVICE_TOKEN,
  DELIVERY_PRICE_LIST_SERVICE_TOKEN,
  OFFER_STOCK_RESTORE_SERVICE_TOKEN,
  LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
  PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN,
  PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN,
  PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN,
  LISTING_CREATION_QUERY_SERVICE_TOKEN,
  BULK_SHOP_PUBLISH_SUBMIT_SERVICE_TOKEN,
  DESCRIPTION_FORMAT_READ_SERVICE_TOKEN,
  SHOP_CATEGORY_BROWSE_SERVICE_TOKEN,
  BULK_SHOP_PUBLISH_RETRY_SERVICE_TOKEN,
  SHOP_STATUS_SYNC_SERVICE_TOKEN,
  SHOP_PRODUCT_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
  SHOP_ATTRIBUTE_READ_SERVICE_TOKEN,
  SHOP_PRODUCT_MAPPING_REPOSITORY_TOKEN,
  PUBLISHED_VARIANTS_SERVICE_TOKEN,
  SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN,
  STALE_OFFER_PAUSE_SERVICE_TOKEN,
  LISTING_SALE_HOLD_REPOSITORY_TOKEN,
  LISTING_SALE_STATUS_SERVICE_TOKEN,
  CATALOGUE_STREAM_REPOSITORY_TOKEN,
  CATALOGUE_STREAM_SERVICE_TOKEN,
  SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_REPOSITORY_TOKEN,
  SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN,
  SHOP_PRODUCT_LINK_SERVICE_TOKEN,
  COVERAGE_GAP_READ_SERVICE_TOKEN,
  STOCK_AT_RISK_READ_SERVICE_TOKEN,
  DESTINATION_TAXONOMY_SERVICE_TOKEN,
  DESTINATION_CATEGORY_REPOSITORY_TOKEN,
  PRICE_CHANGE_EPISODE_REPOSITORY_TOKEN,
  PRICE_CHANGE_DETECTION_SERVICE_TOKEN,
  PRICE_CHANGE_AUTO_APPLIED_LOG_REPOSITORY_TOKEN,
  PRICE_CHANGE_APPLY_SERVICE_TOKEN,
  PRICE_CHANGES_SERVICE_TOKEN,
  DESTINATION_CURRENCY_RESOLUTION_SERVICE_TOKEN,
} from './listings.tokens';

// Re-export tokens for convenience
export {
  OFFER_LINKING_SERVICE_TOKEN,
  OFFER_MAPPING_SYNC_SERVICE_TOKEN,
  OFFER_MAPPINGS_SERVICE_TOKEN,
  OFFER_MAPPING_REPOSITORY_TOKEN,
  OFFER_CREATION_RECORD_REPOSITORY_TOKEN,
  BULK_LISTING_BATCH_REPOSITORY_TOKEN,
  BULK_BATCH_ADVANCEMENT_REPOSITORY_TOKEN,
  BULK_LISTING_PROGRESS_SERVICE_TOKEN,
  CATEGORY_RESOLUTION_SERVICE_TOKEN,
  ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
  OFFER_BUILDER_SERVICE_TOKEN,
  OFFER_CREATION_EXECUTION_SERVICE_TOKEN,
  OFFER_CREATION_ENQUEUE_SERVICE_TOKEN,
  BULK_LISTING_SUBMIT_SERVICE_TOKEN,
  BULK_LISTING_RETRY_SERVICE_TOKEN,
  OFFER_STATUS_POLL_SERVICE_TOKEN,
  OFFER_STATUS_SYNC_SERVICE_TOKEN,
  OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN,
  OFFER_STATUS_READ_SERVICE_TOKEN,
  OFFER_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
  OFFER_COMMERCIAL_SNAPSHOT_REPOSITORY_TOKEN,
  SELLER_POLICIES_SERVICE_TOKEN,
  SELLER_POLICIES_CACHE_TOKEN,
  RESPONSIBLE_PRODUCER_SERVICE_TOKEN,
  DELIVERY_PRICE_LIST_SERVICE_TOKEN,
  OFFER_STOCK_RESTORE_SERVICE_TOKEN,
  LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
  PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN,
  PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN,
  PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN,
  LISTING_CREATION_QUERY_SERVICE_TOKEN,
  BULK_SHOP_PUBLISH_SUBMIT_SERVICE_TOKEN,
  SHOP_CATEGORY_BROWSE_SERVICE_TOKEN,
  BULK_SHOP_PUBLISH_RETRY_SERVICE_TOKEN,
  SHOP_STATUS_SYNC_SERVICE_TOKEN,
  SHOP_PRODUCT_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
  SHOP_ATTRIBUTE_READ_SERVICE_TOKEN,
  SHOP_PRODUCT_MAPPING_REPOSITORY_TOKEN,
  PUBLISHED_VARIANTS_SERVICE_TOKEN,
  SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN,
  STALE_OFFER_PAUSE_SERVICE_TOKEN,
  LISTING_SALE_HOLD_REPOSITORY_TOKEN,
  LISTING_SALE_STATUS_SERVICE_TOKEN,
  COVERAGE_GAP_READ_SERVICE_TOKEN,
  STOCK_AT_RISK_READ_SERVICE_TOKEN,
} from './listings.tokens';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      IdentifierMappingOrmEntity,
      OfferCreationRecordOrmEntity,
      ListingCreationRecordOrmEntity,
      BulkListingBatchOrmEntity,
      BulkBatchAdvancementOrmEntity,
      SellerPoliciesCacheOrmEntity,
      OfferStatusSnapshotOrmEntity,
      OfferCommercialSnapshotOrmEntity,
      ShopProductStatusSnapshotOrmEntity,
      ListingSaleHoldOrmEntity,
      CatalogueStreamItemOrmEntity,
      ShopProductLinkCheckOrmEntity,
      ShopProductLinkOrmEntity,
      DestinationCategoryOrmEntity,
      PriceChangeEpisodeOrmEntity,
      PriceChangeAutoAppliedLogOrmEntity,
    ]),
    IntegrationsModule,
    IdentifierMappingModule,
    ProductsModule,
    // Per-variant master stock for multi-variant bulk-offer expansion (#824).
    // No DI cycle: at the NestJS module layer InventoryModule does not import
    // ListingsModule, and the documented `inventory → listings` edge is a
    // type/token-only import. App-boot integration tests verify the resolved graph.
    InventoryModule,
    // Order-cancellation stock-restore (#1146) reads the order record via
    // IOrderRecordService. Token/interface-only cross-context edge; OrdersModule
    // does not import ListingsModule, so no DI cycle at the module-graph layer.
    OrdersModule,
    MappingsModule,
    SyncModule,
    ShippingModule,
  ],
  providers: [
    OfferLinkingService,
    OfferMappingSyncService,
    OfferMappingsService,
    CategoryResolutionService,
    AttributeProjectionService,
    AttributeProjectionPreviewService,
    BundleOfferPreviewService,
    OfferMappingRepository,
    OfferCreationRecordRepository,
    BulkListingBatchRepository,
    BulkBatchAdvancementRepository,
    BulkListingProgressService,
    OfferBuilderService,
    OfferCreationExecutionService,
    ListingCreationRecordRepository,
    ProductPublishBuilderService,
    ProductPublishExecutionService,
    ProductPublishEnqueueService,
    ListingCreationQueryService,
    BulkShopPublishSubmitService,
    BulkShopPublishRetryService,
    ShopStatusSyncService,
    ShopProductStatusSnapshotRepository,
    ListingSaleHoldRepository,
    ListingSaleStatusService,
    CatalogueStreamRepository,
    CatalogueStreamService,
    ShopProductLinkCheckRepository,
    ShopProductLinkRepository,
    ShopProductLinkService,
    ShopProductLinkRunService,
    OfferCreationEnqueueService,
    BulkListingSubmitService,
    BulkListingRetryService,
    OfferStatusPollService,
    OfferStatusSyncService,
    OfferQuantityAckReconcileService,
    OfferStatusReadService,
    OfferCommercialReadService,
    OfferStatusSnapshotRepository,
    OfferCommercialSnapshotRepository,
    SellerPoliciesCacheRepository,
    SellerPoliciesService,
    ResponsibleProducerService,
    DeliveryPriceListService,
    DescriptionFormatReadService,
    ShopCategoryBrowseService,
    DestinationTaxonomyService,
    DestinationCategoryRepository,
    ShopAttributeReadService,
    OfferStockRestoreService,
    ShopProductMappingRepository,
    PublishedVariantsService,
    ShopProductMappingsService,
    StaleOfferPauseService,
    CoverageGapReadService,
    StockAtRiskReadService,
    PriceChangeEpisodeRepository,
    {
      provide: PRICE_CHANGE_EPISODE_REPOSITORY_TOKEN,
      useExisting: PriceChangeEpisodeRepository,
    },
    DestinationCurrencyResolutionService,
    {
      provide: DESTINATION_CURRENCY_RESOLUTION_SERVICE_TOKEN,
      useExisting: DestinationCurrencyResolutionService,
    },
    PriceChangeDetectionService,
    {
      provide: PRICE_CHANGE_DETECTION_SERVICE_TOKEN,
      useExisting: PriceChangeDetectionService,
    },
    PriceChangeAutoAppliedLogRepository,
    {
      provide: PRICE_CHANGE_AUTO_APPLIED_LOG_REPOSITORY_TOKEN,
      useExisting: PriceChangeAutoAppliedLogRepository,
    },
    PriceChangeApplyService,
    {
      provide: PRICE_CHANGE_APPLY_SERVICE_TOKEN,
      useExisting: PriceChangeApplyService,
    },
    PriceChangesService,
    {
      provide: PRICE_CHANGES_SERVICE_TOKEN,
      useExisting: PriceChangesService,
    },
    {
      provide: OFFER_LINKING_SERVICE_TOKEN,
      useExisting: OfferLinkingService,
    },
    {
      provide: SHOP_PRODUCT_MAPPING_REPOSITORY_TOKEN,
      useExisting: ShopProductMappingRepository,
    },
    {
      provide: PUBLISHED_VARIANTS_SERVICE_TOKEN,
      useExisting: PublishedVariantsService,
    },
    {
      provide: SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN,
      useExisting: ShopProductMappingsService,
    },
    {
      provide: OFFER_MAPPING_SYNC_SERVICE_TOKEN,
      useExisting: OfferMappingSyncService,
    },
    {
      provide: OFFER_MAPPINGS_SERVICE_TOKEN,
      useExisting: OfferMappingsService,
    },
    {
      provide: OFFER_MAPPING_REPOSITORY_TOKEN,
      useExisting: OfferMappingRepository,
    },
    {
      provide: OFFER_CREATION_RECORD_REPOSITORY_TOKEN,
      useExisting: OfferCreationRecordRepository,
    },
    {
      provide: BULK_LISTING_BATCH_REPOSITORY_TOKEN,
      useExisting: BulkListingBatchRepository,
    },
    {
      provide: BULK_BATCH_ADVANCEMENT_REPOSITORY_TOKEN,
      useExisting: BulkBatchAdvancementRepository,
    },
    {
      provide: BULK_LISTING_PROGRESS_SERVICE_TOKEN,
      useExisting: BulkListingProgressService,
    },
    {
      provide: CATEGORY_RESOLUTION_SERVICE_TOKEN,
      useExisting: CategoryResolutionService,
    },
    {
      provide: ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
      useExisting: AttributeProjectionService,
    },
    {
      provide: ATTRIBUTE_PROJECTION_PREVIEW_SERVICE_TOKEN,
      useExisting: AttributeProjectionPreviewService,
    },
    {
      provide: BUNDLE_OFFER_PREVIEW_SERVICE_TOKEN,
      useExisting: BundleOfferPreviewService,
    },
    {
      provide: OFFER_BUILDER_SERVICE_TOKEN,
      useExisting: OfferBuilderService,
    },
    {
      provide: OFFER_CREATION_EXECUTION_SERVICE_TOKEN,
      useExisting: OfferCreationExecutionService,
    },
    {
      provide: LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
      useExisting: ListingCreationRecordRepository,
    },
    {
      provide: PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN,
      useExisting: ProductPublishBuilderService,
    },
    {
      provide: PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN,
      useExisting: ProductPublishExecutionService,
    },
    {
      provide: PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN,
      useExisting: ProductPublishEnqueueService,
    },
    {
      provide: LISTING_CREATION_QUERY_SERVICE_TOKEN,
      useExisting: ListingCreationQueryService,
    },
    {
      provide: BULK_SHOP_PUBLISH_SUBMIT_SERVICE_TOKEN,
      useExisting: BulkShopPublishSubmitService,
    },
    {
      provide: BULK_SHOP_PUBLISH_RETRY_SERVICE_TOKEN,
      useExisting: BulkShopPublishRetryService,
    },
    {
      provide: SHOP_STATUS_SYNC_SERVICE_TOKEN,
      useExisting: ShopStatusSyncService,
    },
    {
      provide: SHOP_PRODUCT_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
      useExisting: ShopProductStatusSnapshotRepository,
    },
    {
      provide: LISTING_SALE_HOLD_REPOSITORY_TOKEN,
      useExisting: ListingSaleHoldRepository,
    },
    {
      provide: LISTING_SALE_STATUS_SERVICE_TOKEN,
      useExisting: ListingSaleStatusService,
    },
    {
      provide: CATALOGUE_STREAM_REPOSITORY_TOKEN,
      useExisting: CatalogueStreamRepository,
    },
    {
      provide: CATALOGUE_STREAM_SERVICE_TOKEN,
      useExisting: CatalogueStreamService,
    },
    {
      provide: SHOP_PRODUCT_LINK_CHECK_REPOSITORY_TOKEN,
      useExisting: ShopProductLinkCheckRepository,
    },
    {
      provide: SHOP_PRODUCT_LINK_REPOSITORY_TOKEN,
      useExisting: ShopProductLinkRepository,
    },
    {
      provide: SHOP_PRODUCT_LINK_SERVICE_TOKEN,
      useExisting: ShopProductLinkService,
    },
    {
      provide: SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN,
      useExisting: ShopProductLinkRunService,
    },
    {
      provide: OFFER_CREATION_ENQUEUE_SERVICE_TOKEN,
      useExisting: OfferCreationEnqueueService,
    },
    {
      provide: BULK_LISTING_SUBMIT_SERVICE_TOKEN,
      useExisting: BulkListingSubmitService,
    },
    {
      provide: BULK_LISTING_RETRY_SERVICE_TOKEN,
      useExisting: BulkListingRetryService,
    },
    {
      provide: OFFER_STATUS_POLL_SERVICE_TOKEN,
      useExisting: OfferStatusPollService,
    },
    {
      provide: OFFER_STATUS_SYNC_SERVICE_TOKEN,
      useExisting: OfferStatusSyncService,
    },
    {
      provide: OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN,
      useExisting: OfferQuantityAckReconcileService,
    },
    {
      provide: OFFER_STATUS_READ_SERVICE_TOKEN,
      useExisting: OfferStatusReadService,
    },
    {
      provide: OFFER_COMMERCIAL_READ_SERVICE_TOKEN,
      useExisting: OfferCommercialReadService,
    },
    {
      provide: OFFER_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
      useExisting: OfferStatusSnapshotRepository,
    },
    {
      provide: OFFER_COMMERCIAL_SNAPSHOT_REPOSITORY_TOKEN,
      useExisting: OfferCommercialSnapshotRepository,
    },
    {
      provide: SELLER_POLICIES_CACHE_TOKEN,
      useExisting: SellerPoliciesCacheRepository,
    },
    {
      provide: SELLER_POLICIES_SERVICE_TOKEN,
      useExisting: SellerPoliciesService,
    },
    {
      provide: RESPONSIBLE_PRODUCER_SERVICE_TOKEN,
      useExisting: ResponsibleProducerService,
    },
    {
      provide: DELIVERY_PRICE_LIST_SERVICE_TOKEN,
      useExisting: DeliveryPriceListService,
    },
    {
      provide: SHOP_CATEGORY_BROWSE_SERVICE_TOKEN,
      useExisting: ShopCategoryBrowseService,
    },
    {
      provide: DESCRIPTION_FORMAT_READ_SERVICE_TOKEN,
      useExisting: DescriptionFormatReadService,
    },
    {
      provide: DESTINATION_TAXONOMY_SERVICE_TOKEN,
      useExisting: DestinationTaxonomyService,
    },
    {
      provide: DESTINATION_CATEGORY_REPOSITORY_TOKEN,
      useExisting: DestinationCategoryRepository,
    },
    {
      provide: SHOP_ATTRIBUTE_READ_SERVICE_TOKEN,
      useExisting: ShopAttributeReadService,
    },
    {
      provide: OFFER_STOCK_RESTORE_SERVICE_TOKEN,
      useExisting: OfferStockRestoreService,
    },
    {
      provide: STALE_OFFER_PAUSE_SERVICE_TOKEN,
      useExisting: StaleOfferPauseService,
    },
    {
      provide: COVERAGE_GAP_READ_SERVICE_TOKEN,
      useExisting: CoverageGapReadService,
    },
    {
      provide: STOCK_AT_RISK_READ_SERVICE_TOKEN,
      useExisting: StockAtRiskReadService,
    },
  ],
  exports: [
    OFFER_LINKING_SERVICE_TOKEN,
    OFFER_MAPPING_SYNC_SERVICE_TOKEN,
    OFFER_MAPPINGS_SERVICE_TOKEN,
    OFFER_MAPPING_REPOSITORY_TOKEN,
    OFFER_CREATION_RECORD_REPOSITORY_TOKEN,
    BULK_LISTING_BATCH_REPOSITORY_TOKEN,
    BULK_BATCH_ADVANCEMENT_REPOSITORY_TOKEN,
    BULK_LISTING_PROGRESS_SERVICE_TOKEN,
    CATEGORY_RESOLUTION_SERVICE_TOKEN,
    // Provided since #1038 but never exported — no consumer outside this module
    // needed it until the MCP `project_attributes` tool (#1488), which made the
    // omission a boot failure rather than a latent gap.
    ATTRIBUTE_PROJECTION_SERVICE_TOKEN,
    // #3995 - the offer wizard's per-variant rule preview.
    ATTRIBUTE_PROJECTION_PREVIEW_SERVICE_TOKEN,
  BUNDLE_OFFER_PREVIEW_SERVICE_TOKEN,
    OFFER_BUILDER_SERVICE_TOKEN,
    OFFER_CREATION_EXECUTION_SERVICE_TOKEN,
    OFFER_CREATION_ENQUEUE_SERVICE_TOKEN,
    BULK_LISTING_SUBMIT_SERVICE_TOKEN,
    BULK_LISTING_RETRY_SERVICE_TOKEN,
    OFFER_STATUS_POLL_SERVICE_TOKEN,
    OFFER_STATUS_SYNC_SERVICE_TOKEN,
    OFFER_QUANTITY_ACK_RECONCILE_SERVICE_TOKEN,
    OFFER_STATUS_READ_SERVICE_TOKEN,
    OFFER_COMMERCIAL_READ_SERVICE_TOKEN,
    SELLER_POLICIES_SERVICE_TOKEN,
    SELLER_POLICIES_CACHE_TOKEN,
    RESPONSIBLE_PRODUCER_SERVICE_TOKEN,
    DELIVERY_PRICE_LIST_SERVICE_TOKEN,
    OFFER_STOCK_RESTORE_SERVICE_TOKEN,
    LISTING_CREATION_RECORD_REPOSITORY_TOKEN,
    PRODUCT_PUBLISH_BUILDER_SERVICE_TOKEN,
    PRODUCT_PUBLISH_EXECUTION_SERVICE_TOKEN,
    PRODUCT_PUBLISH_ENQUEUE_SERVICE_TOKEN,
    LISTING_CREATION_QUERY_SERVICE_TOKEN,
    BULK_SHOP_PUBLISH_SUBMIT_SERVICE_TOKEN,
    SHOP_CATEGORY_BROWSE_SERVICE_TOKEN,
    DESCRIPTION_FORMAT_READ_SERVICE_TOKEN,
    BULK_SHOP_PUBLISH_RETRY_SERVICE_TOKEN,
    SHOP_STATUS_SYNC_SERVICE_TOKEN,
    SHOP_PRODUCT_STATUS_SNAPSHOT_REPOSITORY_TOKEN,
    SHOP_ATTRIBUTE_READ_SERVICE_TOKEN,
    SHOP_PRODUCT_MAPPING_REPOSITORY_TOKEN,
    PUBLISHED_VARIANTS_SERVICE_TOKEN,
    SHOP_PRODUCT_MAPPINGS_SERVICE_TOKEN,
    STALE_OFFER_PAUSE_SERVICE_TOKEN,
    LISTING_SALE_HOLD_REPOSITORY_TOKEN,
    LISTING_SALE_STATUS_SERVICE_TOKEN,
  LISTING_SALE_HOLD_REPOSITORY_TOKEN,
  LISTING_SALE_STATUS_SERVICE_TOKEN,
    CATALOGUE_STREAM_SERVICE_TOKEN,
    SHOP_PRODUCT_LINK_SERVICE_TOKEN,
    SHOP_PRODUCT_LINK_RUN_SERVICE_TOKEN,
    COVERAGE_GAP_READ_SERVICE_TOKEN,
    STOCK_AT_RISK_READ_SERVICE_TOKEN,
    DESTINATION_TAXONOMY_SERVICE_TOKEN,
    DESTINATION_CATEGORY_REPOSITORY_TOKEN,
    PRICE_CHANGE_EPISODE_REPOSITORY_TOKEN,
    PRICE_CHANGE_DETECTION_SERVICE_TOKEN,
    PRICE_CHANGE_AUTO_APPLIED_LOG_REPOSITORY_TOKEN,
    PRICE_CHANGE_APPLY_SERVICE_TOKEN,
    PRICE_CHANGES_SERVICE_TOKEN,
    DESTINATION_CURRENCY_RESOLUTION_SERVICE_TOKEN,
  ],
})
export class ListingsModule {}
