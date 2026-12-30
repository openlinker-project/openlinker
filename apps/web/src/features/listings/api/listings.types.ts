/**
 * Listings Feature Types
 *
 * Frontend transport types for the listings (offer mapping) API. Mirrors the
 * backend OfferMappingResponseDto and PaginatedOfferMappingsResponseDto contracts.
 * All date fields are ISO 8601 strings.
 *
 * @module apps/web/src/features/listings/api
 */

/**
 * Known mapping entity types. The wire value is a plain string — unknown
 * values pass through unchanged (UI falls back to non-linkified text) so this
 * list stays forward-compatible with new backend entity kinds.
 */
export const KNOWN_MAPPING_ENTITY_TYPES = ['Product', 'ProductVariant', 'InventoryItem'] as const;
export type KnownMappingEntityType = (typeof KNOWN_MAPPING_ENTITY_TYPES)[number];

/**
 * The lifecycle buckets a list row is partitioned into. FIVE values, not the
 * four tabs of the #1965 mockup: `Unsynced` is a deliberate #2025 addition for
 * a mapping no status has ever been read for.
 *
 * `Unsynced` is NOT a promise that the row will resolve shortly, and UI copy
 * must never say so. A successful wizard create lands here (the creation poller
 * reconciles only on timeout and draft, tracked as #2039), and on a connection
 * whose status-sync task is not scheduled - Erli's is opt-in and default OFF -
 * it is permanent. It also does not mean unlisted: the duplicate guard reads an
 * absent snapshot as still-listed.
 */
export const OFFER_LIFECYCLE_VALUES = [
  'Active',
  'Invalid',
  'Draft',
  'Ended',
  'Unsynced',
] as const;
export type OfferLifecycle = (typeof OFFER_LIFECYCLE_VALUES)[number];

/**
 * Per-bucket row counts backing the lifecycle tab bar (#2026 / #2029). Mirrors
 * the backend `OfferLifecycleCountsResponseDto` verbatim - keyed by the same
 * `OfferLifecycle` token the FE reads off each row's `channelStatus.lifecycle`,
 * so there is no second naming to keep in sync.
 */
export type OfferLifecycleCounts = Record<OfferLifecycle, number>;

/** Catalog identity of the variant a list row's mapping points at (#2025). */
export interface OfferMappingIdentity {
  productId: string;
  /**
   * `products.name` is NOT NULL behind a real FK, so null here means a corrupt
   * row - report it rather than rendering a blank cell.
   */
  productName: string | null;
  /** Null for a simple product's synthetic variant. */
  variantLabel: string | null;
  sku: string | null;
  ean: string | null;
  /** The owning product's first image; there is no dedicated thumbnail column. */
  imageUrl: string | null;
  /**
   * The linked variant's master record is gone (#1689). Its offers should have
   * been paused, but the quantity is not necessarily zero: on a connection with
   * seller-frozen stock the pause is a documented no-op. `isStale` together
   * with a non-zero `availableQuantity` is a live listing for a product that no
   * longer exists - the overselling case, and worth louder treatment than an
   * ordinary chip.
   */
  isStale: boolean;
}

/**
 * Who a channel refusal is about (#2231). `account` means the seller's shop on
 * the channel, which the platform reports against EVERY one of its offers - so
 * it belongs above the table, once, not on every row.
 */
export type OfferValidationScope = 'offer' | 'account';

/** One reason a listing cannot sell, as the channel reported it (#2231). */
export interface OfferValidationProblem {
  /**
   * The channel's own code, verbatim (e.g. `missingTaxRate`). Rendered for
   * whoever has to check it against the channel's docs or quote it in a support
   * ticket - never in place of the sentence.
   *
   * OPTIONAL: absent when the channel reported a message with no code. The
   * backend normalises a blank one away, so no surface has to test truthiness
   * where it tests presence.
   */
  code?: string;
  /** One short line, for the row's single-line reason slot. */
  summary?: string;
  /** The operator-facing sentence: what is wrong and what to change. */
  message: string;
  scope: OfferValidationScope;
}

/** Live channel publication state plus its derived lifecycle bucket (#2025). */
export interface OfferMappingChannelStatus {
  /** Null exactly when `lifecycle` is `Unsynced`. */
  publicationStatus: OfferPublicationStatus | null;
  lifecycle: OfferLifecycle;
  /** Marketplace validator messages; empty when the validator raised none. */
  validationMessages: string[];
  /**
   * The same refusals in structured form (#2231). Optional on the type because a
   * snapshot written before #2231 carries none and an older API build omits the
   * field - consumers fall back to `validationMessages`.
   */
  validationProblems?: OfferValidationProblem[];
  /** Null exactly when `lifecycle` is `Unsynced`. */
  lastStatusSyncedAt: string | null;
}

/**
 * Channel-side price/quantity with their freshness stamp (#2024).
 *
 * Both values are what the CHANNEL reports: the price is already the output of
 * the connection's `pricingRule` (#1843) and the quantity is already net of its
 * `stockSafetyBuffer` (#1844). Surface them as "on channel", never as OL's own
 * price/stock, or a correctly-configured buffer reads as a bug. A null is "not
 * reported by the marketplace", never zero.
 */
