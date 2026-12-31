/**
 * Adapter Types
 *
 * Type definitions for adapter registry and capability system. Defines the
 * well-known core capability set, adapter-metadata structure, and adapter
 * instance types. Used by the adapter registry and integrations service for
 * runtime adapter resolution.
 *
 * @module libs/core/src/integrations/domain/types
 */
import type { Connection, ConnectionRateLimit } from '@openlinker/core/identifier-mapping';

/**
 * Well-known core capabilities — the documented set OpenLinker ships with.
 *
 * Plugin adapters can register additional capability names beyond this set
 * (#576). The runtime gate at `IntegrationsService.getCapabilityAdapter`
 * validates the requested capability against
 * `AdapterMetadata.supportedCapabilities`, which is the source of truth for
 * "is this capability supported?", regardless of whether the name appears
 * in `CoreCapabilityValues`.
 *
 * A name enters this array iff a call site resolves it BY CONNECTION ID through
 * `getCapabilityAdapter`. That rule is why `'FulfillmentRouter'` (ADR-052 A2,
 * sourcing) is deliberately absent: A2 is declared `capability: 'config-only'`
 * in `fulfillment-authority/domain/types/authority-kind.types.ts`, because
 * ADR-054/ADR-055 ship the router as a connection-backed plugin — candidacy is
 * configuration rather than a narrowed capability, and `resolveAuthorities`
 * skips the `supportedCapabilities` gate entirely for it. Landing the name
 * early would not be merely inert: an advertised name INVITES a later gate, and
 * because `enabledCapabilities` is stamped at connection-create and never
 * retro-filled (#2085), that gate would silently drain nothing for every
 * connection that already exists. This is exactly why #2220 kept
 * `ModifiedProductLister` out of this array and out of every manifest. The name
 * is re-admitted by whichever wave takes A2 off `'config-only'`; #2403 is the
 * record until then.
 */
export const CoreCapabilityValues = [
  'ProductMaster',
  'InventoryMaster',
  'OrderProcessorManager',
  'OrderSource',
  'OfferManager',
  // Shop-listing (cross-platform listing, ADR-024). 'ProductPublisher' resolves
  // a `ShopProductManagerPort` (the base shop-listing port); 'CategoryProvisioner'
  // is its provision sub-capability.
  'ProductPublisher',
  'CategoryProvisioner',
  // Invoicing (ADR-026). Resolves an `InvoicingPort` (issuance mechanism);
  // regulatory transmission/clearance is a deferred ADR-002 sub-capability.
  'Invoicing',
  // Fiscalization (ADR-042). Resolves a `FiscalizationPort` - handing a completed
  // sale to a provider that performs or brokers its fiscal registration.
  // Deliberately NOT a document type on `Invoicing`: different issuer, device
  // dependency, legal basis and retry semantics.
  'Fiscalization',
  // Returns disposition authority (ADR-052 / #2351): who decides what happens
  // to goods a customer sends back. Unlike `ReturnSourceReader` / `ReturnDecliner`
  // — read off an adapter manifest and never written — this name is written by an
  // operator into `enabledCapabilities`, which both connection DTOs `@IsIn`-validate
  // against this array. Keeping it out would make it unwritable — necessary, but on
  // its own NOT sufficient: `ConnectionService` also validates the name against the
  // resolved adapter's `supportedCapabilities`, and no shipped manifest advertises
  // `ReturnsAuthority` yet, so A5 cannot resolve to a non-OpenLinker holder until an
  // adapter declares it.
  'ReturnsAuthority',
  // Availability read authority (ADR-052 A1 / #2403): who answers "how many can
  // I sell?" for a connection. `AUTHORITY_KIND_DESCRIPTORS.availability.capability`
  // names this string as A1's gate, so it is resolved by narrowing a dispatched
  // adapter — a dispatch name, not an advertised-without-dispatch one. No shipped
  // manifest advertises it yet, so it stays unassignable until one does.
  'AvailabilityAuthority',
  // Fulfilment execution authority (ADR-052 A3 / #2403): who holds a work object
  // and is allowed to act on it. `AUTHORITY_KIND_DESCRIPTORS['fulfillment-execution']
  // .capability` names this string as A3's gate. ADVERTISED since #2409 (openlinker.oms.v1).
  'FulfillmentExecutor',
] as const;

/**
 * Closed type for the well-known core capabilities.
 *
 * Use `CoreCapability` where exhaustiveness or strict validation matters
 * (HTTP DTOs, FE dropdowns). At extension boundaries (adapter metadata,
 * integrations service, exception constructors) the parameter / field
 * type is bare `string` with a JSDoc pointer back to {@link CoreCapability}.
 * The documentation lives in JSDoc; the type system reflects what the
 * runtime actually accepts.
 */
