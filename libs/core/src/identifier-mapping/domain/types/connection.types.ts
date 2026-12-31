/**
 * Connection Types
 *
 * Type definitions for Connection entity. Defines platform types, connection
 * status values, connection configuration structure, and CRUD operation types.
 * Used across the identifier mapping domain to represent integration instances.
 *
 * @module libs/core/src/identifier-mapping/domain/types
 */
import type { PricingRule } from './pricing-rule.types';
import type { PriceSyncModeConfig } from './price-sync-mode.types';

/**
 * Platform type identifier (e.g., 'prestashop', 'allegro', 'shopify')
 */
export type PlatformType = string;

/**
 * Connection status values
 *
 * Runtime array of all valid connection status values. Used for validation,
 * Swagger documentation, and UI dropdowns. Follows OpenLinker engineering
 * standards: `as const` + derived union type pattern.
 *
 * `needs_reauth` is set automatically when a job dies from a terminal
 * credential rejection (e.g. Allegro `invalid_grant` on token refresh, #819).
 * It is distinct from `error` (which covers other failure modes) so the UI can
 * surface a precise "re-authentication required" affordance, and — like every
 * non-`active` status — the scheduler's `status: 'active'` filter stops
 * enqueuing jobs against it. A successful re-auth flips it back to `active`.
 *
 * `archived` is the soft delete (#3657): reachable only from `disabled`, and
 * only through `ConnectionService.archive`, which also removes the stored
 * credential. The row stays so identifier mappings, category mappings and
 * history keep their `connectionId` namespace and name. An archived connection
 * is excluded from `ConnectionPort.list()` unless a caller asks for
 * `status: 'archived'` explicitly, and it can be restored to `disabled`.
 */
export const ConnectionStatusValues = [
  'active',
  'disabled',
  'error',
  'needs_reauth',
  'archived',
] as const;

/**
 * Connection status type
 *
 * Derived union type from ConnectionStatusValues. Provides type safety
 * without runtime overhead.
 */
export type ConnectionStatus = (typeof ConnectionStatusValues)[number];

/**
 * Connection configuration
 *
 * Platform-specific configuration stored as JSONB. Contains platform-specific
 * settings such as baseUrl, shopId, accountId, etc. Secrets should not be
 * stored here; use credentialsRef instead.
 */