export interface OfferMappingCommercial {
  /**
   * A decimal STRING (e.g. `"99.99"`), not a number (#2032 review thread 6) -
   * the API keeps `numeric` precision intact across the wire; convert with
   * `Number()` only at render time, right before `formatAmount`.
   */
  price: string | null;
  currency: string | null;
  availableQuantity: number | null;
  /**
   * Always present alongside the values - a both-null observation is never
   * persisted. The scan is hourly at 100 offers/tick, so a row can legitimately
   * be days old, which is why the age is surfaced with the values rather than
   * left implicit.
   */
  lastCommercialSyncedAt: string;
}

export interface OfferMapping {
  id: string;
  entityType: string;
  internalId: string;
  externalId: string;
  platformType: string;
  connectionId: string;
  context: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Populated only by `GET /listings`. Null when `internalId` no longer
   * resolves to a live variant. Absent on `GET /listings/:id`.
   */
  identity?: OfferMappingIdentity | null;
  /**
   * Populated on EVERY row of `GET /listings` - a mapping with no snapshot
   * carries `lifecycle: 'Unsynced'` rather than a null projection. Absent (not
   * null) on `GET /listings/:id`.
   */
  channelStatus?: OfferMappingChannelStatus;
  /**
   * Populated only by `GET /listings`. Null when no commercial observation has
   * been persisted for the offer yet.
   */
  commercial?: OfferMappingCommercial | null;
  /**
   * Populated only by the detail endpoint (`GET /listings/:id`) for Offer-type
   * mappings that originated from an OL-initiated create. Always absent on
   * list responses — the list endpoint does not fan out lookups per row.
   * Absent on synced-in offers and on non-Offer entity types.
   */
  offerCreation?: OfferCreationStatusResponse | null;
  /**
   * Internal product ID owning the linked variant. Populated only by the
   * detail endpoint (`GET /listings/:id`) for Offer-type mappings whose
   * `internalId` resolves to an existing variant. Drives the AI-suggest
   * flow on the offer-edit drawer (#485) — the suggest endpoint is keyed
   * on product, not variant. Absent on list responses, synced-in offers
   * whose variant has been deleted, and non-Offer entity types.
   */
  linkedProductId?: string | null;
}

export interface ListingsFilters {
  connectionId?: string;
  internalId?: string;
  /**
   * Spans product name, variant label, product SKU, variant SKU, EAN, GTIN and
   * the external offer ID (#2025).
   */
  search?: string;
  /**
   * Restrict the page to one lifecycle bucket (#2026 / #2029) - server-side,
   * so a tab pages through the whole catalog rather than filtering the
   * returned page client-side. Does NOT affect `lifecycleCounts`.
   */
  lifecycle?: OfferLifecycle;
  /**
   * Compute `lifecycleCounts` alongside the page (#2032 review thread 3).
   * Off by default - the aggregate is a second full scan over the same join,
   * so a caller with no tab bar to feed (`variant-stock-table.tsx`,
   * `product-row-detail.tsx`, `use-nav-counts.ts`) must not pay for it. Only
   * `listings-list-page.tsx` sets this.
   */
  includeLifecycleCounts?: boolean;
  /**
   * `'selling'`: live offers still selling a product deleted in the shop
   * (#4045) - exactly the rows `attentionCounts.sellingDeletedProduct` counts.
   */
  staleSignal?: 'selling';
  /**
   * `true`: listings carrying an account-scoped (shop-level) problem (#4045) -
   * exactly the rows `attentionCounts.shopBlocked` counts.
   */
  shopBlocked?: boolean;
}

/** Listings blocked by a shop-level problem on one connection (#4045). */
export interface OfferShopBlockedConnection {
  connectionId: string;
  count: number;
  /** Distinct problems, most widespread first; `code` is absent when the platform sent none. */
  problems: Array<{ code?: string; message: string }>;
}

/**
 * The listings page's "Needs a look" numbers (#4045), each counted under the
 * list's filters with its own filter removed.
 */
export interface OfferAttentionCounts {
  sellingDeletedProduct: number;
  shopBlocked: number;
  shopBlockedByConnection: OfferShopBlockedConnection[];
}

export interface ListingsPagination {
  limit?: number;
  offset?: number;
}

/**
 * What `GET /listings/count` answers with (#2947): the shared
 * `PaginatedTotal` shape plus this list's own lifecycle buckets, so the second
 * stage of a two-stage render is one request and not two.
 */
export interface OfferMappingCount {
  total: number;
  /** Present only when the request set `includeLifecycleCounts`. */
  lifecycleCounts?: OfferLifecycleCounts;
  /** "Needs a look" counts (#4045); present only with `includeLifecycleCounts`. */
  attentionCounts?: OfferAttentionCounts;
}