export type CoreCapability = (typeof CoreCapabilityValues)[number];

/**
 * Adapter metadata.
 *
 * Describes an adapter's capabilities and metadata. Used by AdapterRegistry
 * to resolve adapters at runtime. An adapter declares the capabilities its
 * factory can construct — never more: `IntegrationsService` trusts the
 * manifest when enumerating adapters, so a declared-but-undeliverable
 * capability would surface as a thrown factory error inside shared loops.
 * An empty array is valid for a registration-only plugin skeleton (the
 * platform is then inert — every gate filters it out before the factory
 * runs; precedent: the Erli skeleton, #980).
 *
 * `supportedCapabilities` is `string[]` so plugin
 * adapters can register capability names beyond the well-known core set
 * (#576). The runtime gate at `IntegrationsService.getCapabilityAdapter`
 * validates the requested capability against this array.
 */
export interface AdapterMetadata {
  /**
   * Versioned adapter key (e.g., 'prestashop.webservice.v1', 'allegro.publicapi.v1')
   */
  adapterKey: string;

  /**
   * Platform type identifier (e.g., 'prestashop', 'allegro')
   */
  platformType: string;

  /**
   * Array of capabilities supported by this adapter. Normally non-empty;
   * empty is permitted for registration-only skeletons (see the interface
   * docblock above). Must never declare a capability the adapter factory
   * cannot construct.
   * Open string set: well-known values come from {@link CoreCapabilityValues}
   * / {@link CoreCapability}; plugin adapters can register additional names
   * (#576). The runtime gate at `IntegrationsService.getCapabilityAdapter`
   * is the source of truth for "is this capability supported".
   */
  supportedCapabilities: string[];

  /**
   * Optional human-readable display name
   */
  displayName?: string;

  /**
   * Optional adapter version
   */
  version?: string;

  /**
   * When true, this adapter is the default for its platformType — i.e.
   * `IntegrationsService` resolves an unspecified `connection.adapterKey`
   * to this adapter's key. At most one default per platformType is
   * permitted; the registry rejects a second default registration with
   * `DuplicatePlatformDefaultException`. (#571)
   */
  isDefault?: boolean;

  /**
   * Declares how this destination groups sibling variants into one
   * buyer-facing listing, and therefore whether — and how consequentially —
   * a single variant may carry its own category (#1924).
   *
   * Advertised-without-dispatch, same as `CategoryBrowser` /
   * `EanCategoryMatcher` on Allegro (#1367) and `ShopCategoryBrowser` on
   * WooCommerce (#1834): read directly off the manifest for host/FE
   * discovery, never resolved through `getCapabilityAdapter` (it is not a
   * capability name).
   *
   * Absent when an adapter declares nothing — use
   * {@link resolveVariantGroupingModel} rather than reading this field
   * directly, so the most-restrictive default is always applied.
   */
  variantGrouping?: VariantGroupingModel;

  /**
   * Conservative resolution-time fallback for a connection with no explicit
   * `config.rateLimit` (#1810). Advertised, optional, no forced-dispatch
   * implication — same posture as `isDefault?` / `variantGrouping?`. Never
   * written into a connection's stored config; the effective policy is
   * `connection.config.rateLimit ?? metadata.defaultRateLimit`.
   *
   * Wired via `HttpTransportFactoryPort.forConnection(connection, defaultRateLimit?)`
   * (#1810 Phase 4) — each plugin's `createCapabilityAdapter` passes its own
   * manifest's `defaultRateLimit` as the second argument at the `host.http.forConnection(...)`
   * call site (see `PrestashopWebserviceClient`'s / PrestaShop's plugin for
   * the reference call site); `HttpTransportFactory` never imports
   * `AdapterMetadata` itself, so the value is threaded in structurally.
   */
  defaultRateLimit?: ConnectionRateLimit;

  /**
   * Names the outbound rate-limit bucket a connection draws from, for a remote
   * whose quota is scoped WIDER than one credential (ADR-038 § Amendment).
   * Absent, or returning `undefined`, means the default: one bucket per
   * connection id. Shoper is the first user - its limit is per shop and shared
   * by every token on it, so two connections to one shop must pace together.
   *
   * A pure function of the connection (no I/O, never throws), and the ONE
   * answer both sides consult: the plugin passes it to
   * `HttpTransportFactoryPort.forConnection(..., { bucketKey })` at every call
   * site, and `RateLimitStatusService` reads the same bucket for the operator's
   * status panel, so what is reported is what is enforced. Under a shared
   * bucket, `defaultRateLimit` is the remote's ceiling and `config.rateLimit`
   * can only tighten it (`tightenRateLimit`). A function on a manifest is
   * dropped by JSON serialisation (`GET /adapters`), which is harmless: the
   * host never needs it on the wire. Read it through
   * {@link readRateLimitBucketKey}.
   */
  resolveRateLimitBucketKey?: (connection: Pick<Connection, 'id' | 'config'>) => string | undefined;

