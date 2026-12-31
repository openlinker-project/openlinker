/**
 * Products Module Exports
 *
 * Public API for the products module. Exports ports, types, domain entities,
 * and services for use by other modules and adapters.
 *
 * @module libs/core/src/products
 */

// Module
export { ProductsModule } from './products.module';

// Tokens
export * from './products.tokens';

// Ports
export {
  ProductMasterPort,
  Category,
} from './domain/ports/product-master.port';
export { ProductRepositoryPort } from './domain/ports/product-repository.port';
export { ProductVariantRepositoryPort } from './domain/ports/product-variant-repository.port';

// Domain Entities
export { Product } from './domain/entities/product.entity';
export { ProductVariant } from './domain/entities/product-variant.entity';

// Domain Exceptions
export { MasterProductNotFoundError } from './domain/exceptions/master-product-not-found.error';
export { MasterBundleUnreadableError } from './domain/exceptions/master-bundle-unreadable.error';
export { ProductVariantNotFoundError } from './domain/exceptions/product-variant-not-found.error';
export { ProductNotFoundError } from './domain/exceptions/product-not-found.error';
export { InvalidVariantCostError } from './domain/exceptions/invalid-variant-cost.error';

// Bundle definitions and the pure component expansion (#3607, ADR-083)
export type {
  BundleComponent,
  BundleDefinition,
  BundleDefinitionVersion,
  MultipackConfirmation,
  ExpandableLine,
  ComponentLineRef,
  PhysicalLine,
  LineExpansion,
  BundleGiftDocumentForm,
} from './domain/types/bundle.types';
export {
  COMPONENT_LINE_ID_SEPARATOR,
  EMPTY_LINE_EXPANSION,
  buildComponentLineId,
  buildPackLineDefinitions,
  componentLineIdsFor,
  componentRefsFor,
  expandBundleLines,
  readLineExpansion,
  BundleGiftDocumentFormValues,
  BundleGiftSlotFormValues,
  isBundleGiftDocumentForm,
} from './domain/types/bundle.types';
export type { BundleDefinitionRepositoryPort } from './domain/ports/bundle-definition-repository.port';
// Automatic import of bundle compositions from the product master (#4770)
export type {
  BundleDefinitionSource,
  BundleDefinitionSourceKind,
  BundleMasterImportOutcome,
  BundleMasterImportReason,
  BundleMasterImportStatus,
  ImportedBundleDefinition,
  SyncedMasterProduct,
} from './domain/types/bundle-master-import.types';
export {
  BundleDefinitionSourceKindValues,
  BundleMasterImportOutcomeValues,
  BundleMasterImportReasonValues,
  OPERATOR_BUNDLE_SOURCE,
  isBundleMasterImportOutcome,
  isBundleMasterImportReason,
  sameBundleComposition,
} from './domain/types/bundle-master-import.types';
export type { BundleMasterImportRepositoryPort } from './domain/ports/bundle-master-import-repository.port';
export type {
  IBundleMasterSyncService,
  BundleMasterImportAttention,
  BundleReadingMaster,
  MasterBundleComposition,
  MasterBundleComponentPreview,
} from './application/services/bundle-master-sync.service.interface';
export type {
  IBundleDefinitionService,
  BundleComponentInput,
} from './application/services/bundle-definition.service.interface';
export {
  BundleNestingError,
  BundleNestingReasonValues,
  BundleDefinitionNotFoundError,
  BundleDefinitionInvalidError,
  BundleDefinitionAlreadyExistsError,
  BundleDefinitionConcurrentWriteError,
  BundleMasterSyncRefusedError,
  BundleMasterSyncRefusalReasonValues,
} from './domain/exceptions/bundle-definition.errors';
export type { BundleNestingReason } from './domain/exceptions/bundle-definition.errors';

// Master-deletion event contract (#1599)
export {
  MASTER_DELETION_EVENT_STREAM,
  MASTER_VARIANT_STALE_EVENT,
  MASTER_PRODUCT_STALE_EVENT,
  MASTER_DELETION_EVENT_SCHEMA_VERSION,
  MasterDeletionEventPayload,
} from './domain/types/master-deletion-events.types';

// Domain Utils
export { normalizeBarcode, normalizeToEan13 } from './domain/utils/barcode-normalization';
export { coverImageUrl } from './domain/utils/product-cover-image';
export { resolveVariantDefaultImages } from './domain/utils/variant-images';

// Application Services
export { IProductsService } from './application/services/products.service.interface';
export type { IPackingStepsService } from './application/services/packing-steps.service.interface';
export {
  InvalidPackingStepsError,
  PACKING_STEPS_MAX,
  PACKING_STEP_TEXT_MAX,
  normalizePackingSteps,
  resolvePackingSteps,
  type PackingStep,
} from './domain/types/packing-step.types';
export { ProductsService } from './application/services/products.service';
export {
  IMasterProductSyncService,
  MasterProductBatchSyncFailure,
  MasterProductBatchSyncResult,
  MasterProductSyncResult,
  MasterTaxRateChange,
  PruneSkippedReason,
  PruneSkippedReasonValues,
} from './application/services/master-product-sync.service.interface';
export { MasterProductSyncService } from './application/services/master-product-sync.service';
export { IAutoMatchVariantOffersService } from './application/services/auto-match-variant-offers.service.interface';
export { AutoMatchVariantOffersService } from './application/services/auto-match-variant-offers.service';