export interface PaginatedOfferMappings {
  items: OfferMapping[];
  total: number;
  /**
   * Row count per lifecycle bucket under the same search/connection/variant
   * filters as the list, but never narrowed by `lifecycle` itself - otherwise
   * selecting a tab would zero every other tab's badge (#2026 / #2029). The
   * buckets partition the filtered set, so they sum to `total` for the same
   * request without a `lifecycle` filter. Present only when the request set
   * `includeLifecycleCounts` (#2032 review thread 3).
   */
  lifecycleCounts?: OfferLifecycleCounts;
  /** "Needs a look" counts (#4045); present only with `includeLifecycleCounts`. */
  attentionCounts?: OfferAttentionCounts;
  limit: number;
  offset: number;
}

/**
 * Live marketplace-side offer state surfaced on the listing detail page (#464).
 * Mirrors the backend `MarketplaceOfferResponseDto`. `status` is a string
 * passthrough — different marketplaces use different lifecycle vocabularies
 * (Allegro: `ACTIVE` / `ENDED` / `INACTIVE` / `BIDDING`); the FE renders
 * known values with a tone and falls back to a neutral badge for the rest.
 */
export interface MarketplaceOfferPrice {
  amount: string;
  currency: string;
}

export interface MarketplaceOfferCategory {
  id: string;
  name?: string;
}

export interface MarketplaceOfferResponse {
  externalId: string;
  title: string;
  description?: string;
  imageUrl?: string;
  price: MarketplaceOfferPrice;
  availableQuantity: number;
  status: string;
  category?: MarketplaceOfferCategory;
  marketplaceUrl?: string;
  /**
   * ISO 8601 — when the offer's marketplace-side validity ends (Allegro:
   * `publication.endingAt`). Optional because not every marketplace publishes
   * a fixed end date.
   */
  endsAt?: string;
}

export interface UpdateOfferDescriptionSectionItem {
  type: 'TEXT';
  content: string;
}

export interface UpdateOfferDescriptionSection {
  items: UpdateOfferDescriptionSectionItem[];
}

export interface UpdateOfferFieldsPayload {
  price?: { amount: string; currency: string };
  title?: string;
  description?: { sections: UpdateOfferDescriptionSection[] };
}

export interface UpdateOfferFieldsResult {
  jobId: string;
}

/**
 * OL-initiated offer creation lifecycle status.
 *
 * Mirrors `OfferCreationStatus` on the backend. Terminal values are
 * `'draft'`, `'active'`, and `'failed'` — the tracker stops polling on
 * those. `'draft'` is terminal because Allegro accepted the offer (it's
 * sitting in the seller panel awaiting manual publish); OL will not
 * transition it. `'validating'` stays non-terminal until the
 * `marketplace.offer.pollCreationStatus` follow-up handler lands. (#407)
 */
export const OfferCreationStatusValues = [
  'pending',
  'draft',
  'validating',
  'active',
  // The offer already existed on the platform — an idempotent create the adapter
  // resolved (e.g. Erli's seller-keyed 409, #1096). A terminal success, distinct
  // from `draft` so a re-run doesn't read as a fresh create.
  'reused',
  'failed',
] as const;
export type OfferCreationStatus = (typeof OfferCreationStatusValues)[number];

export const TERMINAL_OFFER_CREATION_STATUSES: readonly OfferCreationStatus[] = [
  'draft',
  'active',
  'reused',
  'failed',
];

export interface OfferCreationError {
  field?: string;
  code: string;
  message: string;
}

/**
 * Live marketplace publication status (#1760) — mirrors the backend neutral
 * `OfferPublicationStatus`. Distinct from `OfferCreationStatus`: this is the
 * steady-state status persisted in `offer_status_snapshots`, not OL's one-shot
 * creation lifecycle. `'active'`/`'ended'` are terminal publications;
 * `'activating'`/`'inactivating'` are transient async states.
 */
export const OfferPublicationStatusValues = [
  'active',
  'activating',
  'inactivating',
  'inactive',
  'ended',
] as const;
export type OfferPublicationStatus = (typeof OfferPublicationStatusValues)[number];

/** One offer's persisted live publication status for a product (#1760). */
export interface OfferPublicationStatusResponse {
  connectionId: string;
  externalOfferId: string;
  internalVariantId: string;
  /**
   * `null` when the offer is mapped but has never been read from the
   * marketplace (#2039). The row is still returned in that case, so the
   * per-offer manual refresh stays reachable.
   */
  publicationStatus: OfferPublicationStatus | null;
  validationMessages?: string[];
  /** The same refusals in structured form, with their raw channel codes (#2231). */
  validationProblems?: OfferValidationProblem[];
  /** ISO 8601 timestamp of the last marketplace read; `null` when never read. */
  lastStatusSyncedAt: string | null;
}

/** Response of the manual single-offer refresh (#1760). */
export interface RefreshOfferPublicationStatusResponse {
  publicationStatus: OfferPublicationStatus;
}

export interface CreateOfferPrice {
  amount: number;
  currency: string;
}

/**
 * Neutral, section-tagged offer/category parameter (#1071) — mirrors the
 * backend `OfferParameter` domain shape. The wizard emits these on
 * `overrides.parameters`; the Allegro adapter splits them by `section` into
 * the offer/product wire arrays. Replaces the legacy Allegro-shaped
 * `platformParams.parameters` / `platformParams.productParameters`.
 */