  /**
   * Whether a connection for this adapter must carry credentials (#2405,
   * ADR-055). Absent means `true` — every adapter that crosses a network
   * boundary needs them, so an adapter declaring nothing is unchanged.
   *
   * `false` relaxes `ConnectionService.create`'s credential guard
   * **capability-wise**: the OL-OMS holds no credentials because it crosses no
   * network boundary at all, answering from OpenLinker's own tables. The
   * relaxation deliberately keys on this declared field rather than on a
   * privileged `platformType === 'openlinker'` check, which would make the
   * host privilege one plugin by name and be unavailable to any third-party
   * OMS adapter.
   *
   * It relaxes ONLY the "neither supplied" arm. Supplying *both* credentials
   * and a `credentialsRef` stays a 400 at every setting — it is contradictory
   * input, and letting it through would encrypt and persist a credential row
   * nothing ever reads while silently discarding the caller's own ref.
   *
   * The resulting row carries `credentialsRef: ''` (the shipped Subiekt
   * precedent), which every resolution site already guards with
   * `if (credentialsRef)`. Read it through {@link resolveRequiresCredentials}
   * rather than directly, so the safe default is always applied.
   */
  requiresCredentials?: boolean;

  /**
   * #4624: the platform can put returned goods back on stock by itself when a
   * return or refund is handled in its own admin (Shopify "Restock items",
   * WooCommerce "Restock refunded items", PrestaShop "Re-stock products",
   * Shoper's return module). Live run 2026-12-21: a Shopify return was
   * restocked in Shopify and again through OpenLinker. The returns form warns
   * before an OpenLinker restock of a return from this same connection; core
   * cannot see the checkbox, so it never refuses. Declared statically so the
   * page read constructs no adapter. Absent means `false`.
   */
  restocksOnSourceReturn?: boolean;

  /**
   * Where an operator may start this adapter's ORDER feed when creating a
   * connection (#4228): `now` (only orders from here on), `from` (from a date,
   * needs the adapter's `OrderFeedDateBootstrap`) or `all` (the whole history).
   * Absent means `['now', 'all']`. Declared statically because the wizard and
   * `ConnectionService.create` must decide BEFORE any adapter instance exists
   * (an OAuth connection has no credentials yet); the poll still probes the
   * capability at run time and fails loudly if a declaration lied: a
   * chosen `now`, `from` or newest-first start the adapter cannot apply ends the
   * poll with an error naming the remedy (it never falls back to reading the
   * whole history). Read it
   * through `resolveOrderSyncStartModes` in `@openlinker/core/sync`. The union is
   * spelled inline so this context takes no edge on `sync`.
   */
  orderSyncStartModes?: readonly ('now' | 'from' | 'all')[];

  /**
   * Whether this adapter implements `OrderWindowReader` (#4228): importing
   * history newest-first, and importing a chosen date range on demand. Absent
   * means `false`; the UI then shows both choices as unavailable. Declared
   * statically for the same reason as `orderSyncStartModes`, and the import
   * job still probes the capability at run time and fails loudly if the
   * declaration lied.
   */
  orderWindowImport?: boolean;

  /**
   * Whether an operator may ARCHIVE a connection on this adapter (#3657).
   * Absent means `true`; an adapter that declares `false` can be disabled but
   * never archived.
   *
   * The OL-OMS declares `false`. Its connection row is created when an
   * operator enables the OMS (ADR-055 - never seeded) and carries the
   * fulfilment-authority claims routing reads, so hiding it from every list
   * would make those claims vanish with no row left on `/connections` to
   * explain why. Disabling keeps the row visible and reversible in one click.
   * Declared here rather than as a `platformType === 'openlinker'` check for
   * the reason `requiresCredentials` is: the host must not privilege one
   * plugin by name. Read it through {@link resolveArchivable}.
   */
  archivable?: boolean;