export interface ConnectionConfig {
  /**
   * Invoicing trigger configuration (OL #1120). Non-breaking documentation
   * shape over the open index signature — the value is round-tripped verbatim
   * by `ConnectionRepository`. `triggerModel` is the LEGACY, kind-agnostic
   * trigger model (#3582): `AutoIssueTriggerService` reads it only for a
   * document kind with no recognised `salesDocument.triggerModels[kind]` entry,
   * via `resolveTriggerModelForKind` (a missing or unrecognized value ends at
   * `manual`). Still honoured, so an install that never set a kind-scoped value
   * behaves exactly as before. Typed as `string` here to keep the
   * identifier-mapping context decoupled from the invoicing enum.
   *
   * `shippingLineName` (#1562) is the optional, operator-supplied label the
   * issuance path threads into the neutral order→command mapper's shipping line
   * (`toIssueInvoiceCommand`). Country-agnostic by construction (ADR-026): core
   * stores an opaque string, so an operator localizes the buyer-visible label
   * (e.g. "Koszt wysyłki") without core hardcoding a language or switching on
   * `platformType`. A missing/blank value falls back to the mapper's neutral
   * `SHIPPING_LINE_NAME` default.
   */
  invoicing?: {
    triggerModel?: string;
    shippingLineName?: string;
    /**
     * Marks THIS connection as the one that auto-issues an order's invoice
     * (#2047). One sale is one invoice, so when several connections have
     * `Invoicing` enabled the auto-issue trigger honours exactly the primary and
     * issues NOTHING when the primary is ambiguous (unset, or set on more than
     * one). Read via `readSalesDocumentRouting`; a missing value is `false`, which
     * keeps a single-connection install behaving exactly as before.
     */
    isPrimary?: boolean;
  };
  /**
   * Per-connection stock safety buffer (#1844). Units of master stock held back
   * as a reserve when publishing an offer / shop product or writing stock back to
   * this destination: the published quantity is `max(0, masterStock - reserve)`.
   * A missing/zero value preserves the pre-#1844 pass-through behaviour. Read via
   * `readStockSafetyBuffer` and applied via `applyStockSafetyBuffer`
   * (`stock-safety-buffer.types.ts`).
   */
  stockSafetyBuffer?: number;
  /**
   * Whether this ORDER SOURCE expects its order lines to resolve to catalogue
   * products (#4280). `'linked'` (the default; a missing or `null` value reads as
   * this) parks an unmapped line in `awaiting_mapping`. `'none'` accepts it as an
   * unmatched line so a marketplace-only install can reach `ready` without any
   * ProductMaster. Read via `readCatalogueMode` (`catalogue-mode.types.ts`);
   * typed `string | null` here so the stored JSONB value can be an explicit `null`
   * (the form clears a knob by writing `null`, never by deleting the key, #2016).
   */
  catalogueMode?: string | null;
  /**
   * Whether a SHOP this connection publishes to receives a source attribute that no
   * mapping and no rule uses, under its own name (#4711). Off unless it is `true`.
   * Read via `readSendUnmappedAttributes` (`unmapped-attributes.types.ts`).
   */
  sendUnmappedAttributes?: boolean | null;
  /**
   * Whether products of the master catalogue reach a SHOP without an operator's click,
   * and the state a new one gets (#4710). Off unless `enabled` is `true`. Read via
   * `readCatalogueStream` (`catalogue-stream.types.ts`).
   */
  catalogueStream?: { enabled?: boolean | null; status?: 'draft' | 'published' | null } | null;
  /**
   * Operator-defined payment-method map for an ORDER SOURCE connection (#3774):
   * `{ <the source's own payment identifier>: <neutral PaymentMethod> }`. It only
   * fills a method the platform itself reported as `unknown`, never overrides a
   * platform-defined one. Keys are matched trimmed and case-insensitively. Read
   * via `readPaymentMethodMap` (`@openlinker/core/orders`,
   * `payment-method-map.types.ts`); typed loosely here so this context stays
   * decoupled from the orders vocabulary.
   */
  paymentMethodMap?: Record<string, string>;
  /**
   * Per-connection pricing-resolution rule (#1843). Markup/margin formula +
   * rounding applied when a destination's price is derived from the master
   * catalog price (no explicit per-item price override). A missing value
   * preserves the pre-#1843 raw passthrough. Read via `readPricingRule` and
   * applied via `applyPricingRule` (`pricing-rule.types.ts`).
   *
   * Since #3142 (ADR-072 decision 2), the value may ALSO be the
   * default + per-source-override shape (`{ default, sourceOverrides }`),
   * for recurring price propagation's per-(destination, source) rules. Both
   * shapes are read through `readPricingRuleConfig` /
   * `readPricingRuleForSource`, which coerce a legacy flat `PricingRule` into
   * `{ default: <that rule>, sourceOverrides: {} }` at read time — no
   * backfill migration. `default` is BOTH optional AND nullable in the
   * nested shape: optional so a HEADLESS `{ sourceOverrides }` container —
   * one carrying per-source overrides but no destination-level default —
   * round-trips (`readPricingRuleConfig` recognises the shape by `'default'
   * in candidate || 'sourceOverrides' in candidate`, so this type must admit
   * the same set the reader — and its validator counterpart in
   * `ConnectionService` — actually accept, or a legitimate config value
   * fails to type-check; PR #3158 review, BLOCKING fix), and nullable
   * because a stored `null` means "no rule configured", the honest
   * storage-side reflection of `PricingRuleConfig`'s own type
   * (`pricing-rule.types.ts`) — writing a synthesized `{type: 'passthrough'}`
   * in place of `null` would be a real behaviour change (`applyPricingRule`
   * applies rounding for a configured `passthrough` rule but not for
   * `null`), so this type must accept `null` or a caller cannot honestly
   * persist "unconfigured" (#3163 review, finding 3).
   */
  pricingRule?:
    | PricingRule
    | { default?: PricingRule | null; sourceOverrides?: Record<string, PricingRule> };
  /**
   * Per-(destination connection, feeding source connection) price-sync mode
   * (#3142, ADR-072 decision 3) — whether a detected price change waits for
   * operator review (`manual`, the default) or publishes immediately
   * (`automatic`). Read via `readPriceSyncModeForSource`
   * (`price-sync-mode.types.ts`).
   */
  priceSyncMode?: PriceSyncModeConfig;
  /**
   * Per-connection outbound rate limit (#1810). Applied via
   * `HostServices.http` (`HttpTransportFactoryPort.forConnection(connection)`) —
   * every plugin HTTP client's outbound calls are paced/capped through it
   * automatically, never read directly by plugin code. A missing value
   * means unlimited, byte-identical to pre-#1810 behaviour.
   * `requestsPerMinute` is minimum-interval spacing (capacity ~1, not a
   * bursty bucket); `maxConcurrent` is a concurrency semaphore. Both
   * knobs are optional and independent. Validated once, core-owned, in
   * `ConnectionService.create`/`.update` — never defaulted into stored
   * config (an adapter's `AdapterMetadata.defaultRateLimit` supplies the
   * resolution-time fallback for a connection with no explicit value — see
   * that field's own doc comment in `adapter.types.ts` for the call-site
   * wiring).
   *
   * **Scope: one bucket per connection, never per host** — the value means
   * "this connection's total outbound rate" no matter how many physical hosts
   * or processes (`apps/api`, `apps/worker`, any replica of either) act on
   * its behalf — the registry is Redis-backed and shared across all of them
   * (#2015), so the configured number is already the true aggregate; nothing
   * divides it further. See ADR-038 § "The cap is per connection" for why
   * hostname is not a quota axis.
   */
  rateLimit?: ConnectionRateLimit;
  /**
   * Sales-document routing configuration (#2155, ADR-041 decision 4). Which
   * originating fiscal document kind THIS connection issues — e.g.
   * `'invoice'` or `'fiscal-receipt'` (open-world, see
   * `@openlinker/core/sales-documents`' `SalesDocumentKind`). A missing value
   * means this connection is not a sales-document routing candidate at all.
   * Read via `readSalesDocumentRouting`, which also reads the SAME
   * `invoicing.isPrimary` flag above — decision 4 fixes that shape rather
   * than introducing a second `isPrimary` key here.
   *
   * `triggerModels` (#3582) carries the auto-issue trigger model PER document
   * kind, keyed by the kind string (`invoice`, `fiscal-receipt`, or an
   * open-world kind), so one connection can batch invoices while issuing
   * receipts at once. A kind with no recognised entry falls back to the legacy
   * `invoicing.triggerModel`, then to `manual`; the rule lives in one place,
   * `resolveTriggerModelForKind` (`@openlinker/core/invoicing`). Values are
   * typed `string` for the same decoupling reason as the legacy key.
   *
   * `batchSchedules` (#3583) carries, per kind, WHEN a batched kind's queue is
   * run (daily / every N hours / month end, with its time zone). Read by
   * `readBatchSchedule` and validated on write by `describeInvalidBatchSchedules`
   * (`@openlinker/core/sales-documents`); typed loosely here for the same
   * decoupling reason.
   */
  salesDocument?: {
    documentKind?: string;
    triggerModels?: Record<string, string>;
    batchSchedules?: Record<string, unknown>;
  };
  /**
   * Operator-declared location for this connection's currently-unlocated
   * stock (#3206). Neither shipped `InventoryMasterPort` adapter reports a
   * `locationId` (PrestaShop only via the rarely-enabled Advanced Stock
   * Management module; WooCommerce has no native multi-location at all), so
   * ADR-058 decision (2) means every position from such a master is
   * permanently pooled (`locationId IS NULL`) — which makes the OMS
   * fulfilment router structurally sterile even once locations exist,
   * because it skips every pooled row.
   *
   * This is NOT the sync inventing a location the master declined to give —
   * that remains forbidden. It is the OPERATOR supplying, once and
   * explicitly, the fact the master will never supply: "all of this
   * connection's currently-unlocated stock physically lives here." A real
   * adapter-reported location always wins over this value; see
   * `readStockLocationOverride` (`@openlinker/core/inventory`'s
   * `stock-location-override.types.ts`) for where it is consumed and why
   * that ordering is enforced in exactly one place.
   *
   * An operator with genuinely multiple physical warehouses behind one
   * connection must NOT use this — it asserts a single location for ALL of
   * that connection's stock, which would misattribute the rest.
   */
  stockLocationOverride?: string;
  /**
   * Per-connection opt-in to buy a shipping label automatically the moment a
   * routed `FulfillmentWork` is accepted by this connection (#3340/#2729) —
   * the missing half of the invoicing `triggerModel` precedent above. Off by
   * default: this spends the operator's money per parcel, so an absent or
   * malformed value stays disabled rather than defaulting on. Read via
   * `readAutoDispatchConfig` (`auto-dispatch.types.ts`).
   */
  autoDispatch?: {
    enabled?: boolean;
    /** When the label is bought (#2729, D1): `'on-accept'` (default) or `'on-parcel-closed'`. */
    trigger?: string;
    parcelTemplate?: string;
    defaultWeightGrams?: number;
    /** Default parcel box in mm (#3571); set all three or none. */
    lengthMm?: number;
    widthMm?: number;
    heightMm?: number;
  };
  /**
   * How the delivery line reads on sales documents, per buyer country (#3905,
   * ADR-082). Set on the ORDER-SOURCE connection: it knows the delivery
   * methods and the markets. Shape and rules live in `delivery-line.types.ts`
   * (`@openlinker/core/sales-documents`), read via `readDeliveryOnDocuments`;
   * typed `unknown` here because that leaf is import-free and this one must
   * not depend on it. Without it a connection behaves as before, plus the rate
   * suffix a receipt name always carries.
   */
  deliveryOnDocuments?: unknown;
  [key: string]: unknown;
}