export interface OfferParameter {
  id: string;
  values?: string[];
  valuesIds?: string[];
  rangeValue?: { from: string; to: string };
  section: CategoryParameterSection;
}

export interface CreateOfferOverrides {
  title?: string;
  description?: string | null;
  categoryId?: string;
  /**
   * Catalogue product-card id resolved from the variant barcode (#808).
   * Threaded through so smart-linking adapters link the existing card and
   * inherit its required product parameters instead of creating one inline.
   */
  productCardId?: string;
  imageUrls?: string[] | null;
  /**
   * Operator-picked neutral category parameters (#1071). The BE merges these
   * with attribute projection and the adapter shapes them to platform wire.
   */
  parameters?: OfferParameter[];
  /** Un-modeled platform knobs only (policy ids, etc.) — NOT category params. */
  platformParams?: Record<string, unknown>;
}

export interface CreateOfferRequest {
  internalVariantId: string;
  stock: number;
  publishImmediately: boolean;
  price?: CreateOfferPrice;
  overrides?: CreateOfferOverrides;
  /**
   * Snapshot schema version. Absent on request submits (the wizard does
   * not populate it — the backend stamps it at persist time). Present on
   * the `request` field embedded in `OfferCreationStatusResponse`. FE
   * consumers must treat any unknown version as "cannot safely pre-fill"
   * and fall back to an empty wizard.
   */
  schemaVersion?: number;
}

/** The only snapshot schema version this client knows how to read. */
export const SUPPORTED_OFFER_CREATION_REQUEST_SCHEMA_VERSION = 1;

export interface CreateOfferResponse {
  jobId: string;
  offerCreationRecordId: string;
}

export interface OfferCreationStatusResponse {
  id: string;
  internalVariantId: string;
  connectionId: string;
  externalOfferId: string | null;
  status: OfferCreationStatus;
  errors: OfferCreationError[] | null;
  publishImmediately: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * Snapshot of the original create-offer request payload. Drives the
   * wizard retry pre-fill on a failed record. Null when the record
   * predates this field or when the snapshot schema version is unknown
   * to this client — consumers must tolerate null and degrade gracefully.
   */
  request?: CreateOfferRequest | null;
}

/** ----- Shop publish (#1044) ---------------------------------------------
 *
 * Transport types for the shop-publish endpoints. A shop product is published
 * from an OL canonical variant onto a `ProductPublisher`-capable connection
 * (today: WooCommerce). Mirrors the BE controller contract — see the issue
 * body. Single and bulk share the same per-record status shape.
 * --------------------------------------------------------------------- */

/**
 * Per-record publish lifecycle status. Terminal values are `'draft'`,
 * `'published'`, and `'failed'` — the tracker stops polling on those.
 */
export const ShopPublishStatusValues = ['pending', 'draft', 'published', 'failed'] as const;
export type ShopPublishStatus = (typeof ShopPublishStatusValues)[number];

export const TERMINAL_SHOP_PUBLISH_STATUSES: readonly ShopPublishStatus[] = [
  'draft',
  'published',
  'failed',
];

export interface ShopPublishError {
  field?: string;
  code: string;
  message: string;
}

export interface ShopPublishPrice {
  amount: number;
  currency: string;
}

export interface ShopPublishContent {
  title?: string;
  description?: string;
  imageUrls?: string[];
}

export interface ShopPublishRequest {
  internalVariantId: string;
  status: 'draft' | 'published';
  stock: number;
  price?: ShopPublishPrice;
  content?: ShopPublishContent;
  /** Generate the product description with AI (#1840). Ignored when content.description is supplied. */
  generateDescription?: boolean;
  /** AI description tone hint; ignored when generateDescription is not true. */
  descriptionTone?: 'concise' | 'detailed';
}

export interface ShopPublishResponse {
  jobId: string;
  listingCreationRecordId: string;
}

/**
 * One node of a shop destination's category tree (#1834). Unlike a marketplace
 * category, every node is a valid placement target (no `leaf` gate) and may also
 * have children to drill into.
 */
export interface ShopCategory {
  id: string;
  name: string;
  parentId: string | null;
}

/**
 * A shop's store-wide global product attribute (#1835) — a reusable taxonomy the
 * operator picks from (WooCommerce `pa_*`), distinct from a one-off free-text
 * custom attribute. Terms are loaded on demand via `listShopAttributeTerms`.
 */
export interface ShopAttribute {
  id: string;
  name: string;
  slug: string;
}

/** One predefined term of a global attribute (#1835). */
export interface ShopAttributeTerm {
  id: string;
  name: string;
  slug: string;
}