  /**
   * Whether this adapter's webhooks are signed with a secret minted OUTSIDE
   * OpenLinker, so `WebhookSecretService.set` may store a value the caller
   * supplies (#1770, #3981). Absent means `false`: every other adapter's secret
   * is rotated by OpenLinker, and accepting a pasted value would desync it from
   * what the platform signs with.
   *
   * inFakt declares it (the operator pastes the secret inFakt generated), and
   * Shopify (the app client secret signs every delivery, and Shopify has no
   * per-subscription key). Declared here rather than as a platform-name list in
   * core, for the reason `requiresCredentials` is: the host must not privilege
   * a plugin by name. Read it through {@link resolveAcceptsCallerSuppliedWebhookSecret}.
   */
  acceptsCallerSuppliedWebhookSecret?: boolean;

  /**
   * Config keys any role may read (DEF-02). `ConnectionResponseDto` hides the
   * whole config from non-admins, which also hid facts the UI needs to tell the
   * truth - KSeF's QR code points at a different portal per environment, so an
   * operator was shown a TEST-portal code for a production invoice. Only keys
   * an adapter declares here, and only scalar values or a list of strings (an
   * id list), are exposed as `publicConfig`; never a secret or a URL. Absent
   * means none.
   */
  publicConfigKeys?: string[];

  /**
   * Parcels of this account's orders can be labelled from OpenLinker, so the
   * operator chooses a carrier for it (ADR-093). Absent: its parcels are sent
   * from the platform's own panel, and the connections page says so.
   */
  carrierChoice?: boolean;

  /**
   * Overrides `ConnectionService.create`'s inferred default for
   * `enabledCapabilities` when the caller omits the field entirely (#3350).
   *
   * A generic rule existed for exactly one adapter (eparagony, #3192): a
   * manifest declaring BOTH `Invoicing` and `Fiscalization` had `Invoicing`
   * stripped from the inferred default, since eparagony's guided wizard
   * collects only the receipts-lane config and omitting the field must not
   * silently grant the invoicing lane too. That rule then fired for every
   * OTHER adapter whose manifest happens to declare both — live-reproduced
   * for Subiekt, whose guided wizard is Invoicing-only and has no
   * Fiscalization UI at all, silently omitting `Invoicing` from a
   * wizard-created connection with no error anywhere.
   *
   * Declaring this field explicitly is the fix: when present, it is used
   * verbatim (still filtered against `supportedCapabilities`) as the
   * default; when absent, `ConnectionService` applies only the generic
   * `InventoryMaster`-present-drops-`OfferManager` carve-out and no longer
   * the blanket Invoicing-strip rule. eparagony sets this to
   * `['Fiscalization', 'FiscalRegistrationLocator', 'RegulatoryStatusReader']`
   * (preserving its exact prior behaviour); every other adapter leaves it
   * unset and falls through to the sane, capability-driven default.
   */
  defaultEnabledCapabilities?: string[];

  /**
   * How long OpenLinker may keep buyer personal data on orders from this
   * source, in days (#4178). Absent means the platform imposes no limit, which
   * is every source except those whose terms require deletion (Amazon's Data
   * Protection Policy: 30 days after delivery).
   *
   * Counted from the order's ship-by deadline, or its placement when it has
   * none, both of which precede delivery, so deleting at that point is never
   * later than the platform's own limit. After that the buyer's addresses,
   * email, note and tax id are removed from the order
   * (`IOrderBuyerDataRetentionService`), and a later re-import of the order
   * stores none of them again. At least one day; a shorter value is ignored.
   */
  buyerDataRetentionDays?: number;

  /**
   * Whether OpenLinker reads this source's refunds by default (#4767). Declared
   * only by an adapter whose order source implements `RefundSourceReader`;
   * `scripts/check-refund-observation-declarations.mjs` keeps the two in step.
   * Absent means the adapter cannot read refunds, and the connection page offers
   * no setting.
   *
   * - `'on'`: the order this source returns never shows a refund, so a refund
   *   made in the source's panel is invisible without the extra read.
   * - `'off'`: the read costs one extra source call on every paid-order sync, so
   *   it runs only when the connection setting or `OL_REFUND_OBSERVATION_ENABLED`
   *   turns it on.
   *
   * Read it through `isRefundObservationOn` (`@openlinker/core/orders`).
   */
  refundObservationDefault?: RefundObservationDefault;

  /**
   * Config keys that must be unique across every ACTIVE connection sharing
   * this `adapterKey` (#3391). Absent means no such constraint — same
   * declared-field, safe-default posture as `variantGrouping?` /
   * `requiresCredentials?` above, never a `platformType === '...'` check in
   * `ConnectionService`.
   *
   * Exists for a connection config value that names a shared PHYSICAL
   * resource rather than a per-connection credential: Subiekt declares
   * `['bridgeBaseUrl']` because two connections pointed at the identical
   * bridge process would each get their own independent per-connection rate
   * limiter against the SAME underlying single-threaded Sfera COM queue,
   * silently defeating the `maxConcurrent:1` protection #3369 relies on — a
   * failure mode invisible at connection-create time and only surfaced later
   * as unexplained duplicate-write races.
   */
  uniqueConfigKeys?: readonly string[];
}