/**
 * Per-connection outbound rate limit (#1810). Mirrored (not imported) by
 * `@openlinker/shared/rate-limit`'s `ConnectionRateLimit` — that package
 * has zero dependency on any CORE domain type, so the two shapes are kept
 * structurally identical rather than unified via an import.
 */
export interface ConnectionRateLimit {
  /** Smooth-paced cap (minimum-interval spacing). Undefined = unlimited. */
  requestsPerMinute?: number;
  /** Max simultaneous in-flight requests. Undefined = unlimited. */
  maxConcurrent?: number;
}

/**
 * Connection creation payload
 *
 * Used when creating a new connection. All fields except adapterKey are required.
 * If adapterKey is not provided, it will be derived from platformType in the
 * IntegrationsService.
 */
export interface ConnectionCreate {
  name: string;
  platformType: PlatformType;
  config: ConnectionConfig;
  credentialsRef: string;
  adapterKey?: string;
  /**
   * Capabilities this connection should fulfil. Subset of the resolved adapter's
   * supportedCapabilities. When omitted at create time, ConnectionService defaults
   * this to the adapter's full supported set (behavior-preserving).
   */
  enabledCapabilities?: string[];
  /** Owning sales space (ADR-093). Resolved by `ConnectionService` when the caller names none. */
  salesSpaceId?: string | null;
}