export interface ShopPublishStatusResponse {
  id: string;
  internalVariantId: string;
  connectionId: string;
  status: ShopPublishStatus;
  externalProductId: string | null;
  bulkBatchId: string | null;
  errors: ShopPublishError[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface BulkShopPublishItemRequest {
  internalVariantId: string;
  stock: number;
  price?: ShopPublishPrice;
  /**
   * Per-item content override (#1830); wins over the batch-shared `content`.
   * Omitted ⇒ batch-shared content (or the master product) applies.
   */
  content?: ShopPublishContent;
  /**
   * Per-item destination category ids (#1830). Present (including an empty
   * array ⇒ uncategorised) skips server-side category provisioning; omitted ⇒
   * the builder provisions as before.
   */
  destinationCategoryIds?: string[];
  /**
   * Per-item neutral category parameters / attributes (#1830). Present
   * (including empty) skips server-side attribute projection; omitted ⇒ the
   * builder projects as before.
   */
  parameters?: OfferParameter[];
}

export interface BulkShopPublishRequest {
  connectionId: string;
  items: BulkShopPublishItemRequest[];
  status: 'draft' | 'published';
  content?: ShopPublishContent;
  /** Generate descriptions with AI for every product in the batch (#1840). */
  generateDescription?: boolean;
  /** Shared AI description tone hint; ignored when generateDescription is not true. */
  descriptionTone?: 'concise' | 'detailed';
}

export interface BulkShopPublishItem {
  internalVariantId: string;
  jobId: string;
  listingCreationRecordId: string;
}

/** Destination-aware duplicate guard (#1837): request to check which variants
 *  are already published on a destination connection. */
export interface PublishedVariantsRequest {
  connectionId: string;
  variantIds: string[];
}

/** Subset of the requested variant ids already published on the connection. */
export interface PublishedVariantsResponse {
  publishedVariantIds: string[];
}

export interface BulkShopPublishResponse {
  batchId: string;
  items: BulkShopPublishItem[];
}

export const BulkShopPublishBatchStatusValues = [
  'pending',
  'running',
  'completed',
  'partially-failed',
  'failed',
] as const;
export type BulkShopPublishBatchStatus = (typeof BulkShopPublishBatchStatusValues)[number];

export const TERMINAL_BULK_SHOP_PUBLISH_STATUSES: readonly BulkShopPublishBatchStatus[] = [
  'completed',
  'partially-failed',
  'failed',
];

export interface BulkShopPublishBatchResponse {
  id: string;
  connectionId: string;
  status: BulkShopPublishBatchStatus;
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
  records: ShopPublishStatusResponse[];
}

export interface SellerPolicy {
  id: string;
  name: string;
}

export interface SellerPoliciesResponse {
  deliveryPolicies: SellerPolicy[];
  returnPolicies: SellerPolicy[];
  warranties: SellerPolicy[];
  impliedWarranties: SellerPolicy[];
}

/** ----- Responsible producers (#1531) -------------------------------------
 *
 * A seller-configured EU GPSR responsible-producer ("producent") returned by
 * `GET /listings/connections/:connectionId/responsible-producers`, fetched live
 * from the marketplace. The offer-creation wizard renders these so the operator
 * can attach one and the created product is not blocked for a missing producer.
 */
export interface ResponsibleProducer {
  id: string;
  name: string;
  kind: string;
}

export interface ResponsibleProducersResponse {
  responsibleProducers: ResponsibleProducer[];
}

/** ----- Delivery price lists (#1530) --------------------------------------
 *
 * A seller-configured delivery price list ("cennik dostawy") returned by
 * `GET /listings/connections/:connectionId/delivery-price-lists`, fetched live
 * from the marketplace. The offer-creation wizard renders these so the operator
 * can attach one and the created offer is buyable.
 */
export interface DeliveryPriceList {
  id: string;
  name: string;
}

export interface DeliveryPriceListsResponse {
  deliveryPriceLists: DeliveryPriceList[];
}

/** ----- Category parameters (#410) ----------------------------------------
 *
 * Marketplace-neutral shape for category parameters returned by
 * `GET /listings/connections/:connectionId/categories/:categoryId/parameters`.
 * Mirrors the backend `CategoryParameter` 1:1 — no transport-level remapping.
 *
 * Two distinct dependency mechanisms surface separately:
 *   - parameter-level visibility (`dependsOn`) — show/hide the whole field
 *   - dictionary-entry filtering (`dictionary[i].dependsOnValueIds`) —
 *     filter individual options inside an already-visible field
 *
 * The wizard renderer uses both: `dependsOn` to skip rendering, the
 * per-entry list to filter dictionary options once the parent has a value.
 * --------------------------------------------------------------------- */

export const CategoryParameterTypeValues = ['dictionary', 'string', 'integer', 'float'] as const;
export type CategoryParameterType = (typeof CategoryParameterTypeValues)[number];

/**
 * Wire-shape section the parameter belongs to (#415). `'product'` parameters
 * travel under `body.product.parameters[]` on Allegro offer creation;
 * `'offer'` under `body.parameters[]`. The wizard renders both kinds in one
 * unified list — the split happens at submit time via the serializer.
 */
export const CategoryParameterSectionValues = ['offer', 'product'] as const;
export type CategoryParameterSection = (typeof CategoryParameterSectionValues)[number];

export interface CategoryParameterDictionaryEntry {
  id: string;
  value: string;
  dependsOnValueIds?: string[];
}

export interface CategoryParameterRestrictions {
  multipleChoices?: boolean;
  range?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  precision?: number;
  /** Maximum number of values the user may submit. `1` = single, `2+` = bounded multi. */
  allowedNumberOfValues?: number;
  /** Dictionary allows free-text entries alongside the dictionary list (combobox). */
  customValuesEnabled?: boolean;
}

export interface CategoryParameterDependsOn {
  parameterId: string;
  valueIds: string[];
}

/**
 * Cache-bust version for the category-parameters TanStack Query response shape.
 *
 * **BUMP THIS** every time the `CategoryParameter` interface gains a new
 * required field (or removes one), so every browser's in-flight TanStack
 * Query cache for this endpoint is invalidated on next deploy.
 *
 * Why: the FE caches the categoryParameters response for 24h (see
 * `useCategoryParametersQuery`'s `staleTime`). When a required field is
 * added to the interface, browsers holding pre-bump cached responses serve
 * stale data that violates the type contract — causing the
 * `MissingCategoryParameterSectionError` throw in
 * `categoryParametersToOfferParameters` (the runtime backstop). Bumping this
 * constant routes around the staleness
 * by changing the queryKey, so old caches become orphaned and a fresh fetch
 * is forced.
 *
 * Bump history:
 *   - 3 (#4616, 2026-12): `valueSearch` on a parameter whose list is too long to send.
 *   - 2 (#423, 2026-04): post-#417 schema with `section: 'offer' | 'product'`.
 *   - 1 (implicit): pre-#417 schema without `section`.
 *
 * @see {@link CategoryParameter}
 * @see #423 for the original cache-staleness incident.
 */
export const CATEGORY_PARAMETERS_SCHEMA_VERSION = 3;

export interface CategoryParameter {
  id: string;
  name: string;
  type: CategoryParameterType;
  required: boolean;
  unit?: string;
  dictionary?: CategoryParameterDictionaryEntry[];
  /**
   * The value list is too long to send (#4616): no `dictionary`, and the
   * wizard searches the list through `searchCategoryParameterValues`. The
   * value is stored and sent as the entry's label.
   */
  valueSearch?: boolean;
  restrictions: CategoryParameterRestrictions;
  /** Parameter-level visibility — see file header. */
  dependsOn?: CategoryParameterDependsOn;
  /** Wire-shape section (#415). Drives the offer/product split at submit time. */
  section: CategoryParameterSection;
}

export interface CategoryParameterValuesResponse {
  values: CategoryParameterDictionaryEntry[];
}

export interface CategoryParametersListResponse {
  parameters: CategoryParameter[];
}

/**
 * One node of a category breadcrumb, ordered root -> leaf (#1752). Mirrors the
 * BE `CategoryPathResponseDto` 1:1.
 */
export interface CategoryPathSegment {
  id: string;
  name: string;
}

export interface CategoryPathResponse {
  path: CategoryPathSegment[];
}

/**
 * Catalog product types — mirror the neutral BE shapes from
 * `@openlinker/core/listings` (#633). Preserve backend `camelCase`.
 */
export const CATALOG_PRODUCT_MATCH_KIND_VALUES = ['unique', 'ambiguous', 'no_match'] as const;
export type CatalogProductMatchKind = (typeof CATALOG_PRODUCT_MATCH_KIND_VALUES)[number];

export interface CatalogProductParameter {
  /** Stable id; matches `CategoryParameter.id`. Use as merge key on prefill. */
  parameterId: string;
  name: string;
  valueIds?: string[];
  valueStrings?: string[];
}

export interface CatalogProductSummary {
  id: string;
  name: string;
  ean?: string;
  imageUrl?: string;
}

export interface CatalogProduct extends CatalogProductSummary {
  description?: string;
  images?: string[];
  parameters: CatalogProductParameter[];
}

export type CatalogProductMatchResult =
  | { kind: 'unique'; product: CatalogProduct }
  | { kind: 'ambiguous'; products: CatalogProductSummary[] }
  | { kind: 'no_match' };

export interface FindProductsByBarcodeRequest {
  barcode: string;
  categoryId?: string;
}

/**
 * Request body for `POST /listings/connections/:connectionId/categories/resolve`
 * (#631). Mirrors the BE `ResolveCategoryRequestDto`. Fields stay camelCase to
 * preserve the BE contract (per `frontend-architecture.md`).
 */
export interface ResolveCategoryRequest {
  /** EAN/GTIN barcode for auto-detect (step 1). Omit to skip auto-detect. */
  barcode?: string | null;
  /**
   * Source-platform category IDs (deepest-first) for the mapping fallback.
   * Not used by the wizard today — kept on the type so the FE can grow into
   * it without a second migration when source-category info becomes available.
   */
  sourceCategoryIds?: string[];
}

/**
 * Mirrors the BE `CategoryResolutionMethodValues` shipped from
 * `@openlinker/core/listings/application/types/category-resolution.types.ts`.
 * Duplicated FE-side per #591 — apps/web is a browser bundle and the
 * established FE convention is local types under each feature's `api/`
 * folder (see `CategoryParameter` above). If the BE grows a 4th method, TS
 * narrowing on the response fails-fast at the wizard's
 * `resolvedCategoryHint(...)` and both sides need a one-line edit in lockstep.
 */
export const CategoryResolutionMethodValues = [
  'auto_detect',
  'category_mapping',
  'manual',
] as const;

export type CategoryResolutionMethod = (typeof CategoryResolutionMethodValues)[number];

/**
 * Response from `POST /listings/connections/:connectionId/categories/resolve`
 * (#631). Mirrors the BE `ResolveCategoryResponseDto`.
 */
export interface ResolveCategoryResponse {
  /** Resolved marketplace category ID, or null if manual pick is needed. */
  allegroCategoryId: string | null;
  /** Which step of the 3-step fallback produced the result. */
  method: CategoryResolutionMethod;
}

/**
 * Per-variant outcome of the batch EAN→category resolve (#795). Mirrors the BE
 * `EanMatchResult` discriminated union from `@openlinker/core/listings`
 * (duplicated FE-side per #591 — same convention as `CategoryResolutionMethod`
 * above). The richer envelope (vs single-resolve's flat shape) carries the
 * `multi-match` candidate list the bulk-wizard edit modal surfaces (#740 / #792).
 */
export const EanMatchResultKindValues = [
  'matched',
  'multi-match',
  'no-ean',
  'no-match',
  // The marketplace could not be asked (error / timeout) - nothing is known
  // about its catalogue, so it must not read as `no-match` (#4462).
  'unavailable',
] as const;
export type EanMatchResultKind = (typeof EanMatchResultKindValues)[number];

export interface EanMatchCandidate {
  allegroCategoryId: string;
  productCardId: string;
  /** Allegro display name for the candidate-picker chip. */
  name?: string;
}

/**
 * How a `matched` batch result was resolved (#1522). Absent ⇒ `auto_detect`
 * (an EAN catalogue match). `category_mapping` marks a result produced by the
 * configured per-source-category mapping fallback (no catalogue card).
 */
export type EanMatchMethod = 'auto_detect' | 'category_mapping';

/** A catalogue card the resolver found but did not use (#3994). */
export interface EanMatchCardRef {
  allegroCategoryId: string;
  productCardId: string;
}

export type EanMatchResult =
  | {
      kind: 'matched';
      allegroCategoryId: string;
      productCardId: string;
      method?: EanMatchMethod;
      /** The card sits in the category the operator's mapping names (#3994). Absent = not compared. */
      mappingAgrees?: true;
      /** A card matched in a different category than the mapping; the mapping won (#3994). */
      overriddenCard?: EanMatchCardRef;
    }
  | { kind: 'multi-match'; candidates: EanMatchCandidate[] }
  | { kind: 'no-ean' }
  | { kind: 'no-match' }
  | { kind: 'unavailable' };

/**
 * Request body for `POST /listings/connections/:connectionId/categories/resolve-batch`
 * (#795). One result entry per item, keyed by `variantId`. `sourceCategoryIds`
 * (#1522) enables the configured-mapping fallback when the EAN yields no match.
 */
export interface ResolveCategoriesBatchRequest {
  items: Array<{ variantId: string; ean: string | null; sourceCategoryIds?: string[] }>;
}

/** Response from the batch resolve route (#795). Keyed by `variantId`. */
export interface ResolveCategoriesBatchResponse {
  results: Record<string, EanMatchResult>;
}

/**
 * NDJSON line vocabulary for `POST .../categories/resolve-stream` (#2211,
 * epic #2205). Mirrors `EanCategoryMatchStreamEvent` from
 * `@openlinker/core/listings`, duplicated FE-side per #591 - same convention as
 * `EanMatchResult` above. The transport-only `keep-alive` line is deliberately
 * NOT modelled: it carries no outcome, so the decoder drops it rather than
 * widening this union with a kind every consumer would have to ignore.
 */
export const EanCategoryMatchStreamCompletionValues = ['complete', 'aborted', 'failed'] as const;
export type EanCategoryMatchStreamCompletion =
  (typeof EanCategoryMatchStreamCompletionValues)[number];

/** One variant's outcome. At most one per requested item. */
export interface EanCategoryMatchStreamResultEvent {
  kind: 'result';
  variantId: string;
  result: EanMatchResult;
}

/**
 * Terminal line, emitted exactly once and always last - on the failure path
 * too, because the 200 status is committed with the first line. Reaching
 * end-of-body without it means the run was truncated.
 */
export interface EanCategoryMatchStreamDoneEvent {
  kind: 'done';
  resolvedCount: number;
  unresolvedCount: number;
  completion: EanCategoryMatchStreamCompletion;
  /**
   * `false` means no destination catalogue was consulted at all, so every
   * `no-match` in this stream says nothing about the operator's barcodes and
   * must not become a category blocker (#1934/F10 is what the inverse costs).
   */
  catalogueLookupPerformed: boolean;
}

export type EanCategoryMatchStreamEvent =
  | EanCategoryMatchStreamResultEvent
  | EanCategoryMatchStreamDoneEvent;

// ── Attribute projection preview (#3995) ─────────────────────────────────────

/** One variant to preview, under the category it will be submitted with. */
export interface AttributeProjectionPreviewItem {
  variantId: string;
  categoryId: string;
  /** The operator's per-offer EAN override, when set. */
  ean?: string;
}

export interface BundleOfferPreviewItem {
  variantId: string;
  categoryId?: string;
}

export interface BundleOfferPreviewRequest {
  items: BundleOfferPreviewItem[];
}

/** How a bundle component enters the product-set offer (#3520). */
export const BundleComponentModeValues = [
  'own-offer',
  'catalog-card',
  'new-product',
  'missing',
] as const;
export type BundleComponentMode = (typeof BundleComponentModeValues)[number];

export interface BundleComponentProblem {
  code: string;
  message: string;
}

export interface BundleOfferPreviewComponent {
  variantId: string;
  productId: string;
  name: string;
  sku: string | null;
  quantity: number;
  giftSlot: boolean;
  imageUrl: string | null;
  mode: BundleComponentMode;
  externalOfferId?: string;
  cardCategoryId?: string;
  /** Units of this component the channel may promise now; null when unknown. */
  availableUnits?: number | null;
  problems: BundleComponentProblem[];
}

export type BundleOfferPreviewEntry =
  | {
      variantId: string;
      status: 'ok';
      components: BundleOfferPreviewComponent[];
      suggestedCategoryId: string | null;
      availableSets: number | null;
      limitingComponentVariantId: string | null;
    }
  | { variantId: string; status: 'not-a-bundle' }
  | {
      variantId: string;
      status: 'failed';
      reason: 'planning-unsupported' | 'preview-failed';
      /** Components with a photo; sent with `planning-unsupported` only. */
      componentImageCount?: number;
      /** Units of the one component in a multipack; sent with `planning-unsupported` only. */
      packQuantity?: number;
    };

export interface BundleOfferPreviewResponse {
  entries: BundleOfferPreviewEntry[];
}

export interface AttributeProjectionPreviewRequest {
  items: AttributeProjectionPreviewItem[];
}

/** The rule that produced a value - mirrors the backend `ProjectedParameterRuleRef`. */
export interface ProjectedParameterRuleRef {
  id: string;
  kind: 'fixed' | 'copy-remap' | 'place-value';
  sourceAttributeKey?: string;
  remapped?: boolean;
  placeSource?: 'name' | 'variant' | 'manufacturer' | 'ean' | 'sku' | 'weight';
}

/**
 * Where one projected value came from. `rejected` means the destination's
 * dictionary has no such entry, so the value is dropped at publish and the
 * parameter still needs one.
 */
export interface ProjectedParameterOrigin {
  parameterId: string;
  parameterName: string;
  section: CategoryParameterSection;
  source: 'rule' | 'mapping';
  rawValue: string;
  outcome: 'accepted' | 'rejected';
  rule?: ProjectedParameterRuleRef;
}

export interface ProjectedParameterRestrictionIssue {
  code: string;
  severity: 'block' | 'warn';
  parameterId: string;
  parameterName: string;
  message: string;
}

export type AttributeProjectionPreviewEntry =
  | {
      variantId: string;
      categoryId: string;
      status: 'ok';
      /** What the publish will send from mappings and rules. */
      parameters: OfferParameter[];
      unresolvedRequired: { id: string; name: string; section: CategoryParameterSection }[];
      restrictionIssues: ProjectedParameterRestrictionIssue[];
      origins: ProjectedParameterOrigin[];
    }
  | {
      variantId: string;
      categoryId: string;
      status: 'failed';
      /** `variant-not-found` / `projection-failed`; open so a newer server reason still renders as a failure. */
      reason: string;
    };

export interface AttributeProjectionPreviewResponse {
  entries: AttributeProjectionPreviewEntry[];
}

/**
 * #3962 - where a product is on sale after it was deleted at the source:
 * one row per listing (marketplace offer or shop product), and what
 * OpenLinker did about it. Mirrors `ProductSaleStatusResponseDto`.
 */
export type ListingSaleState = 'on_sale' | 'off_sale' | 'unknown';
export type ListingSaleHoldMethod = 'stock_zero' | 'unpublished' | 'none';
export type ListingSaleHoldOutcome = 'applied' | 'not_possible' | 'failed';
export type ListingSaleHoldReason = 'stock_sync_off' | 'no_stock_write' | 'error';

export interface ListingSaleRowHold {
  id: string;
  method: ListingSaleHoldMethod;
  outcome: ListingSaleHoldOutcome;
  outcomeReason: ListingSaleHoldReason | null;
  appliedAt: string;
}

export interface ListingSaleRow {
  connectionId: string;
  entityType: 'Offer' | 'ShopProduct';
  externalId: string;
  externalParentId: string | null;
  internalVariantId: string | null;
  channelStatus: string | null;
  quantity: number | null;
  lastCheckedAt: string | null;
  hold: ListingSaleRowHold | null;
  state: ListingSaleState;
}

export interface ProductSaleStatusResponse {
  productId: string;
  deletedAtSource: boolean;
  deletedAt: string | null;
  staleVariantIds: string[];
  staleSkus: string[];
  ordersSinceDeletion: number | null;
  checkedAt: string | null;
  rows: ListingSaleRow[];
}

export interface ReleaseSaleHoldsResponse {
  released: string[];
  failed: { holdId: string; message: string }[];
}

export interface SaleHoldAttentionCountResponse {
  productsStillOnSale: number;
}
