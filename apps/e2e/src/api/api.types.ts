/**
 * API response types
 *
 * Neutral, hand-maintained mirrors of the OpenLinker REST response shapes the
 * E2E suite consumes. Kept deliberately minimal — only the fields the tests
 * read — and colocated so specs never reach into `apps/web` or `libs/*` types
 * (this package is isolated from the rest of the monorepo).
 *
 * @module api
 */

export interface LoginResponse {
  access_token: string;
}

// ── Access control (demo mode, registration, RBAC) ──────────────────────────

/** GET /system/config (public) — server-driven runtime flags read at startup. */
export interface SystemConfig {
  /** True when OL_DEMO_MODE=true is set in the API's environment. */
  demoMode: boolean;
  /** Demo-only third-party integration config (present only in demo mode). */
  demoIntegrations?: Record<string, unknown>;
}

/**
 * GET /auth/me — the authenticated user's role + derived permissions. The
 * endpoint lives under `/auth/me` (not `/me`); the client prepends `/v1`.
 */
export interface MeResponse {
  id: string;
  username: string;
  email: string | null;
  role: string;
  /** Permissions derived from the role (`{resource}:{action}`), e.g. `orders:read`. */
  permissions: string[];
}

/** POST /auth/register (public) request body. */
export interface RegisterInput {
  username: string;
  email: string;
  password: string;
}

/** A single row of GET /users (admin only). */
export interface UserSummary {
  id: string;
  username: string;
  email: string | null;
  role: string;
  status: string;
  createdAt?: string;
}

/** GET /users (admin only) response — note the `users` key, not `items`. */
export interface UserListResponse {
  users: UserSummary[];
  total: number;
}

/** POST /users/:id/approve request body — the role to assign on approval. */
export interface ApproveUserInput {
  role: string;
}

