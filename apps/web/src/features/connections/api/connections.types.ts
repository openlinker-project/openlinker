import type { PaymentMethod } from '../../../shared/types/payment-method.types';
/**
 * Well-known platform types shipped in-tree. Mirrors `CORE_CAPABILITY_VALUES`
 * below — open at the boundary: plugin authors can register additional
 * platform types without modifying core (#578). Use `string` where the FE
 * consumes adapter-supplied values; use this constant only when an
 * exhaustive in-tree list is genuinely needed (e.g. fixture defaults).
 */
export const CORE_PLATFORM_TYPES = ['prestashop', 'allegro', 'woocommerce'] as const;

/**
 * Connection platform type — an opaque string. Plugins are resolved by
 * platform key via the FE plugin registry (`apps/web/src/plugins/`).
 * Do not literal-equality-dispatch on this value — use `usePlatform()` or
 * `supportedCapabilities` checks instead (enforced by ESLint).
 */
export type PlatformType = string;

/**
 * The all-zero placeholder `connectionId` backend services stamp on a sync
 * job that has no real connection to attribute (e.g. a deletion-triggered
 * offer pause, a currency reporting sweep) - mirrors the backend
 * `SYSTEM_CONNECTION_ID` constant (`libs/core/src/inventory/application/
 * services/inventory.service.ts`, `apps/worker/src/events/
 * master-deletion-to-job.handler.ts`). It is not a real connection, so
 * resolving it against `GET /connections/:id` always 404s - callers that
 * render a connection column should special-case it rather than fetch it.
 */
export const SYSTEM_CONNECTION_ID = '00000000-0000-0000-0000-000000000000';

/**
 * `archived` is the soft delete (#3657): a connection that was disabled and
 * then removed from view. The API leaves it out of `GET /connections` unless
 * `?status=archived` is asked for, and its stored credential is gone.
 */
export type ConnectionStatus = 'active' | 'disabled' | 'error' | 'needs_reauth' | 'archived';

/**
 * Well-known core capabilities — mirrors `CoreCapabilityValues` on the backend.
 * Plugin adapters can register additional capability names; FE accepts those
 * as plain strings without runtime narrowing failures (#576).
 *
 * `'FulfillmentRouter'` (ADR-052 A2) is deliberately absent on both sides: A2 is
 * `config-only`, so nothing resolves it by connection id. The backend
 * declaration carries the full reasoning — do not add it here first, or
 * `check-core-capability-mirror.mjs` fails with this file named as the drift.
 */
export const CORE_CAPABILITY_VALUES = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
  'OrderSource',
  'OfferManager',
  // Shop-listing (ADR-024): 'ProductPublisher' resolves a ShopProductManagerPort,
  // 'CategoryProvisioner' is its provision sub-capability.
  'ProductPublisher',
  'CategoryProvisioner',
  // Invoicing (ADR-026).
  'Invoicing',
  // Fiscalization (ADR-042) - registering a completed sale with a provider that
  // performs or brokers its fiscal registration. Distinct from 'Invoicing'.
  'Fiscalization',
  // Returns disposition authority (ADR-052) - who decides what happens to goods
  // a customer sends back. Operator-enabled, so it must be writable here.
  'ReturnsAuthority',
  // Availability read authority (ADR-052 A1) - who answers "how many can I sell?".
  'AvailabilityAuthority',
  // Fulfilment execution authority (ADR-052 A3) - who holds a work object and may act on it.
  'FulfillmentExecutor',
] as const;

/**
 * Closed type for the well-known core capabilities. Use where exhaustiveness
 * matters (UI dropdowns, dispatch dialog gating). Use `string`
 * where the FE consumes adapter-supplied capability names.
 */
export type CoreCapability = (typeof CORE_CAPABILITY_VALUES)[number];

/**
 * How a destination groups sibling variants into one listing, and therefore
 * whether - and how consequentially - a single variant may carry its own
 * category. Mirrors `VariantGroupingModelValues` on the backend (#1924).
 */
export const VARIANT_GROUPING_MODEL_VALUES = [
  'catalog-implicit',
  'explicit-group',
  'parent-child',
] as const;

export type VariantGroupingModel = (typeof VARIANT_GROUPING_MODEL_VALUES)[number];