// Auto-match types
export { AutoMatchResult, AutoMatchOptions, AutoMatchMethod, MatchError, AutoMatchVariantsJobPayload, OfferIdentifiers, MatchResult } from './application/types/auto-match.types';

// Types
export {
  ProductFilters,
  ProductCreate,
  ProductUpdate,
  ProductVariantCreate,
  VariantPhysicalDimensionsFill,
  VariantCost,
  VariantCostFillResult,
  ProductListFilters,
  ProductVariantListFilters,
  ProductPagination,
  PaginatedProducts,
  PaginatedProductVariants,
  ProductStockFilter,
  ProductStockFilterValues,
  ProductBundleFilter,
  ProductBundleFilterValues,
  ProductListSortField,
  ProductListSortFieldValues,
  ProductListSortDirection,
  ProductListSortDirectionValues,
  ProductListSort,
  LOW_STOCK_THRESHOLD,
} from './domain/types/product.types';

// ProductMasterPort sub-capabilities (#2220, ADR-048 decision 1): optional rungs of
// the master capability ladder, extracted into distinct interfaces + co-located type
// guards. Call sites narrow support via `is{Capability}(adapter)`; a master that
// declares nothing stays on the base port's enumerate-only behaviour.
export type {
  ModifiedProductLister,
  ListExternalIdsModifiedSinceInput,
} from './domain/ports/capabilities/modified-product-lister.capability';
export { isModifiedProductLister } from './domain/ports/capabilities/modified-product-lister.capability';
export type { BulkProductReader } from './domain/ports/capabilities/bulk-product-reader.capability';
export type {
  BundleReader,
  ExternalBundleComposition,
  ExternalBundleComponent,
} from './domain/ports/capabilities/bundle-reader.capability';
export { isBundleReader } from './domain/ports/capabilities/bundle-reader.capability';
export { isBulkProductReader } from './domain/ports/capabilities/bulk-product-reader.capability';
export type {
  OpeningStockReader,
  ReadOpeningStockInput,
} from './domain/ports/capabilities/opening-stock-reader.capability';
export { isOpeningStockReader } from './domain/ports/capabilities/opening-stock-reader.capability';

// Neutral per-line tax rate (#2054, ADR-063). The vocabulary a ProductMaster
// answers a tax question in, plus the shape OpenLinker stores that answer as.
export type {
  InheritedTaxRate,
  ResolvedTaxRate,
  StoredTaxRate,
  TaxRateResolution,
  TaxRateSource,
  TaxRateState,
  TaxRateUnknownReason,
  UnknownTaxRate,
} from './domain/types/tax-rate.types';
export {
  TaxRateSourceValues,
  TaxRateStateValues,
  TaxRateUnknownReasonValues,
  effectiveTaxRate,
  isPersistableTaxRateRead,
  readTaxRateUnknownReason,
  isResolvedTaxRate,
  isTaxRateSource,
  taxRateState,
} from './domain/types/tax-rate.types';
export type {
  ProductTaxRateReader,
  ReadProductTaxRateInput,
} from './domain/ports/capabilities/product-tax-rate-reader.capability';
export { isProductTaxRateReader } from './domain/ports/capabilities/product-tax-rate-reader.capability';

// Neutral GPSR data a ProductMaster states about a product (EU 2023/988):
// parties by value, never by platform id.
export type {
  GpsrAddress,
  GpsrParty,
  GpsrSafetyInformation,
  ProductGpsr,
} from './domain/types/product-gpsr.types';
export { readProductGpsr } from './domain/types/product-gpsr.types';

// Catalogue tax-rate coverage counts (#2054 / #2256) - named because they are
// the return shape of two `IProductsService` methods a consumer must be able to
// annotate.
export type {
  ConnectionTaxRateCoverage,
  TaxRateCoverage,
} from './domain/types/tax-rate-coverage.types';

// Append-only tax-rate provenance journal (#2250, ADR-063 § 4).
export type {
  TaxRateJournalEntry,
  TaxRateJournalOrigin,
  TaxRateObservation,
} from './domain/types/tax-rate-journal.types';
export {
  TaxRateJournalOriginValues,
  isNewTaxRateObservation,
} from './domain/types/tax-rate-journal.types';
export type { TaxRateJournalRepositoryPort } from './domain/ports/tax-rate-journal-repository.port';
export type {
  PriceChangeObserverPort,
  MasterPriceChangeObservation,
} from './domain/ports/price-change-observer.port';
export type { ITaxRateJournalService } from './application/services/tax-rate-journal.service.interface';

// ORM entities are exposed on the host-only `@openlinker/core/products/orm-entities`
// sub-path (#594). Plugins must not import them from here.




// Bundle product creation at a master (#3935).
export type {
  IBundleProductCreationService,
  BundleCreationTarget,
  CreateBundleProductInput,
  CreatedBundleProduct,
} from './application/services/bundle-product-creation.service.interface';
export type {
  ProductCreator,
  ProductCreationMode,
} from './domain/ports/capabilities/product-creator.capability';
export {
  isProductCreator,
  ProductCreationModeValues,
} from './domain/ports/capabilities/product-creator.capability';
export { BundleProductCreationRefusedError } from './domain/exceptions/bundle-definition.errors';