/**
 * Connection update payload
 *
 * Partial update payload for modifying an existing connection. Only provided
 * fields will be updated.
 */
export interface ConnectionUpdate {
  name?: string;
  status?: ConnectionStatus;
  config?: ConnectionConfig;
  /**
   * Top-level keys merged into the stored config under a row lock, leaving
   * every other key as it is now (#4387). Two screens that each own one key
   * (`autoDispatch`, `packPolicy`) cannot then revert each other's save, which
   * `config` (a whole replacement built from an earlier read) allows. Shallow:
   * a key's value is replaced whole. Mutually exclusive with `config`.
   */
  configPatch?: ConnectionConfig;
  /**
   * `adapterKey` is immutable post-create. Passing a value different from the
   * persisted one must cause ConnectionService.update to throw. Kept optional
   * here so existing callers that pass the unchanged value still type-check.
   */
  adapterKey?: string;
  enabledCapabilities?: string[];
  /**
   * Written only by `ConnectionService` (archive clears it to `''`, credential
   * re-entry after a restore sets a fresh `db:` ref). Deliberately absent from
   * the HTTP update DTO: the ref points at an encrypted row and must never be
   * chosen by a caller.
   */
  credentialsRef?: string;
  /** Written only by `ISalesSpacesService.assignConnection`, and absent from the HTTP update DTO. */
  salesSpaceId?: string;
}

/**
 * Connection filter criteria
 *
 * Used for filtering connections when listing. All fields are optional.
 */
export interface ConnectionFilters {
  platformType?: PlatformType;
  /**
   * Exact match. When absent, archived connections are EXCLUDED (#3657) - every
   * other status is returned. `status: 'archived'` is the only way to list them.
   */
  status?: ConnectionStatus;
  /** Connections owned by this sales space. A contract shared with it is not included. */
  salesSpaceId?: string;
}

/**
 * Why a connection cannot be archived while something still points at it
 * (#3657 review). One value today; the union leaves room for the next
 * referrer that gains a refusal without changing the 409 body's shape.
 *
 * - `master-catalog-referenced` — another non-archived connection names it as
 *   `config.masterCatalogConnectionId`.
 */
export const ConnectionInUseReasonValues = ['master-catalog-referenced'] as const;
export type ConnectionInUseReason = (typeof ConnectionInUseReasonValues)[number];

/** A connection that still references the one being archived. */
export interface ConnectionReferrer {
  id: string;
  name: string;
}