/** What an adapter declares about reading its refunds (#4767); see `AdapterMetadata.refundObservationDefault`. */
export const RefundObservationDefaultValues = ['on', 'off'] as const;
export type RefundObservationDefault = (typeof RefundObservationDefaultValues)[number];

/**
 * Variant-grouping model values (#1924).
 *
 * - `'catalog-implicit'` — siblings group by sharing a catalog product keyed
 *   by category (Allegro). Giving one variant its own category is a real,
 *   consequential choice: it splits that variant out of the grouped listing.
 * - `'explicit-group'` — grouping is carried by an explicit group id,
 *   independent of category (Erli's `externalVariantGroup`). A per-variant
 *   category is ordinary metadata — no split, no confirm.
 * - `'parent-child'` — the variant is not a taxonomy-bearing object at all
 *   (a WooCommerce product variation has no `categories` field); category is
 *   structurally parent-only.
 */
export const VariantGroupingModelValues = [
  'catalog-implicit',
  'explicit-group',
  'parent-child',
] as const;

/** Derived union type from {@link VariantGroupingModelValues}. */
export type VariantGroupingModel = (typeof VariantGroupingModelValues)[number];

/**
 * Resolve the effective variant-grouping model for an adapter, defaulting to
 * the most restrictive shape (`'parent-child'`) when the adapter declares
 * nothing (#1924). The opposite default would let an undeclared destination
 * silently offer a per-variant category override its API cannot actually
 * carry — the operator would only discover that from a rejected publish.
 * Pure, no I/O.
 */
export function resolveVariantGroupingModel(
  metadata: Pick<AdapterMetadata, 'variantGrouping'> | undefined | null
): VariantGroupingModel {
  return metadata?.variantGrouping ?? 'parent-child';
}

/**
 * Resolve whether an adapter's connections must carry credentials, defaulting
 * to `true` when the adapter declares nothing (#2405, ADR-055). The safe
 * default is the restrictive one: an unresolvable or silent adapter keeps the
 * credential guard it has always had, so relaxing it is always an explicit act
 * by the adapter author.
 *
 * Pure, no I/O — the `resolveVariantGroupingModel` shape directly above, and
 * admissible in a `*.types.ts` under the same rule
 * (`docs/engineering-standards.md` § the pure-rule exception, #2231): it is
 * the coercion rule for the field it sits beside, and the two change together.
 */
export function resolveRequiresCredentials(
  metadata: Pick<AdapterMetadata, 'requiresCredentials'> | undefined | null
): boolean {
  return metadata?.requiresCredentials ?? true;
}

/**
 * Resolve `AdapterMetadata.acceptsCallerSuppliedWebhookSecret` (#3981),
 * defaulting to `false`. Same pure-rule shape as {@link resolveRequiresCredentials}.
 */
export function resolveAcceptsCallerSuppliedWebhookSecret(
  metadata: Pick<AdapterMetadata, 'acceptsCallerSuppliedWebhookSecret'> | undefined | null
): boolean {
  return metadata?.acceptsCallerSuppliedWebhookSecret === true;
}

/**
 * Resolve `AdapterMetadata.archivable` (#3657), defaulting to `true`. Same
 * pure-rule shape as {@link resolveRequiresCredentials} above.
 */
export function resolveArchivable(
  metadata: Pick<AdapterMetadata, 'archivable'> | undefined | null
): boolean {
  return metadata?.archivable ?? true;
}

/**
 * Read `AdapterMetadata.resolveRateLimitBucketKey` (ADR-038 § Amendment):
 * the shared bucket a connection draws from, or `undefined` for the default
 * per-connection bucket. Probed with `typeof` rather than trusted, so a
 * manifest that crossed a serialisation boundary (and lost the function)
 * degrades to the default instead of throwing. Same pure-rule shape as
 * {@link resolveRequiresCredentials}.
 */
export function readRateLimitBucketKey(
  metadata: Pick<AdapterMetadata, 'resolveRateLimitBucketKey'> | undefined | null,
  connection: Pick<Connection, 'id' | 'config'>
): string | undefined {
  const resolve = metadata?.resolveRateLimitBucketKey;
  if (typeof resolve !== 'function') return undefined;
  const key = resolve(connection);
  return key !== undefined && key.length > 0 ? key : undefined;
}