/**
 * Resolve the effective variant-grouping model for a connection, defaulting
 * to the most restrictive shape (`'parent-child'`) when absent — mirrors the
 * backend's `resolveVariantGroupingModel` (#1924). The API always sends a
 * resolved value; this keeps older/hand-rolled test fixtures that omit the
 * field working without a mass edit.
 */
export function resolveVariantGroupingModel(
  connection: Pick<Connection, 'variantGrouping'> | undefined | null
): VariantGroupingModel {
  return connection?.variantGrouping ?? 'parent-child';
}

/** Mirrors the backend's `ConnectionRateLimit` (`@openlinker/core/identifier-mapping`). */
export interface ConnectionRateLimit {
  requestsPerMinute?: number;
  maxConcurrent?: number;
}

export interface Connection {
  /** The sales space it belongs to; `null` for a contract shared by sales spaces and for the OMS. */
  salesSpaceId?: string | null;
  id: string;
  /**
   * Update responses only (#4460): queued scheduled jobs discarded because the
   * update switched their role off. `null` when the save succeeded but the
   * discard failed; absent on every other read.
   */
  removedQueuedJobs?: number | null;
  name: string;
  platformType: PlatformType;
  status: ConnectionStatus;
  config: Record<string, unknown>;
  /** True when credentials can be written via PUT /credentials (a stored database credential, or an empty slot on an adapter that needs one). */
  credentialsBacked: boolean;
  /**
   * True when a credential row is actually stored (#3657). `false` together
   * with `credentialsBacked: true` is a restored archived connection whose
   * credentials must be re-entered. Optional only so older hand-rolled test
   * fixtures keep type-checking; read it through `hasMissingCredentials`.
   */
  credentialsStored?: boolean;
  /**
   * `false` for an adapter that may only be disabled, never archived - the
   * OpenLinker OMS (#3657). Absent means an older API, which archived nothing,
   * so read it through `canArchive`.
   */
  archivable?: boolean;
  adapterKey?: string;
  enabledCapabilities: string[];
  supportedCapabilities: string[];
  /** Derived from the resolved adapter's manifest (#1924). Read via `resolveVariantGroupingModel`, not directly, so an absent value still resolves to the locked default. */
  variantGrouping?: VariantGroupingModel;
  /**
   * The resolved adapter's fallback outbound rate limit (#1810), rendered by
   * `RateLimitSection` to describe what applies while `config.rateLimit` is
   * empty — derived from the adapter manifest, never persisted. Absent/`null`
   * means the adapter declares none, so an empty `config.rateLimit` is truly
   * unlimited. The API always sends a resolved value (`null` when none);
   * optional here only to keep older/hand-rolled test fixtures that omit the
   * field working without a mass edit.
   */
  defaultRateLimit?: ConnectionRateLimit | null;
  /**
   * Config values the adapter declared safe for every role (DEF-02), e.g. the
   * KSeF environment, readable where `config` is hidden from non-admins.
   */
  publicConfig?: Record<string, string | number | boolean | string[]>;
  /**
   * Advisory notices on a create/update response (#1594, DEF-21), e.g. a
   * second connection on the same seller tax number sharing a rate limit.
   */
  warnings?: string[];
  /** When the status last changed; `null` when that was never recorded. */
  statusChangedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionFilters {
  platformType?: PlatformType;
  status?: ConnectionStatus;
}

export const ORDER_SYNC_START_MODE_VALUES = ['now', 'from', 'all'] as const;
export type OrderSyncStartMode = (typeof ORDER_SYNC_START_MODE_VALUES)[number];

/** Mirrors the backend create-request contract (#4228). `from` is a `YYYY-MM-DD` date. */
export const ORDER_IMPORT_ORDER_VALUES = ['oldest-first', 'newest-first'] as const;
export type OrderImportOrder = (typeof ORDER_IMPORT_ORDER_VALUES)[number];

export type OrderSyncStart =
  | { mode: 'now' }
  | { mode: 'from'; from: string; order?: OrderImportOrder }
  | { mode: 'all'; order?: OrderImportOrder };

export interface CreateConnectionInput {
  name: string;
  platformType: PlatformType;
  config: Record<string, unknown>;
  /** Platform-specific credential payload (e.g. `{ webserviceApiKey }` for PrestaShop). */
  credentials?: Record<string, unknown>;
  /** Existing db-backed reference (must start with `db:`). Used by OAuth flows. */
  credentialsRef?: string;
  adapterKey?: string;
  /**
   * Capabilities to enable on this connection. Strict on the well-known core
   * set today — mirrors the BE request DTO contract. Plugin-registered
   * capabilities are out of scope for the create/update path until the
   * runtime-aware DTO validator follow-up lands (#576).
   */
  enabledCapabilities?: CoreCapability[];
  /**
   * Where order sync starts (#4228). Absent means "only new orders", which is
   * what the backend does with no value.
   */
  orderSyncStart?: OrderSyncStart;
  /** The sales space it belongs to. Absent: the only sales space there is. */
  salesSpaceId?: string;
  /** Item of that sales space's setup plan that this connection completes. */
  setupItemId?: string;
}

export interface UpdateConnectionInput {
  name?: string;
  status?: ConnectionStatus;
  config?: Record<string, unknown>;
  /**
   * Top-level config keys the server merges into the stored config, keeping
   * every other key (#4387). Use it to save one key without reverting a
   * concurrent save of another. Never sent together with `config`.
   */
  configPatch?: Record<string, unknown>;
  adapterKey?: string;
  enabledCapabilities?: CoreCapability[];
  /** Stored when order reading is being switched on for the connection (#4228). */
  orderSyncStart?: OrderSyncStart;
}

/** Answer of the start restart (#4228): `applied: false` means the feed already had a position. */
export interface RestartOrderSyncResult {
  applied: boolean;
  reason?: 'already-following-feed';
}

/** A period import of past orders (#4228). Days are `YYYY-MM-DD`. */
export interface OrderImportRequest {
  from?: string;
  to?: string;
  direction: OrderImportOrder;
}

export interface OrderImportStarted {
  runId: string;
}

export interface RecentJobSummary {
  id: string;
  jobType: string;
  status: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
  /**
   * When a newer run of the same job type succeeded, making this job's failure
   * no longer current (#4530); null when it did not fail or nothing succeeded
   * after it. Optional: an API predating #4530 omits it, read as "still open".
   */
  supersededAt?: string | null;
}

/** Which jobs the Health tab's history shows (#4530). */
export type ConnectionJobHistoryResult = 'all' | 'clean' | 'error';

export interface ConnectionJobHistoryParams {
  result: ConnectionJobHistoryResult;
  jobType?: string;
  limit: number;
  offset: number;
}

/**
 * One page of a connection's last-7-days job history (#4530). The counts and
 * the type list are read once, for the first page; later pages carry null, so
 * read them from `pages[0]`.
 */
export interface ConnectionJobHistory {
  items: RecentJobSummary[];
  /** Jobs matching the filter. */
  total: number | null;
  /** Every job in the window, whatever the filters. */
  windowTotal: number | null;
  /** Jobs in the window that recorded an error, whatever the filters. */
  errorTotal: number | null;
  /** Every job type the connection ran in the window. */
  jobTypes: string[] | null;
  since: string;
}

/**
 * Mirror of core's `ConnectionTestOutcomeValues` (#3866; apps/web cannot import
 * core, #591), held identical by `scripts/check-stored-reason-code-mirror.mjs`.
 */
export const ConnectionTestOutcomeValues = [
  'ok',
  'unauthorized',
  'account-blocked',
  'unreachable',
  'timeout',
  'not-found',
  'misconfigured',
  'missing-permissions',
  'unexpected-status',
  'module-unreachable',
  'unsupported',
  'failed',
] as const;

export type ConnectionTestOutcome = (typeof ConnectionTestOutcomeValues)[number];

export interface ConnectionTestResult {
  success: boolean;
  status?: number;
  /** The tester's own English detail; shown only under the not-translated label. */
  message: string;
  latencyMs: number;
  /** What the test found (#3866). Optional for an API that predates it. */
  outcome?: ConnectionTestOutcome;
  /** What the platform granted (#4459). Absent when the tester does not check permissions. */
  permissions?: ConnectionPermissionReport;
}

/** Mirror of core's `PermissionAccessValues` (#4459), held identical by `scripts/check-stored-reason-code-mirror.mjs`. */
export const PermissionAccessValues = ['read', 'write'] as const;
export type PermissionAccess = (typeof PermissionAccessValues)[number];

/** Mirror of core's `UncheckedPermissionKindValues` (#4459), held identical by `scripts/check-stored-reason-code-mirror.mjs`. */
export const UncheckedPermissionKindValues = [
  'write-access',
  'account-balance',
  'contract-services',
  'operator-rights',
  'payer-id',
  'terms-acceptance',
  'document-lane',
  'module-secret',
  'buyer-data-role',
  'key-permissions',
] as const;
export type UncheckedPermissionKind = (typeof UncheckedPermissionKindValues)[number];

export interface PermissionFinding {
  /** The platform's identifier for the permission. */
  code: string;
  /** The platform's own name for it, as its panel shows it. */
  label: string;
  access: PermissionAccess;
  /** The OpenLinker capability that needs it. */
  capability?: string;
}

export interface UncheckedPermission {
  kind: UncheckedPermissionKind;
  label?: string;
}

export interface ConnectionPermissionReport {
  missing: PermissionFinding[];
  optional: PermissionFinding[];
  unchecked: UncheckedPermission[];
}

/**
 * Entry from `GET /connections/:id/bank-accounts` (#1303 follow-up). Only
 * meaningful for connections whose Invoicing adapter implements
 * BankAccountsReader (today: Infakt).
 */
export interface BankAccount {
  id: string;
  accountNumber: string;
  bankName: string;
  isDefault: boolean;
}

/**
 * Owner-aware bank account from the Subiekt-specific route
 * `GET /integrations/subiekt/connections/:id/bank-accounts` (#1324). Distinct
 * from the neutral {@link BankAccount} served by the capability-generic
 * InvoicingController: it carries `ownerPodmiotId`/`ownerName` so the Subiekt
 * FE can group accounts by payer and show the payer-routing warning only when
 * more than one seller Podmiot is present. Kept Subiekt-local (no core
 * capability) because no other provider has a multi-payer concept.
 */
export interface SubiektBankAccount {
  id: string;
  accountNumber: string;
  bankName: string;
  isDefault: boolean;
  ownerPodmiotId: number;
  ownerName: string | null;
}

/**
 * Cash register (Stanowisko Kasowe) from
 * `GET /integrations/subiekt/connections/:id/cash-registers` (#1324). A real,
 * working per-document selector. `oddzialId` is an informational branch tag
 * only — the Oddział axis itself is NOT selectable (it is bound read-only to
 * the bridge's logged-in Sfera session; see issue #1324 Part B / decision 8b).
 */
export interface SubiektCashRegister {
  id: number;
  name: string | null;
  symbol: string | null;
  oddzialId: number | null;
}

/**
 * Response from `POST /connections/:id/webhooks/install` (#168). Reports whether
 * the WS push and the synchronous test ping both completed.
 */
export interface InstallWebhooksResult {
  webhooksConfigured: boolean;
  testPingTriggered: boolean;
  /** Operator-actionable warning attached to partial-success states. */
  warning?: string;
}

/**
 * Response from `POST /connections/:id/webhooks/secret/rotate`. The plaintext
 * secret is revealed exactly once here and is never retrievable again — callers
 * must surface it immediately for the operator to store.
 */
export interface RotateWebhookSecretResult {
  secret: string;
  revealedOnce: boolean;
  warning: string;
}

/**
 * Operator-facing webhook state for a connection (`GET
 * /connections/:id/webhooks/status`, #1770). `activation` is inferred from
 * delivery + rejection history (`auth-failing` = deliveries arriving but every
 * one rejected at signature check, #1814); `signature` reflects whether HMAC
 * verification is configured (optional). Backs the inFakt webhook-config modal.
 */
export type WebhookActivation = 'not-registered' | 'verified' | 'auth-failing';
export type WebhookSignatureState = 'off' | 'configured';

export interface WebhookStatus {
  activation: WebhookActivation;
  signature: WebhookSignatureState;
  lastDeliveryAt: string | null;
  lastDeliveryEvent: string | null;
  lastDeliveryResult: string | null;
}

/**
 * Where a resolve ceiling came from (#2229). Mirrors
 * `ResolveConcurrencySourceValues` in `@openlinker/core/listings`.
 */
export type ResolveConcurrencySource = 'connection-config' | 'adapter-default';

/**
 * In-flight ceiling the connection's category-resolve path enforces (#2229),
 * declared by its own adapter. `adapterDefault` is what would apply with no
 * operator cap, so a clamped `maxInFlight` can name what clamped it.
 */
export interface ResolveConcurrencyCeiling {
  maxInFlight: number;
  source: ResolveConcurrencySource;
  adapterDefault: number;
}

/**
 * Live, in-memory outbound rate-limit status for ANY connection
 * (`GET /connections/:id/rate-limit-status`, #1810).
 *
 * `enabled` describes the SHARED OUTBOUND LIMITER only — `false` means neither
 * an explicit `config.rateLimit` nor the destination adapter's manifest
 * default applies, and the counters below are absent. It does NOT mean
 * nothing paces this connection: `resolveConcurrency` (#2229) reports a
 * ceiling applied below the limiter, inside the adapter's own resolver, and is
 * independent of `enabled`. Rendering `enabled: false` as "not rate-limited"
 * is the false claim #2229 exists to remove — say which mechanism is off.
 *
 * Resets on API/worker restart; not a persisted audit trail.
 */
export interface RateLimitStatus {
  enabled: boolean;
  requestsPerMinute?: number;
  maxConcurrent?: number;
  inFlight?: number;
  queued?: number;
  lastAcquiredAt?: string | null;
  /** Absent when no adapter reported one — never render a fabricated value. */
  resolveConcurrency?: ResolveConcurrencyCeiling;
  /**
   * The server's answer to "is this limit shared with other connections to
   * the same remote?" (ADR-038 § Amendment). Read, never inferred from
   * `platformType`; absent reads as not shared.
   */
  sharedBucket?: boolean;
}

/**
 * Catalog trust (#2258) — the declared master capability rung + deletion-
 * reconcile recency for a ProductMaster connection. Mirrors the backend
 * `MasterCatalogRungValues` union (`@openlinker/core/catalog-trust`).
 */
export type MasterCatalogRung = 'modified-since' | 'full-enumeration' | 'unknown';

export interface CatalogTrust {
  connectionId: string;
  rung: MasterCatalogRung;
  /** Deployment-wide delta scheduler-task enablement — a declared rung can be dormant. */
  deltaPassEnabled: boolean;
  /** ISO timestamp of the last COMPLETED reconcile cycle; null = never. */
  lastReconcileCompletedAt: string | null;
  /** A cycle started and has not completed — not "actively running". */
  reconcileCycleOpen: boolean;
}

/** Automatic publishing of one shop (`GET /catalogue-stream/connections/:id`, #4710). */
export interface CatalogueStreamOverview {
  enabled: boolean;
  /** The state a new product gets in the shop. */
  status: 'draft' | 'published';
  /** Why it cannot run on this connection. `null` when it can. */
  blocker: 'shop-not-supported' | 'no-master-catalogue' | null;
  /** Variants of the main catalogue: `total = sent + waiting + refused`. */
  counts: { total: number; sent: number; waiting: number; refused: number };
  /** Newest first, at most 50. */
  refusals: CatalogueStreamRefusal[];
}

export interface CatalogueStreamRefusal {
  productId: string;
  variantId: string;
  productName: string;
  sku: string | null;
  errors: { field: string | null; code: string; message: string }[];
  refusedAt: string;
}

export type ShopProductLinkStatus = 'suggested' | 'unclear' | 'unmatched' | 'linked';

/** Products a shop already has (`GET /shop-product-links/connections/:id`, #4729). */
export interface ShopProductLinkOverview {
  /** Why products of this shop cannot be linked. `null` when they can. */
  blocker: 'shop-not-supported' | 'no-master-catalogue' | null;
  /** The last check. `null` until the shop was checked for the first time. */
  check: {
    checkId: string;
    phase: 'reading' | 'comparing' | 'linking' | 'ready';
    readCount: number;
    startedAt: string;
    finishedAt: string | null;
    /** The last job failed. OpenLinker tries again by itself. */
    failedAt: string | null;
  } | null;
  counts: Record<ShopProductLinkStatus, number>;
}

export interface ShopProductLinkVariant {
  variantId: string;
  productId: string;
  productName: string;
  attributes: Record<string, string> | null;
  sku: string | null;
  barcode: string | null;
}

/** One product of the shop beside the catalogue variants it matches. */
export interface ShopProductLinkRow {
  id: string;
  status: ShopProductLinkStatus;
  reason:
    | 'several-in-catalogue'
    | 'several-in-shop'
    | 'different-variants'
    | 'linked-elsewhere'
    | null;
  method: 'sku' | 'barcode' | null;
  name: string;
  variantName: string | null;
  sku: string | null;
  barcode: string | null;
  url: string | null;
  /** Linked here by an operator, so it can be undone here. */
  removable: boolean;
  variants: ShopProductLinkVariant[];
}

export interface ShopProductLinkPageInput {
  status: ShopProductLinkStatus;
  limit: number;
  offset: number;
}

/** `variantId` picks one of the possible variants of an unclear row. */
export type ShopProductLinkApproval = { linkId: string; variantId?: string };

/** A shop whose last check found pairs that wait for an approval. */
export interface ShopProductLinkAttention {
  connectionId: string;
  connectionName: string;
  checkId: string;
  suggested: number;
}

/** A shop that refused products sent to it automatically. */
export interface CatalogueStreamAttention {
  connectionId: string;
  connectionName: string;
  refused: number;
  lastRefusedAt: string;
}

/**
 * Observed payment methods (#3775) - the gateway ids a connection's recent
 * orders carried, one block of `GET /payment-methods/observed`.
 *
 * `mapSupport` is three states on purpose: `unsupported` (the integration
 * ignores the map) and `unknown` (the connection could not be asked) call for
 * different UI. The platform / operator / resolved fields are null unless
 * `mapSupport` is `supported`.
 */
export type PaymentMethodMapSupport = 'supported' | 'unsupported' | 'unknown';
export type PaymentMethodResolvedBy = 'platform' | 'operator' | 'none';

export interface ObservedPaymentMethod {
  /** Trimmed, lower-cased native gateway id. */
  sourcePaymentMethod: string;
  orderCount: number;
  lastSeenAt: string;
  /** The source's own name for it (#3775); null when it has none, then the id is the name. */
  label: string | null;
  /** Orders still `unknown` that mapping it would fill now (#3775). */
  waitingCount: number;
  platformMethod: PaymentMethod | null;
  operatorMethod: PaymentMethod | null;
  resolvedMethod: PaymentMethod | null;
  resolvedBy: PaymentMethodResolvedBy | null;
}

export interface ObservedPaymentMethods {
  mapSupport: PaymentMethodMapSupport;
  /** Look-back window in days; present in every state. */
  windowDays: number;
  items: ObservedPaymentMethod[];
}

/** One connection's block of `GET /payment-methods/observed` (#3775). */
export interface ConnectionObservedPaymentMethods extends ObservedPaymentMethods {
  connectionId: string;
  connectionName: string;
  platformType: string;
}

export interface AllObservedPaymentMethods {
  windowDays: number;
  connections: ConnectionObservedPaymentMethods[];
}

/** `PUT /connections/:id/payment-methods/map` (#3775); `method: null` removes the entry. */
export interface SetPaymentMethodMapEntryInput {
  sourcePaymentMethod: string;
  method: Exclude<PaymentMethod, 'unknown'> | null;
}

export interface PaymentMethodMapEntryResult {
  sourcePaymentMethod: string;
  method: Exclude<PaymentMethod, 'unknown'> | null;
  /** Waiting orders the entry filled now. */
  filledOrders: number;
}

/**
 * Sync status (#2615) - the per-connection sync queue view.
 *
 * The status list mirrors the backend `ConnectionBacklogStatusValues`
 * (`@openlinker/core/sync`). `scripts/check-connection-backlog-status-mirror.mjs`
 * fails the build when the two drift, because the browser bundle cannot
 * import `@openlinker/core` (#591) so the copy cannot be avoided.
 */
export const CONNECTION_BACKLOG_STATUS_VALUES = [
  'idle',
  'draining',
  'growing',
  'failing',
  'backlogged',
  'unknown',
] as const;

export type ConnectionBacklogStatus = (typeof CONNECTION_BACKLOG_STATUS_VALUES)[number];

export interface OrderStartStatus {
  mode: 'now' | 'from' | 'all';
  from: string | null;
  order: 'oldest-first' | 'newest-first';
  /** When the choice took effect; null while it waits for the next check. */
  appliedAt: string | null;
  pending: boolean;
}

export interface ActiveOrderImport {
  runId: string;
  direction: 'oldest-first' | 'newest-first';
  from: string | null;
  to: string | null;
  /** Pages read so far; the total is unknown. */
  pagesDone: number;
  startedAt: string;
}

export interface OrderImportFailureReason {
  code: 'missing-mapping' | 'other';
  count: number;
  lastFailedAt: string;
  /** Source id of the most recent order that failed for this reason. */
  sampleOrderId: string | null;
  /** The stored English message of that failure; shown only as the original text. */
  sampleMessage: string;
}

export interface OrderImportStatus {
  importedLast24h: number;
  /** Last successful poll of the shop for orders (last 7 days), or null. */
  lastPolledAt: string | null;
  failedLast7d: number;
  failures: OrderImportFailureReason[];
  waiting: number;
  lastImportedAt: string | null;
  activeImport: ActiveOrderImport | null;
}

export interface ConnectionSyncStatus {
  connectionId: string;
  generatedAt: string;
  status: ConnectionBacklogStatus;
  /** True only for 'backlogged'. The backend owns the rule; never re-derive it here. */
  alerting: boolean;
  /** Queued AND due. A job waiting on retry backoff is in deferredCount instead. */
  queuedCount: number;
  deferredCount: number;
  runningCount: number;
  /** Deaths inside the history window, not all time. */
  deadCount: number;
  deadInWindow: number;
  /** Last successful job, business failures excluded. Null when there is none. */
  lastSucceededAt: string | null;
  arrivalRatePerHour: number;
  drainRatePerHour: number;
  /** Derived from this connection's own drain rate, never a fixed number. */
  alertThresholdJobs: number;
  /** Null when the queue is not converging, so it has no estimated clearance. */
  estimatedClearanceMs: number | null;
  oldestQueuedWaitMs: number | null;
  /** Mean over one attempt, rows with no recorded duration excluded. */
  averageAttemptDurationMs: number | null;
  attemptDurationSampleSize: number;
  /** Null is normal for a webhook-fed connection, which keeps no cursor. */
  lastCursorAdvanceAt: string | null;
  /** When order sync was started from now; null means no start was recorded. */
  orderSyncStartedAt: string | null;
  /** How the order import is doing; null means the figures could not be read. */
  orderImport: OrderImportStatus | null;
  /** The start choice for order import; null when none was recorded. */
  orderStart: OrderStartStatus | null;
  observationWindowMs: number;
  alertHorizonMs: number;
  historyWindowMs: number;
}

/**
 * The three activity sources `GET /connections/:id/diagnostics` folds together
 * (#3179). Mirrors `ConnectionDiagnosticsSourceValues` on the API side; the
 * browser cannot import `@openlinker/core` (#591).
 */
export const ConnectionDiagnosticsSourceValues = [
  'syncJobs',
  'fiscalRegistrations',
  'invoices',
] as const;
export type ConnectionDiagnosticsSource = (typeof ConnectionDiagnosticsSourceValues)[number];

export interface ConnectionDiagnostics {
  connectionId: string;
  connectionName: string;
  connectionStatus: string;
  lastSucceededAt: string | null;
  lastFailedAt: string | null;
  /**
   * Newest failure a later run of the same job type fixed (#4530). Optional:
   * an API predating it omits the field.
   */
  lastSupersededFailureAt?: string | null;
  /** Open failures only, newest-first across all three sources. */
  recentErrors: string[];
  recentJobs: RecentJobSummary[];
  /**
   * Sources that could NOT be read for this response. While it is non-empty a
   * null timestamp is unknown, never a confirmed "Never", and `recentErrors`
   * is only what the readable sources reported.
   *
   * Optional because an API predating #3179 omits it entirely; absent is read
   * as "nothing to report", which is exactly how that API behaved — it had no
   * per-source degradation to report in the first place.
   */
  unreadableSources?: ConnectionDiagnosticsSource[];
}

/**
 * A connection that can hold credentials but currently holds none - what a
 * restored archived connection looks like until they are re-entered (#3657).
 * `credentialsStored` absent means an API that predates the field, which only
 * ever reported stored credentials as editable, so it reads as "not missing".
 */
export function hasMissingCredentials(
  connection: Pick<Connection, 'credentialsBacked' | 'credentialsStored'>
): boolean {
  return connection.credentialsBacked && connection.credentialsStored === false;
}

/** Whether the Archive action applies: a disabled connection on an adapter that allows it (#3657). */
export function canArchive(connection: Pick<Connection, 'status' | 'archivable'>): boolean {
  return connection.status === 'disabled' && connection.archivable !== false;
}