/** Optional server-side filter/pagination for GET /users. */
export interface ListUsersQuery {
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface ServiceHealth {
  status: 'ok' | 'warning' | 'error';
  message?: string;
}

export interface InternalHealthResponse {
  status: 'ok' | 'error';
  version?: string;
  services?: Record<string, ServiceHealth>;
  timestamp?: string;
}

export interface Connection {
  id: string;
  name: string;
  platformType: string;
  status: 'active' | 'disabled' | 'error' | 'needs_reauth';
  config: Record<string, unknown> | null;
  credentialsBacked: boolean;
  adapterKey: string | null;
  enabledCapabilities: string[];
  supportedCapabilities: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ExternalIdMapping {
  externalId: string;
  platformType: string;
  connectionId: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  /**
   * Soft-deleted at the master (#1478/#1599): the master stopped reporting this
   * variant, so it is excluded from availability and its offers are paused.
   *
   * A spec asserting anything about what a product currently HAS must filter on
   * this. A stale row is history, not catalogue - counting it reads a retired
   * variant as a live one.
   */
  isStale?: boolean;
  sku: string | null;
  attributes: Record<string, unknown> | null;
  ean: string | null;
  gtin: string | null;
  price: number | null;
  externalIds?: ExternalIdMapping[];
}

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  price: number | null;
  currency: string | null;
  /**
   * Master description, stored as raw HTML (#2201). Present on the list and
   * detail reads; `null` when the source shop carries none.
   */
  description?: string | null;
  /**
   * How many variants the product has, on the LIST read.
   *
   * The list projection deliberately omits `variants` (pinned by
   * `products.controller.spec.ts`), so this is the only variant fact available
   * without a second request per product - which matters for a spec that needs
   * to pick, say, a single-variant product out of a page.
   */
  variantCount?: number;
  /**
   * Available to promise summed over the product's variants, on the LIST read.
   * `null` means OpenLinker does not know (never zero); absent means the
   * payload predates the field.
   */
  availableToPromise?: number | null;
  /** The bundle summary on the LIST read; null for a plain product (#3569). */
  bundle?: { variantId: string } | null;
  /** Per-connection listed-variant counts, on the LIST read (#1720). */
  listingsCoverage?: { connectionId: string; listedVariants: number }[];
  /** Only on the DETAIL read (`GET /products/:id`), never on the list. */
  variants?: ProductVariant[];
  /**
   * Master-supplied image URLs, cover first (`product-response.dto.ts`).
   *
   * OpenLinker never fetches these - it stores the master's URL verbatim and
   * the operator's BROWSER dereferences it - so a spec that checks an image
   * must request it from a browser context, not from Node.
   */
  images?: string[] | null;
  /**
   * The master's VAT rate as a percent-as-string code (`'23'`, `'0'`, `'zw'`),
   * projected onto the catalogue at product-sync time (#3357, ADR-063).
   *
   * `null` with a non-null `taxRateReadAt` is the master answering "no rate" -
   * a real, persisted answer. `null` with a null `taxRateReadAt` means nobody
   * asked yet, or the read FAILED and the failure was swallowed as a warn,
   * which is a different thing and is what a spec proving a read works must
   * distinguish.
   */
  taxRate?: string | null;
  taxRateReadAt?: string | null;
  taxRateUnknownReason?: string | null;
  externalIds?: ExternalIdMapping[];
  createdAt: string;
  updatedAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface InventoryItem {
  id: string;
  productId: string;
  productVariantId: string | null;
  availableQuantity: number;
  reservedQuantity: number;
  locationId: string | null;
  updatedAt: string;
}

export interface InventoryAvailability {
  productVariantId: string;
  totalAvailable: number;
  locationCount: number;
  /**
   * Live inventory rows for the variant, pooled ones included. `0` means stock
   * was never synced; `locationCount` cannot say that because a pooled position
   * counts 0.
   */
  positionCount: number;
  /**
   * What OpenLinker is willing to PROMISE (#2321): stock net of outstanding
   * holds, clamped at zero. `null` means OpenLinker does not know, which a
   * caller must never read as `0` - an absent number written as zero is how a
   * healthy catalogue stops selling.
   */
  availableToPromise?: number | null;
}

export interface InventoryAvailabilityResponse {
  items: InventoryAvailability[];
}

export interface OfferCreationSummary {
  status: string;
  externalOfferId?: string | null;
}

/**
 * A submitted section-tagged category parameter, as persisted on the
 * offer-creation request snapshot (`overrides.parameters`, #1071).
 */
export interface SubmittedOfferParameter {
  id: string;
  values?: string[];
  valuesIds?: string[];
  rangeValue?: { from: string; to: string };
  section: CategoryParameterSection;
}

export interface OfferCreationRequestOverrides {
  title?: string;
  description?: string | null;
  categoryId?: string;
  productCardId?: string;
  imageUrls?: string[] | null;
  /** Submitted neutral category parameters (#1071). */
  parameters?: SubmittedOfferParameter[];
  /** Un-modeled platform knobs only (policy ids, etc.) — NOT category params. */
  platformParams?: Record<string, unknown>;
}

/** Persisted snapshot of the create-offer request payload (schemaVersion 1). */
export interface OfferCreationRequestPayload {
  schemaVersion: number;
  internalVariantId: string;
  stock: number;
  publishImmediately: boolean;
  price?: { amount: number; currency: string };
  overrides?: OfferCreationRequestOverrides;
}

/** GET /listings/connections/:connectionId/offers/creation/:recordId */
export interface OfferCreationStatus {
  id: string;
  connectionId: string;
  internalVariantId: string;
  status: string;
  externalOfferId: string | null;
  request?: OfferCreationRequestPayload | null;
}

export interface BulkBatchRecordSummary {
  id: string;
  internalVariantId: string;
  status: string;
  externalOfferId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Structured failure reasons; populated only when `status === 'failed'`. */
  errors: Array<{ code?: string; field?: string; message?: string }> | null;
}

/** GET /listings/bulk-create/:batchId */
export interface BulkBatchSummary {
  id: string;
  connectionId: string;
  status: string;
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  records: BulkBatchRecordSummary[];
}

export interface OfferMapping {
  id: string;
  entityType: string;
  internalId: string;
  externalId: string;
  platformType: string;
  connectionId: string;
  context: Record<string, unknown> | null;
  offerCreation?: OfferCreationSummary;
  linkedProductId?: string;
  /** Present on the `GET /listings` projection (#2023/#2024), absent elsewhere. */
  identity?: ListingIdentity | null;
  channelStatus?: ListingChannelStatus | null;
  commercial?: ListingCommercial | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderSyncStatus {
  destinationConnectionId: string;
  status: 'pending' | 'syncing' | 'synced' | 'failed';
  syncedAt: string | null;
  externalOrderId: string | null;
  externalOrderNumber: string | null;
  error: string | null;
}

export interface OrderRecord {
  internalOrderId: string;
  /**
   * Why OpenLinker did NOT route this order to the pack bench while the OMS
   * is on (#3455/#3487/#3488): `own-shop-order`, `shipped-by-other-system`,
   * `mirrored-before-routing`, `source-fulfilled`. Not a hold.
   */
  fulfillmentRoutingSkipReason?: string | null;
  /** Why routing is HOLDING the order in OpenLinker (#3485), e.g. `routing-refused`. */
  fulfillmentBlockReason?: string | null;
  fulfillmentBlockDetail?: string | null;
  /** The order's live work objects (#3482); absent when it has none. */
  handledInOpenLinker?: { stage: string; workCount: number; assignment: string; assignedToUserId: string | null };
  /** The durable cancellation marker; `null` while the order stands. */
  cancelledAt?: string | null;
  customerId: string | null;
  sourceConnectionId: string;
  sourceEventId: string | null;
  orderSnapshot: Record<string, unknown>;
  syncStatus: OrderSyncStatus[];
  recordStatus: 'ready' | 'awaiting_mapping' | 'source_deleted';
  createdAt: string;
  updatedAt: string;
  /**
   * Why routing deliberately left this order alone (#3455, #3487, #4452);
   * `own-shop-order` for an order from a shop the operator packs in.
   */
  fulfillmentRoutingSkipReason?: string | null;
  /** Why OpenLinker holds the order instead of mirroring it (#3485). */
  fulfillmentBlockReason?: string | null;
  /** Present once OpenLinker holds live fulfilment work for the order (#3482). */
  handledInOpenLinker?: { stage: string; workCount: number };
  /**
   * Why OpenLinker issued no fiscal document for this order (#2100, ADR-041
   * decision 11). `null` = nothing blocking. Optional so the suite stays green
   * against an API that predates the field.
   */
  salesDocumentBlockReason?: string | null;
  /** The routing reason paired with a `'unresolved-routing'` block (ADR-041 §107). */
  salesDocumentUnresolvedReason?: string | null;
  /** PII-free elaboration of the block reason (ids and counts only). */
  salesDocumentBlockDetail?: string | null;
  /**
   * The buyer's tax number as the SOURCE reported it (#2599/#2822), carried
   * verbatim and never format-checked.
   *
   * Three states, and they are not the same: absent means the source asserted
   * nothing, `''` means it positively asserted the buyer has none, and anything
   * else is the number. Optional so the suite stays green against an API that
   * predates the field.
   */
  buyerTaxId?: string | null;
  /**
   * The batched per-order sales-document projection (#2516/#2552, ADR-065).
   * Optional/loosely-typed here — this suite only reads a handful of fields
   * off it and is not the FE-001 contract mirror for the full shape.
   */
  salesDocument?: {
    documentKind: string | null;
    document: { kind: string; regulatoryStatus?: string | null } | null;
    otherRecords?: unknown[];
    /** DEF-26: the sale changed after its document was made. */
    afterIssueAttention?: string | null;
  };
}

/**
 * `GET /orders/status-summary` (#929, extended #2100).
 *
 * The five health buckets partition the set, so `total` equals their sum.
 * `salesDocumentBlocked` rides along and is deliberately NOT a member — a blocked
 * order is also in exactly one health bucket — so it must never be added in.
 */
export interface OrderHealthSummary {
  total: number;
  sourceDeleted: number;
  awaitingMapping: number;
  needsAttention: number;
  synced: number;
  awaitingDispatch: number;
  salesDocumentBlocked?: number;
}

/** POST /invoices — server assembles lines/buyer from the order. */
/** Scheme-tagged buyer tax id; presence drives B2B (company), absence B2C. */
export interface BuyerTaxIdInput {
  scheme: string;
  value: string;
}

export interface IssueInvoiceInput {
  connectionId: string;
  orderId: string;
  buyerTaxId?: BuyerTaxIdInput;
  documentType?: string;
  idempotencyKey?: string;
  buyerIsPublicSectorEntity?: boolean;
  buyerIsTaxGroupMember?: boolean;
  /** Warning codes accepted after a 422 `acknowledgement-required` / 409 `warningCode`. */
  acknowledgeWarnings?: string[];
  /** DEF-20: per-issue fiscal annotations (KSeF Adnotacje). */
  annotations?: {
    cashAccounting?: boolean;
    selfBilling?: boolean;
    splitPayment?: boolean;
    triangulation?: boolean;
    marginScheme?: boolean;
    marginKind?: 'travel-services' | 'used-goods' | 'works-of-art' | 'collectors-items';
    exemptionBasis?: { kind: 'statute' | 'directive' | 'other'; text: string };
  };
  /** DEF-30: extra parties (KSeF Podmiot3). */
  additionalParties?: Array<{ role: string; name: string; taxId?: BuyerTaxIdInput }>;
  /** DEF-20: per-line GTU / Procedura markers, keyed by order line id. */
  lineClassifications?: Array<{ orderLineId: string; gtuCode?: string; procedureCode?: string }>;
}

export interface InvoiceRecord {
  id: string;
  connectionId: string;
  orderId: string;
  providerType: string;
  documentType: string;
  status: 'pending' | 'issuing' | 'issued' | 'failed';
  providerInvoiceId: string | null;
  providerInvoiceNumber: string | null;
  regulatoryStatus: 'not-applicable' | 'submitted' | 'cleared' | 'accepted' | 'rejected';
  clearanceReference: string | null;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
  failureMode?: 'rejected' | 'in-doubt' | null;
  failureCode?: string | null;
  failureReason?: string | null;
}

export interface MarketplaceOfferPrice {
  amount: string;
  currency: string;
}

export interface MarketplaceOfferCategory {
  id: string;
  name?: string;
}

/**
 * A filled, section-tagged parameter on the live marketplace offer (#1482 —
 * present only when the running API exposes the extended MarketplaceOffer
 * read model; older stacks omit the field entirely).
 */
export interface MarketplaceOfferParameter {
  id: string;
  name?: string;
  values?: string[];
  valuesIds?: string[];
  rangeValue?: { from: string; to: string };
  section: CategoryParameterSection;
}

/** Product-set linkage for catalog-grouped offers (#1482). */
export interface MarketplaceOfferProductSetItem {
  productId?: string;
  quantity?: number;
}

/** Adapter-fetched live offer (GET /listings/:id/offer). */
export interface MarketplaceOffer {
  externalId: string;
  title: string;
  description?: string;
  imageUrl?: string;
  price: MarketplaceOfferPrice;
  availableQuantity: number;
  status: string;
  category?: MarketplaceOfferCategory;
  marketplaceUrl?: string;
  endsAt?: string;
  parameters?: MarketplaceOfferParameter[];
  productSet?: MarketplaceOfferProductSetItem[];
}

export type CategoryParameterSection = 'offer' | 'product';

/** A single category parameter definition (GET .../categories/:id/parameters). */
export interface CategoryParameter {
  id: string;
  name: string;
  type: string;
  required: boolean;
  unit?: string;
  section: CategoryParameterSection;
}

export interface CategoryParametersResponse {
  parameters: CategoryParameter[];
}

export interface InvoiceTaxId {
  scheme: string;
  value: string;
}

export interface InvoiceParty {
  name: string;
  taxId: InvoiceTaxId | null;
  address?: Record<string, unknown>;
}

export interface InvoiceContentLine {
  name: string;
  quantity: number;
  unitNet: string;
  taxRate: string;
  net: string;
  tax: string;
  gross: string;
}

export interface InvoiceTaxBreakdown {
  rate: string;
  net: string;
  tax: string;
  gross: string;
}

export interface InvoiceContentTotals {
  net: string;
  tax: string;
  gross: string;
}

/** Amount/tax surface of an issued document (GET /invoices/:id/content). */
export interface IssuedDocumentContent {
  seller: InvoiceParty | null;
  buyer: InvoiceParty;
  lines: InvoiceContentLine[];
  taxBreakdown: InvoiceTaxBreakdown[];
  totals: InvoiceContentTotals;
  currency: string;
  issueDate: string | null;
  saleDate: string | null;
  payment?: { method: string; paidAt: string | null } | null;
}

export type ShipmentStatus =
  | 'draft'
  | 'generated'
  | 'dispatched'
  | 'in-transit'
  | 'delivered'
  | 'failed'
  | 'cancelled';

/**
 * Mirrors `ShipmentResponseDto`. Note the WRITE-ONLY fields: `GenerateLabelInput`
 * accepts `cod` and `insuredValue`, but the read model exposes neither, so no
 * spec can assert that a COD amount or a declared value actually reached the
 * carrier - a success-path assertion on a COD/insured dispatch would pass
 * identically with those arguments deleted. The real coverage for those flows is
 * the REJECTION path (a malformed amount 400s, an unsupported carrier 502s).
 * Closing the gap needs the fields on the API response DTO, which is outside
 * this package.
 */
export interface Shipment {
  id: string;
  orderId: string;
  connectionId: string;
  shippingMethod: string;
  status: ShipmentStatus;
  providerShipmentId: string | null;
  paczkomatId: string | null;
  sourceDeliveryMethodId: string | null;
  trackingNumber: string | null;
  carrier: string | null;
  labelPdfRef: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * POST /shipments/:id/cancel response (`CancelShipmentResponseDto`, apps/api).
 * NOT a bare `Shipment` - the row plus `cancelledAfterDispatch`, the one fact
 * the row itself cannot express (whether the dispatch notification had
 * already run when the cancel landed, per #3365).
 */
export interface CancelShipmentResult {
  shipment: Shipment;
  cancelledAfterDispatch: boolean;
}

/** Decimal-string money descriptor shared by COD and insured-value inputs. */
export interface ShippingMoneyInput {
  amount: string;
  currency: string;
}

export interface GenerateLabelInput {
  sourceConnectionId: string;
  sourceDeliveryMethodId?: string;
  orderId: string;
  deliveryIntent?: 'pickup_point' | 'address';
  paczkomatId?: string;
  recipient?: Record<string, unknown>;
  parcel?: Record<string, unknown>;
  cod?: ShippingMoneyInput;
  /** Declared value to insure the parcel for (#1542). Carriers that don't support insurance ignore it. */
  insuredValue?: ShippingMoneyInput;
}

export interface DispatchResult {
  kind: 'dispatched' | 'omp_fulfilled';
  shipment?: Shipment;
}

/** POST /connections/:id/test response (`ConnectionTestResultDto`). */
export interface ConnectionTestResult {
  success: boolean;
  message: string;
  latencyMs?: number;
  outcome?: string;
}

/** GET /shipments query (subset of `ListShipmentsQueryDto` the e2e suite filters on). */
export interface ListShipmentsQuery {
  orderId?: string;
  connectionId?: string;
  status?: ShipmentStatus;
  limit?: number;
  offset?: number;
}

/** GET /pickup-points item (`PickupPointResponseDto`), narrowed to what the e2e suite reads. */
export interface PickupPoint {
  providerId: string;
  name: string;
  address: { line1: string; city: string; postalCode: string; country: string };
  status: string;
  /** `apm` = an unattended locker, `pop` = a staffed point; absent when the carrier does not say. */
  pointType?: string;
}

/** GET /pickup-points query (`ListPickupPointsQueryDto`). */
export interface PickupPointSearchQuery {
  connectionId: string;
  postalCode?: string;
  city?: string;
  searchText?: string;
  limit?: number;
}

/** A raw (binary) response — used for label PDF / UPO retrieval. */
/** One carrier-offered pickup slot: a calendar day and its hours (#831). */
export interface PickupWindow {
  date: string;
  from: string;
  to: string;
}

/** `POST /courier-pickups/windows`: the slots, and whether the day alone can be booked. */
export interface PickupWindowsAnswer {
  windows: PickupWindow[];
  dayOnly: boolean;
}

/** `GET /courier-pickups/capabilities` for one carrier account (#831). */
export interface PickupCapabilities {
  canBook: boolean;
  proposesWindows: boolean;
  canCancel: boolean;
  canCancelConfirmed: boolean;
  issuesProtocol: boolean | null;
  dropOffMethods: string[];
}

/** One courier visit booked for a batch of one carrier account's parcels (#831). */
export interface CourierPickup {
  id: string;
  connectionId: string;
  carrier: string | null;
  status: string;
  shipmentIds: string[];
  window: PickupWindow | null;
  carrierPickupReference: string | null;
  providerCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A recorded handover of parcels to the courier (#831). */
export interface CourierHandover {
  id: string;
  connectionId: string;
  shipmentIds: string[];
  hasProtocol: boolean;
  protocolContentType: string | null;
  protocolIssue: 'later' | 'failed' | null;
  protocolIssueMessage: string | null;
  createdAt: string;
}

/** `POST /courier-handovers`: the handover, and what happened to each parcel. */
export interface CourierHandoverResult {
  handover: CourierHandover | null;
  shipments: { shipmentId: string; outcome: string; relayQueued: boolean }[];
}

export interface RawResponse {
  status: number;
  ok: boolean;
  contentType: string | null;
  byteLength: number;
}

export type SyncJobStatus = 'queued' | 'running' | 'succeeded' | 'dead';

export interface SyncJob {
  id: string;
  jobType: string;
  connectionId: string;
  status: SyncJobStatus;
  outcome: 'ok' | 'business_failure' | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncJobListQuery {
  connectionId?: string;
  jobType?: string;
  status?: SyncJobStatus;
  /** Server maximum is 100 (`ListSyncJobsQueryDto.limit` is `@Max(100)`). */
  limit?: number;
  offset?: number;
}

export interface SyncJobListResponse {
  items: SyncJob[];
  total: number;
  limit: number;
  offset: number;
}

export interface EnqueueSyncJobInput {
  connectionId: string;
  jobType: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
}

export interface EnqueueSyncJobResponse {
  jobId: string;
  jobType?: string;
  connectionId?: string;
  isExisting?: boolean;
}

/**
 * Response of `POST /connections/:id/webhooks/secret/rotate` — the plaintext
 * webhook secret, revealed exactly once. The E2E webhook spec captures it to
 * sign an inbound request the way the external platform would.
 */
export interface RotateWebhookSecretResponse {
  secret: string;
  revealedOnce: boolean;
  warning: string;
}

/**
 * Result of firing a raw inbound webhook at `/webhooks/:provider/:connectionId`
 * (version-neutral ingress — no `/v1` prefix). Status + parsed body only.
 */
export interface InboundWebhookResult {
  status: number;
  ok: boolean;
  body: unknown;
}

/** Filters for `GET /webhook-deliveries`. */
export interface ListWebhookDeliveriesQuery {
  provider?: string;
  connectionId?: string;
  eventType?: string;
  status?: string;
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
}

/**
 * A row from `GET /webhook-deliveries` (summary view — no payload). The webhook
 * spec asserts on `signatureValid`, `status`, and the `downstream*` fields that
 * capture the enqueue outcome.
 */
export interface WebhookDeliverySummary {
  id: string;
  eventId: string;
  provider: string;
  connectionId: string;
  eventType: string | null;
  objectType: string | null;
  externalId: string | null;
  receivedAt: string;
  signatureValid: boolean | null;
  dedupResult: string | null;
  status: string;
  rejectionReason: string | null;
  publishedMessageId: string | null;
  downstreamJobId: string | null;
  downstreamJobType: string | null;
  dlqReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoutingRule {
  id: string;
  sourceConnectionId: string;
  sourceDeliveryMethodId: string;
  processorKind: string;
  processorConnectionId: string;
  /** Carrier service a broker connection should buy for this rule (#4497); null = the connection default. */
  providerServiceId?: string | null;
}

/** `GET /connections/:id/shipping-services` entry: a carrier service a broker connection can buy. */
export interface ShippingServiceOption {
  id: string;
  name: string;
  carrier: string;
  methods: string[];
}

export interface RoutingRuleInput {
  sourceDeliveryMethodId: string;
  processorKind: string;
  processorConnectionId: string;
  /** Omitting it on a full-replace PUT clears it, so callers re-sending existing rules must carry it over. */
  providerServiceId?: string | null;
}

/**
 * PUT /connections/:connectionId/mappings/categories/:sourceCategoryId body -
 * the destination (Allegro) category a source (PrestaShop) category maps to.
 * `:connectionId` is the marketplace the mapping is for.
 * Mirrors the FE `upsertCategoryMapping` payload.
 */
export interface CategoryMappingInput {
  /** The master (catalogue) connection that owns the source category (#3993). */
  sourceConnectionId: string;
  allegroCategoryId: string;
  allegroCategoryName: string;
  allegroCategoryPath?: string;
}

export interface ConnectionFilters {
  platformType?: string;
  status?: string;
}

/** POST /connections request body. Exactly one of `credentials`/`credentialsRef` is required. */
export interface CreateConnectionInput {
  name: string;
  platformType: string;
  config: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  credentialsRef?: string;
  adapterKey?: string;
  enabledCapabilities?: string[];
  /** Where order sync starts (#4228). Absent means `{ mode: 'now' }` for an order source. */
  orderSyncStart?: OrderSyncStartInput;
}

/** `orderSyncStart` on `POST /connections` (#4228). `from` is `YYYY-MM-DD` or an ISO date-time. */
export type OrderSyncStartInput =
  | { mode: 'now' }
  | { mode: 'all' }
  | { mode: 'from'; from: string };

/** The slice of `GET /connections/:id/sync-status` the order-sync-start suite reads (#4228). */
export interface ConnectionSyncStatus {
  /** ISO timestamp the feed was started from "now"; null when no start was recorded. */
  orderSyncStartedAt: string | null;
}

/** PATCH /connections/:id request body — all fields optional. */
export interface UpdateConnectionInput {
  name?: string;
  status?: 'active' | 'disabled' | 'error';
  config?: Record<string, unknown>;
  /** Top-level config keys merged into the stored config, keeping every other key (#4387). */
  configPatch?: Record<string, unknown>;
  adapterKey?: string;
  enabledCapabilities?: string[];
  /** Stored when order reading is being switched on (#4228). */
  orderSyncStart?: { mode: 'now' } | { mode: 'from'; from: string };
}

/** POST /connections/:id/webhooks/install response (#583). */
export interface InstallWebhooksResult {
  webhooksConfigured: boolean;
  testPingTriggered: boolean;
  warning?: string;
}

export interface ListProductsQuery {
  search?: string;
  limit?: number;
  offset?: number;
  /**
   * Narrows to the products a given connection is the MASTER of.
   *
   * A spec that asserts one integration's rules has to pass this: `/products`
   * is the whole catalogue, so an unscoped read checks a Subiekt rule against
   * a PrestaShop product and fails for a reason that has nothing to do with
   * what it is testing.
   */
  connectionId?: string;
}

export interface ListListingsQuery {
  connectionId?: string;
  platformType?: string;
  internalId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ListOrdersQuery {
  sourceConnectionId?: string;
  syncStatus?: string;
  limit?: number;
  offset?: number;
  /**
   * Sales-document block filter (#2100). An independent axis that composes with
   * `health` rather than competing with it. Typed `boolean | string` so a spec can
   * deliberately send a stray value and assert the 400 — a silent unfiltered list
   * would be the worse failure for a filter.
   */
  salesDocumentBlocked?: boolean | string;
}

export interface ListInvoicesQuery {
  status?: string;
  connectionId?: string;
  regulatoryStatus?: string;
  limit?: number;
  offset?: number;
}

// ── Invoicing: bulk issue / correction / resend / email / mark-paid / bank accounts ──

/** POST /invoices/bulk-issue request body (#1355). */
export interface BulkIssueInvoicesInput {
  connectionId: string;
  orderIds: string[];
}

export type BulkIssueOutcome = 'issued' | 'skipped' | 'failed';

export interface BulkIssueInvoiceResult {
  orderId: string;
  outcome: BulkIssueOutcome;
  invoiceId?: string;
  reason?: string;
}

export interface BulkIssueInvoicesResult {
  issued: number;
  skipped: number;
  failed: number;
  /** How many orders the request named (#1594, H-14). */
  total?: number;
  results: BulkIssueInvoiceResult[];
}

/** POST /invoices/:invoiceId/correct request line (#1241). */
export interface IssueCorrectionLineInput {
  originalLineNumber: number;
  newQuantity?: number;
  newUnitPriceGross?: number;
}

/** POST /invoices/:invoiceId/correct request body (#1241). */
export interface IssueCorrectionInput {
  /** Recommended, not required (DEF-32); at most 256 characters (DEF-25). */
  reason?: string;
  /** May be empty only together with `buyerOverride` (DEF-24). */
  lines: IssueCorrectionLineInput[];
  idempotencyKey?: string;
  buyerOverride?: IssueCorrectionBuyerOverrideInput;
  /** Warning codes accepted after a 422 `acknowledgement-required` / 409 `warningCode`. */
  acknowledgeWarnings?: string[];
}

/** Buyer-identity override on a correction (#1582). */
export interface IssueCorrectionBuyerOverrideInput {
  name: string;
  taxId?: { scheme: string; value: string };
  address: {
    line1: string;
    line2?: string | null;
    city: string;
    postalCode: string;
    countryIso2: string;
  };
  type: 'company' | 'private';
  isPublicSectorEntity?: boolean;
  isTaxGroupMember?: boolean;
}

/** POST /invoices/:invoiceId/send-email request body (#1353). */
export interface SendInvoiceEmailInput {
  locale?: string;
  sendCopy?: boolean;
}

/** POST /invoices/:invoiceId/send-email response (#1353). */
export interface SendInvoiceEmailResult {
  delivered: boolean;
  recipient: string | null;
}

/** POST /invoices/:invoiceId/mark-paid request body (#1362). Bare `{}` marks paid today. */
export interface MarkInvoicePaidInput {
  paidDate?: string;
}

/** GET /connections/:connectionId/bank-accounts row (#1303 follow-up). */
export interface InvoicingBankAccount {
  id: string;
  accountNumber: string;
  bankName: string;
  isDefault: boolean;
}

/** A raw binary response whose text body is also retained (source XML / documents). */
export interface RawTextResponse extends RawResponse {
  text: string;
}

/**
 * Per-product content state (#2201). Narrowed to what the rich-text specs read:
 * which channels have an editable description for this product.
 */
export interface ProductContentState {
  master: { baseValue: string | null; draftValue: string | null };
  channels: Array<{
    connectionId: string;
    connectionName: string;
    platformType: string;
    baseValue: string | null;
    draftValue: string | null;
  }>;
}

/**
 * A destination's declared description contract (ADR-046).
 *
 * Only the fields the e2e suite asserts on - the API returns more. `declared`
 * false means the destination declared nothing and the response is the
 * conservative shared subset, which the UI must say out loud rather than
 * presenting as authoritative.
 */
export interface DescriptionFormatView {
  shape: 'html' | 'plain-text';
  allowedTags: string[];
  allowedAttributes: Record<string, string[]>;
  contentModel: Record<string, string[]> | null;
  requiresBlockOpener: boolean;
  selfClosingVoids: boolean;
  maxBytes: number | null;
  declared: boolean;
  resolvedVia: 'OfferManager' | 'ProductPublisher' | null;
}

// ── Analytics (#2482) ───────────────────────────────────────────────────
//
// Narrowed to what the mockup-parity spec reads. `tax-a`/`tax-c` (both keyed
// on `order_records.taxRateEra = 'pre-rollout'`, written only by a one-time
// historical backfill migration and never by ingestion) are typed here for
// completeness of `CoverageCategory` but have no seed path in this suite —
// see the follow-up issue referenced from `tests/analytics/mockup-parity.spec.ts`.

export type CoverageCategory = 'currency' | 'tax-a' | 'tax-b' | 'tax-c' | 'product-matching' | 'no-cost';
export type CoverageResolutionStatus = 'open' | 'in-progress' | 'resolved' | 'failed';

/** GET /analytics/settings response. */
export interface AnalyticsSettingsView {
  displayCurrency: string;
  displayCurrencySource: 'setting' | 'default';
  rateBasis: 'current-rate' | 'order-date';
  includeBackfilledTaxRatesInNetSales: boolean;
  updatedAt: string | null;
  updatedByUserId: string | null;
}

/** PUT /analytics/settings request body. */
export interface UpdateAnalyticsSettingsInput {
  displayCurrency?: string | null;
  rateBasis?: 'current-rate' | 'order-date';
  includeBackfilledTaxRatesInNetSales?: boolean;
}

export interface CoverageCategoryRow {
  category: CoverageCategory;
  status: CoverageResolutionStatus;
  affectedCount: number;
  sampleOrderIds: string[];
  /** Only ever set on the `'currency'` row, and only while `status === 'in-progress'`. */
  activeRunId?: string | null;
}

/** GET /analytics/coverage (and /coverage/by-connection) response. */
export interface AnalyticsCoverageView {
  categories: CoverageCategoryRow[];
}

/** GET /analytics/coverage/currency/status/:runId and POST .../recalculate response. */
export interface AnalyticsRemediationRun {
  id: string;
  category: string;
  status: CoverageResolutionStatus;
  detail: string | null;
  affectedCount: number;
  triggeredByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface AnalyticsRangeQuery {
  from: string;
  to: string;
  sourceConnectionId?: string;
}

/** GET /analytics/coverage/currency/orders item (detail-currency modal row). */
export interface CurrencyMismatchOrder {
  internalOrderId: string;
  sourceConnectionId: string;
  nativeCurrency: string | null;
  stampedCurrency: string | null;
  stampedAt: string | null;
  lineProducts: { productId: string; variantId: string | null }[];
}

/** GET /analytics/coverage/tax/orders item (detail-tax / detail-novat / detail-postrollout modal row). */
export interface TaxCoverageLineRateObservation {
  productId: string;
  variantId: string | null;
  rateCode: string | null;
  state: 'known' | 'no-rate' | 'not-checked';
  unknownReason?: 'ambiguous' | 'unreadable' | 'not-configured' | null;
}

export interface TaxCoverageOrder {
  internalOrderId: string;
  sourceConnectionId: string;
  placedAt: string | null;
  lineRates: TaxCoverageLineRateObservation[];
}

/** GET /analytics/coverage/matching/orders item (detail-mapping modal row). */
export interface ProductMatchingOrder {
  internalOrderId: string;
  sourceConnectionId: string;
  recordStatus: 'awaiting_mapping' | 'source_deleted';
  mappingFailureReason: string | null;
  createdAt: string;
}

/** POST /analytics/coverage/tax/rerun-backfill response. */
export interface TaxRerunBackfillResult {
  scanned: number;
  updated: number;
}

/** GET /currency-settings response — narrowed to what the suite reads. */
export interface CurrencySettingsView {
  reportingCurrency: string;
  source: 'setting' | 'env' | 'default';
  supportedCurrencies: string[];
}

// ── Sales-document markets (#2563 M10, ADR-066) ─────────────────────────────
// Mirrored from `apps/api/src/sales-documents/http/dto/sales-document-market-response.dto.ts`.

export interface SalesDocumentMarketOutcome {
  kind: 'route' | 'aggregate' | 'unresolved' | 'acknowledged';
  documentKind?: string | null;
  connectionId?: string;
  reason?: string;
}

export interface SalesDocumentMarketRow {
  /** ISO 3166-1 alpha-2, or '*' for Rest of world. */
  country: string;
  /** Orders in the discovery window, or null when the country is configured-only. */
  orderCount: number | null;
  hasTemplate: boolean;
  ruleCount: number;
  invoiceDefaultConnectionId: string | null;
  receiptDefaultConnectionId: string | null;
  acknowledgedNoDocumentAt: string | null;
  outcome: SalesDocumentMarketOutcome;
}

export interface SalesDocumentMarketsResponse {
  windowDays: number;
  since: string;
  markets: SalesDocumentMarketRow[];
}

export interface SalesDocumentCountryDefault {
  id: string;
  country: string;
  documentKind: string;
  connectionId: string;
}

export interface SalesDocumentCountryAcknowledgment {
  country: string;
  acknowledgedAt: string;
}

/**
 * One persisted routing rule (#2170/#3189). `conditions` is left as `unknown[]`
 * deliberately: the condition union is a closed server-side vocabulary that has
 * already been narrowed twice (the `thresholdRef` → inline-amount change of
 * #3189), and a second copy of it here would drift silently. Specs that need a
 * condition assert on the RULE the composer rendered, never on this shape.
 */
export interface SalesDocumentRule {
  id: string;
  country: string;
  documentKind: string;
  connectionId: string;
  conditions: unknown[];
  effectiveFrom: string;
  effectiveTo: string | null;
  provenance: string | null;
}

/**
 * `POST /fiscal-registrations` answers **202 Accepted**, not the registration:
 * it records the request and enqueues `fiscalization.register`. A 202 therefore
 * says nothing about whether the sale was registered — read the order's
 * registration state for that.
 */
export interface AcceptedFiscalRegistration {
  orderId: string;
  connectionId: string;
  idempotencyKey: string;
  jobId: string;
  redrivenFromDead: boolean;
}

/** GET /orders/:orderId/fiscal-registration - the progress read behind the receipt panel. */
export interface FiscalRegistrationProgressView {
  progress:
    | 'not-requested'
    | 'queued'
    | 'running'
    | 'stalled'
    | 'interrupted'
    | 'registered'
    | 'rejected'
    | 'in-doubt';
  record: FiscalRegistrationRecordSummary | null;
}

export interface FiscalRegistrationRecordSummary {
  id: string;
  connectionId: string;
  orderId: string;
  providerType: string;
  status: string;
  documentReference: string | null;
  registeredAt: string | null;
}

/**
 * What the SOURCE marketplace says about an order (#3365).
 *
 * The read that finally lets a spec assert something about the marketplace
 * rather than about an OpenLinker row. `waybills: null` means the source does
 * not report them - a DIFFERENT claim from `[]`, which means it answered and
 * listed none.
 */
export interface SourceFulfillmentReadback {
  outcome: 'read' | 'unsupported' | 'unavailable';
  rawStatus: string | null;
  dispatched: boolean | null;
  waybills: { waybill: string; carrierId?: string; carrierName?: string }[] | null;
  detail?: string;
}

export interface SourceFulfillmentView {
  internalOrderId: string;
  sourceConnectionId: string;
  sourceConnectionName: string | null;
  externalOrderId: string | null;
  readback: SourceFulfillmentReadback | null;
  unmappedReason: 'no-source-mapping' | null;
  readAt: string;
}

/** Who a listing row is about, as `GET /listings` projects it (#2023). */
export interface ListingIdentity {
  productId: string | null;
  productName: string | null;
  variantLabel: string | null;
  sku: string | null;
  ean: string | null;
  imageUrl: string | null;
  isStale: boolean;
}

/** The channel's own publication state for a listing row (#816). */
export interface ListingChannelStatus {
  publicationStatus: string | null;
  lifecycle: string | null;
  lastStatusSyncedAt: string | null;
}

/**
 * What the CHANNEL reports the listing is selling at, and how many (#2024).
 *
 * Every field is independently nullable and `null` never means zero: a sparse
 * response records "not reported", which an operator cannot tell from a
 * sell-out if it is written as `0`.
 */
export interface ListingCommercial {
  price: string | null;
  currency: string | null;
  availableQuantity: number | null;
  lastCommercialSyncedAt: string | null;
}

// ── Inventory correction + movement history (G08) ─────────────────────────

export type StockCorrectionMode = 'set' | 'delta';
export type StockCorrectionReason = 'count_correction' | 'found' | 'damaged' | 'other';

/** `GET /inventory/:variantId/correction-target`. */
export interface StockCorrectionTarget {
  kind: 'ready' | 'refused';
  reason: string | null;
  connectionId: string | null;
  connectionName: string | null;
  platformType: string | null;
  currentQuantity: number | null;
}

export interface StockCorrectionInput {
  mode: StockCorrectionMode;
  quantity: number;
  operatorReason: StockCorrectionReason;
  note?: string;
  idempotencyKey: string;
  confirmLargeChange?: boolean;
}

/** The 200 body of `POST /inventory/:variantId/adjust`. */
export interface StockCorrectionResult {
  status: 'applied' | 'refused' | 'in_doubt';
  movementId: string;
  requestedDelta: number;
  quantityBefore: number | null;
  quantityAfter: number | null;
  deduplicated: boolean;
}

/** A 409 from the correction route: refused before the master was reached. */
export interface StockCorrectionConflict {
  code: string;
  currentQuantity?: number | null;
  [key: string]: unknown;
}

export type StockCorrectionOutcome =
  | { kind: 'result'; result: StockCorrectionResult }
  | { kind: 'conflict'; conflict: StockCorrectionConflict };

export interface StockMovement {
  kind: 'movement' | 'reservation';
  id: string;
  productVariantId: string | null;
  sku: string | null;
  reason: string | null;
  status: string;
  quantityBefore: number | null;
  quantityAfter: number | null;
  sourceKind: string | null;
  operatorReason: string | null;
  refusalReason: string | null;
  occurredAt: string;
}

export interface ListStockMovementsQuery {
  productVariantId?: string;
  kind?: 'all' | 'movements' | 'promised';
  limit?: number;
}

/** `GET /automations/:id` (#3554) - the fields the buyer-email spec reads. */
export interface AutomationRuleView {
  id: string;
  name: string;
  trigger: string;
  triggerConfig: Record<string, unknown>;
  conditions: unknown[];
  actions: unknown[];
  isActive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** `PUT /automations/:id` body (#3554). */
export interface AutomationRuleWriteInput {
  name: string;
  trigger: string;
  triggerConfig: Record<string, unknown>;
  conditions: unknown[];
  actions: unknown[];
  isActive?: boolean;
  effectiveFrom: string;
  effectiveTo?: string | null;
}

/** One row of `GET /orders/:id/buyer-emails` (#3554). */
export interface BuyerEmailDeliveryView {
  id: string;
  connectionId: string;
  templateKey: string;
  subjectRef: string;
  outcome: 'pending' | 'sent' | 'suppressed' | 'bounced';
  suppressionReason: string | null;
  suppressionMessage: string | null;
  createdAt: string;
}

/** `GET /sales-documents/batches/:connectionId` (#3583). Only what specs read. */
export interface SalesDocumentBatchOverview {
  connectionId: string;
  queueCounts: Record<string, number>;
  runningRun: SalesDocumentBatchRun | null;
}

export interface SalesDocumentBatchRun {
  id: string;
  status: string;
  trigger: string;
  eligibleCount: number;
  enqueuedCount: number;
  blockedCount: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface SalesDocumentBatchRunDetail {
  run: SalesDocumentBatchRun;
  items: Array<{
    orderId: string;
    documentKind: string | null;
    result: string;
    outcome: string;
    blockReason: string | null;
  }>;
}

/** One row of `GET /orders/:id/document-emails` (#3550) - the fields G06 reads. */
export interface DocumentEmailDeliveryView {
  id: string;
  documentKind: string;
  documentId: string;
  sentVia: 'provider' | 'openlinker' | null;
  outcome: 'sent' | 'failed';
  failureReason: string | null;
  createdAt: string;
}

/** One work object on `GET /fulfillment/works` (#2406) - the fields the specs read. */
export interface FulfillmentWorkView {
  id: string;
  orderId: string;
  orderReference: string | null;
  status: string;
  requestStatus: string;
  assignedToUserId: string | null;
  lines: Array<{ productVariantId: string | null; totalQuantity: number }>;
}

/** `GET /fulfillment/works` (#2406). */
export interface FulfillmentWorkPage {
  works: FulfillmentWorkView[];
  total: number;
  limit: number;
  offset: number;
}

/** One offer's persisted live status and the channel's refusals (#2231). */
export interface ProductOfferStatus {
  externalOfferId: string;
  internalVariantId: string;
  publicationStatus: string | null;
  /** Omitted when the channel reported nothing. */
  validationProblems?: Array<{ code: string; summary?: string; message: string }>;
}

/** One mailbox as `GET /mailer/mailboxes` returns it (#4472). */
export interface MailboxView {
  id: string;
  fromAddress: string;
  fromName: string;
  replyTo: string | null;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  passwordConfigured: boolean;
  lastTestAt: string | null;
  lastTestError: string | null;
  usage: {
    account: boolean;
    connections: { id: string; name: string }[];
    rules: { id: string; name: string }[];
  };
}

export interface MailboxListView {
  accountMailboxId: string | null;
  mailboxes: MailboxView[];
}

export interface MailboxWriteInput {
  fromAddress: string;
  fromName: string;
  replyTo?: string | null;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  password: string;
}
