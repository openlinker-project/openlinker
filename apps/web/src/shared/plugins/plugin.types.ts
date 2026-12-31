/**
 * OpenLinker FE Plugin Contract
 *
 * Single unified shape for an in-tree FE plugin (#702). A plugin contributes
 * to two lifecycles via namespaced sub-records:
 *
 *   - `build` — composed at module load by the host: routes, nav items,
 *     API client namespaces, shop-publish wizard contributions. Iterated
 *     by `createApiClient`, the router, and `nav-registry.ts`.
 *
 *   - `platform` — resolved at render time via React context: setup card,
 *     edit-form sections, credentials panel, connection actions, content
 *     publish-error extractor. Looked up by `usePlatform(platformType)` /
 *     `usePlatforms()`.
 *
 * `platformType` lives at the top level because the runtime lookup keys
 * off it (`plugins.find(p => p.platformType === target)`). A plugin that
 * only contributes build-time concerns may omit `platformType` and
 * `platform`; a plugin that contributes platform-side UI must set both.
 * The registry barrel enforces that pair-invariance at module load.
 *
 * Mirrors the BE `AdapterPlugin` / `PluginEntry` shape at conceptual level
 * (#572 / #593) — same intent, structurally different (the FE has no DI
 * container; everything is plain objects).
 *
 * @module shared/plugins
 */
import type { ComponentType, ReactNode } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import type { RouteObject } from 'react-router-dom';
import type { RefinementCtx, ZodType } from 'zod';

import type { ApiRequest, PluginApiNamespaces } from '../../app/api/api-client';
import type { GroupRoleGate } from '../../app/nav-registry.types';
import type { Connection } from '../../features/connections/api/connections.types';
import type { Shipment } from '../../features/shipments';
import type { EditConnectionFormValues } from '../../features/connections/components/edit-connection.schema';
import type {
  CorrectionSuggestedLine,
  InvoiceRecord,
  IssueInvoiceOptions,
} from '../../features/invoicing';
import type { StructuredError } from '../types/structured-error.types';

/**
 * One nav-link contribution from a plugin. `groupLabel` is an open string:
 * a contribution whose label matches an existing nav group is appended to
 * that group; an unknown label creates a new group at the end of the sidebar.
 *
 * Soft contract: contributors should prefer matching one of the existing
 * groups. Name a core group by its section key (`'sales'`, `'catalog'`,
 * `'warehouse'`, `'administration'`): the group's label follows the operator's
 * language, so the key is the spelling that matches in every language. The
 * English label (`'Sales'`) still matches too, and a section name from before
 * #4551 (`'operations'`, `'diagnostics'`, `'platform'`, `'ai'`, any case) maps
 * onto the group that absorbed it. A contribution is appended to
 * the group as a plain row, never into a submenu.
 * Tightening to a closed union is a follow-up if group sprawl becomes a
 * problem.
 *
 * Note: `countKey` is intentionally omitted — count badges are wired to
 * internal queries via a closed key set (`NavCountKey`), not a plugin
 * concern in MVP.
 */
export interface NavContribution {
  groupLabel: string;
  to: string;
  label: string;
  end?: boolean;
  /**
   * Declarative ADMIN-ONLY gate (#610). When set, the contribution is dropped
   * for non-admin sessions — same UI-hide semantics as the AI group's
   * `requiresRole: 'admin'` on `BASE_NAV_GROUPS`. Authorization is still
   * enforced backend-side; this only hides the nav affordance.
   *
   * Typed {@link GroupRoleGate} rather than the wider `Role` union (#3107
   * review):
   * `merge-nav-contributions.ts` tests `requiresRole === 'admin'`, so this said
   * "dropped for sessions whose role doesn't match" while a contribution
   * declaring `'operator'` was in fact shown to EVERY role. A plugin author
   * gets a compile error now instead of a gate that silently does nothing.
   */
  requiresRole?: GroupRoleGate;
}

/** Input of {@link PlatformOAuthReauth.start}. */
export interface OAuthReauthStartInput {
  connectionId: string;
  /** Where the provider sends the operator back: the origin plus `callbackPath`. */
  redirectUri: string;
  /** Only when the operator typed new app credentials; omitted, the stored pair is used. */
  clientId?: string;
  clientSecret?: string;
}

/**
 * One-click OAuth re-authentication of a platform's connections (#4569). The
 * host owns the button, the pending state and the app-credentials dialog; the
 * plugin only says where its provider returns and how to ask its own API for
 * the login URL, so no host code branches on a platform name.
 */
export interface PlatformOAuthReauth {
  /** The front-end route the provider redirects back to, e.g. `/integrations/allegro/connect/callback`. */
  callbackPath: string;
  start: (
    api: Partial<PluginApiNamespaces>,
    input: OAuthReauthStartInput
  ) => Promise<{ authorizationUrl: string; state: string }>;
}

/**
 * Factory called once at `createApiClient` composition time. Receives the
 * core `request` function (already wrapped with auth + error normalisation)
 * and returns the namespaces this plugin wants to expose on `ApiClient`.
 *
 * Plugins extend `PluginApiNamespaces` via TS declaration merging:
 *
 * ```ts
 * declare module '../../app/api/api-client' {
 *   interface PluginApiNamespaces {
 *     allegro: AllegroApi;
 *   }
 * }
 * ```
 */
export type PluginApiNamespacesFactory = (request: ApiRequest) => Partial<PluginApiNamespaces>;

/**
 * Props every per-platform shop-publish wizard receives (#1044). The launcher
 * (`features/listings/components/ShopPublishLauncher.tsx`) resolves the shop
 * connection up front and owns the surrounding Dialog chrome, so each
 * contributed wizard is **content-only**, knows its platform via
 * `connection.platformType`, and never renders its own Dialog or connection
 * picker.
 *
 * `defaultVariantId` carries the single-publish target; `defaultVariantIds`
 * (>1) drives bulk mode. `onSubmitted` reports either a single
 * `recordId` (single submit) or a `batchId` (bulk submit) so the launcher
 * can swap to the matching tracker.
 */
export interface ShopProductPublishWizardProps {
  connection: Connection;
  defaultVariantId?: string;
  defaultVariantIds?: string[];
  /** Fired by the wizard's Cancel/Close affordance — the launcher uses
   *  this to close the surrounding Dialog. */
  onCancel: () => void;
  onSubmitted: (result: { recordId?: string; batchId?: string }, connectionId: string) => void;
}

/**
 * Plugin contribution for capability-shaped shop publishing (#1044).
 *
 * `component` is a pre-bound React component, not a render fn — keeps the
 * contribution a pure value at module load.
 */
export interface ShopProductPublishWizardContribution {
  /** Connection `platformType` this wizard handles, e.g. 'woocommerce'. */
  platformType: string;
  component: ComponentType<ShopProductPublishWizardProps>;
}

/**
 * Setup-card metadata rendered on the connection-type picker
 * (`PlatformPicker`). Omit on plugins that don't expose a guided wizard
 * (advanced-mode-only platforms).
 */
export interface PlatformSetupCard {
  title: string;
  description: string;
  to: string;
  badge: string;
  /**
   * Render the card as the platform's own product rather than a third-party
   * integration (the OpenLinker OMS): listed first and styled apart. It also
   * makes the card appear in the picker even when the platform is
   * `hideFromCreateConnection` (hidden from the by-hand advanced form only).
   */
  featured?: boolean;
  /** How the connections page shows this platform (#4667). Omit to keep it out of the page's guide. */
  tile?: PlatformTile;
}

/** Where a platform stands on the way of an order. */
export type PlatformPlace = 'sales' | 'products' | 'shipping' | 'invoices';
/** What a platform can be connected for. */
export type PlatformJob = 'products' | 'offers' | 'orders' | 'labels' | 'docs';

/** One field of the platform's login data, as its setup wizard calls it. */
export interface PlatformLoginField {
  /** The key it is stored under in the connection's credentials. */
  key: string;
  label: string;
  secret?: boolean;
}

export interface PlatformTile {
  /** The route of the platform's setup wizard; the connections page runs the same wizard in place. */
  wizard: RouteObject;
  /** Two or three letters on the platform's mark. */
  code: string;
  place: PlatformPlace;
  /** Where it stands among the platforms of the same place. */
  order?: number;
  /**
   * What is typed again when the platform refuses the login data. Saved over the
   * stored data, so an optional part left out here stays as it is. Absent for a
   * platform the operator logs in to on its own page.
   */
  loginFields?: readonly PlatformLoginField[];
  /** What the operator gets, one sentence per job (getters, resolved in the operator's language). */
  jobs: Partial<Record<PlatformJob, string>>;
  /** It can import orders, but a new connection starts with that switched off. */
  ordersStartOff?: boolean;
  /** Its pick-up points are parcel lockers, called so by the operator. */
  parcelLockers?: boolean;
  /** One connection does either sales or products, so products are ticked as a connection of their own. */
  separateProducts?: boolean;
}

/**
 * Plugin-contributed edit-connection form fields (#1330).
 *
 * TS declaration-merging seam, mirroring the `PluginApiNamespaces` precedent
 * (#605): a plugin that contributes a `ConnectionConfigContribution` also
 * augments this interface with the form-field names its Zod fragment adds, so
 * `form.register('sellerNip')` etc. stay statically typed inside the plugin's
 * `StructuredConfigSection`. Every merged field MUST be optional — the base
 * form (and every other platform's form) never carries it.
 *
 * The merge block enters the TS import graph through the plugin's entry in
 * `apps/web/src/plugins/index.ts`, same as `apiNamespaces`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface -- declaration-merging target; plugins populate it
export interface PluginEditConnectionFields {}

/**
 * Keys of `ConnectionConfigContribution.schemaShape`, constrained to the
 * field names plugins declaration-merge into `PluginEditConnectionFields`.
 * Ties the Zod fragment to the typed form fields at compile time - a plugin
 * cannot ship a schema entry for a field it never merged (which would be an
 * unvalidated, untyped `register()` path), and TS flags a typo'd key at the
 * contribution literal instead of failing silently at runtime.
 */
export type PluginConnectionConfigSchemaShape = {
  [K in keyof PluginEditConnectionFields]?: ZodType;
};

/**
 * Per-platform connection-config contribution (#1330). The non-render half of
 * a platform's structured-config editing: the render half is
 * `StructuredConfigSection`; this bag owns the Zod schema fragment, the
 * read-side hydration, and the write-side config assembly. Consumed by
 * `EditConnectionForm` (composed resolver + `defaultValues`) and
 * `mergeStructuredIntoConfig` (assembly pass). Absent ⇒ the platform has no
 * structured-config fields beyond the shared base schema.
 */
export interface ConnectionConfigContribution {
  /**
   * Zod field fragment merged into the edit-connection schema when editing a
   * connection of this platform. The keys are compiler-constrained to the
   * names the plugin merges into `PluginEditConnectionFields`, so a schema
   * entry without a matching declaration-merged form field is a type error
   * (an unmerged key would otherwise produce an untyped `register()` path).
   */
  schemaShape: PluginConnectionConfigSchemaShape;
  /**
   * Optional cross-field checks applied via `superRefine` on the composed
   * schema (e.g. KSeF's skonto both-or-neither pair).
   */
  superRefine?: (values: Record<string, unknown>, ctx: RefinementCtx) => void;
  /**
   * Hydrate this platform's form fields from a stored config (read side).
   * Must return a fully-populated slice — empty strings where the operator
   * hasn't filled a field yet — so RHF `register()` paths need no per-field
   * undefined guards.
   */
  readConfigToForm: (config: Record<string, unknown>) => Partial<PluginEditConnectionFields>;
  /**
   * Merge a PARTIAL structured patch into the config, returning a new config
   * (write side — assembly/normalization). Called per keystroke with
   * single-field patches: it MUST NOT drop sibling leaves absent from the
   * patch, and MUST preserve unknown config keys (the operator's raw-JSON
   * additions).
   */
  applyToConfig: (
    config: Record<string, unknown>,
    patch: Record<string, unknown>
  ) => Record<string, unknown>;
}

/**
 * Prop shape for the plugin-owned structured-config section in
 * `EditConnectionForm`. `syncStructuredToJson` accepts a wider `string` than
 * the parent's internal `StructuredField` union — the parent narrows at the
 * call site. Plugins should only pass field names that exist on
 * `EditConnectionFormValues`.
 */
export interface StructuredConfigSectionProps {
  connection: Connection;
  form: UseFormReturn<EditConnectionFormValues>;
  configIsParseable: boolean;
  syncStructuredToJson: (field: string, value: string, options?: { markDirty?: boolean }) => void;
  /**
   * #759 — whole-object serializer the host threads in so a section can
   * re-serialize a structured RHF object field (e.g. `subiektCapabilities`)
   * into `configText` after it `setValue`s the field itself. Additive and
   * optional: existing plugins (PS/WC) ignore it. Mirrors the
   * `syncSellerDefaultsToJson` thread-through on `ExtraConfigSectionProps`,
   * but generic (takes no field argument — the section owns which form
   * field it just wrote, the host serializer reads current form state).
   * Early-returns when raw JSON is unparseable, so sections that depend on
   * it MUST gate their inputs on `configIsParseable`.
   */
  syncObjectToJson?: () => void;
  /**
   * #771 — whole-object serializer for the InPost sender address. Same shape as
   * `syncObjectToJson` (no field argument; the host serializer reads current
   * form state) but dedicated to `inpostSenderAddress` so it can coexist with
   * the subiekt-capabilities serializer on the same prop bag. Additive and
   * optional: existing plugins ignore it. Early-returns when raw JSON is
   * unparseable, so the InPost section gates its inputs on `configIsParseable`.
   */
  syncInpostSenderAddressToJson?: () => void;
  /**
   * #1303 follow-up — whole-object serializer for the Infakt bank-account
   * snapshot. Same shape as `syncInpostSenderAddressToJson` (no field
   * argument; the host serializer reads current form state) but dedicated
   * to `infaktBankAccount` so it can coexist with the other whole-object
   * serializers on the same prop bag. The Infakt section MUST
   * `setValue('infaktBankAccount', …)` BEFORE calling this.
   */
  syncInfaktBankAccountToJson?: () => void;
  /**
   * Advisory notices the host found after the last save, keyed by the config
   * field they are about (e.g. `storefrontBaseUrl` when the post-save
   * connection test could not reach the OpenLinker module there). A section
   * renders each one as a warning under its field; saving is never blocked.
   */
  fieldWarnings?: Readonly<Partial<Record<string, string>>>;
}

/**
 * Props for a component `shippingNoticeEffect` (#4465). `syncStructuredToJson`
 * writes one of the plugin's own structured fields, the same host serializer
 * `StructuredConfigSectionProps` carries.
 */
export interface ShippingNoticeEffectProps {
  connection: Connection;
  form: UseFormReturn<EditConnectionFormValues>;
  configIsParseable: boolean;
  syncStructuredToJson: (field: string, value: string) => void;
  /** The host's "What changes in {channel}: **effect**" line, with an optional action at its end. */
  EffectLine: ComponentType<{ effect: ReactNode; action?: ReactNode }>;
}

/**
 * Extra section rendered below the structured/raw config inputs. Allegro
 * uses this for the GPSR seller-defaults section. `syncSellerDefaultsToJson`
 * is the parent form's serialize helper — the section calls it on every
 * sub-field change so the raw `configText` stays in sync.
 */
export interface ExtraConfigSectionProps {
  connection: Connection;
  form: UseFormReturn<EditConnectionFormValues>;
  configIsParseable: boolean;
  syncSellerDefaultsToJson: () => void;
  /**
   * Whole-object serializer for `config.senderAddress` (the host's
   * `inpostSenderAddress` form field). Optional: the Allegro Delivery sender
   * section uses it; other plugins ignore it.
   */
  syncInpostSenderAddressToJson?: () => void;
}

/**
 * Bulk-offer config form values (#1096). The shared slice the host owns
 * (pricing/stock policy, currency, publish/AI toggles) plus an open
 * `platformParams` slot the per-platform section writes into. Owned by the
 * plugin contract (NOT `features/listings`) so plugins and the host bind
 * against one stable shape — and so `shared/plugins`'s narrow feature-import
 * allow-list (`.eslintrc.js`) isn't widened.
 */
export interface BulkConfigFormValues {
  pricingMode: 'use-master' | 'markup' | 'flat';
  markupPercent: string;
  flatPriceAmount: string;
  stockMode: 'use-master' | 'cap' | 'flat';
  capValue: string;
  flatStockValue: string;
  publishImmediately: boolean;
  generateDescription: boolean;
  /** Listing currency. Allegro section owns the picker; Erli fixes PLN. */
  currency: string;
  /** Open slot the platform section writes (deliveryPolicyId, dispatchTime, …). */
  platformParams: Record<string, unknown>;
}

/**
 * Props the per-platform bulk-offer config section receives (#1096). Mirrors
 * the `StructuredConfigSection` precedent: content-only, takes the parent RHF
 * form, registers its fields under `platformParams.*`.
 */
export interface BulkOfferConfigSectionProps {
  connection: Connection;
  form: UseFormReturn<BulkConfigFormValues>;
}

/**
 * Per-platform bulk-offer config section contribution (#1096). Lives on
 * `PlatformContribution` (render-time, resolved via `usePlatform`) — same
 * altitude as `StructuredConfigSection`/`ExtraConfigSection`, not `build`.
 * `isComplete` is a pure predicate the host ANDs into its `canProceed` gate
 * (the host validates the shared slice; the section validates its own fields).
 */
export interface BulkOfferConfigSectionContribution {
  component: ComponentType<BulkOfferConfigSectionProps>;
  isComplete: (values: BulkConfigFormValues) => boolean;
}

/**
 * Per-platform per-ROW config section for the bulk Review's edit modal (#1096),
 * letting an operator override a platform field for a single product (e.g. Erli
 * dispatch time) instead of only batch-wide. Controlled: the host owns the row's
 * `platformParams` (seeded from any existing per-row override) and the section
 * reads `platformParams` + emits the next value via `onChange`. A platform
 * typically gates its field behind a toggle so an untouched row inherits the
 * batch default (the submit deep-merges shared `platformParams` under per-row).
 * Resolved via `usePlatform(connection.platformType)`. Absent ⇒ no per-row
 * platform fields (price/stock are host-generic and already per-row editable).
 */
export interface BulkOfferRowSectionProps {
  connection: Connection;
  platformParams: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}

/**
 * Chip tone for a per-platform offer blocker (#1096). Structurally matches
 * `StatusBadgeTone` from `shared/ui` — duplicated here so the plugin contract
 * doesn't depend on `shared/ui`. The chip render site (which already imports
 * `shared/ui`) accepts it where `StatusBadgeTone` is expected.
 */
export type OfferBlockerTone = 'error' | 'info' | 'neutral' | 'review' | 'success' | 'warning';

/**
 * Static descriptor for a platform-specific offer blocker (#1096). The host
 * Review/single-wizard render the chip generically from these — a new
 * marketplace declares its blockers in its plugin with zero host enum edits.
 * `id` is an open-world namespaced string (e.g. `'erli:missing-image'`).
 */
export interface OfferBlockerDescriptor {
  id: string;
  tone: OfferBlockerTone;
  label: string;
  /**
   * `true` for a signal the operator may publish through (#2243) - it renders
   * as a chip but does NOT make the row unready, so it never gates the batch.
   * Reserved for checks where OUR knowledge is incomplete: an unmatched barcode
   * may still be a perfectly licensed GTIN, so refusing to submit would be us
   * asserting something we cannot know. Anything the destination itself
   * declared (a length, a range, a dictionary) is not advisory - it is a fact,
   * and stays a blocker. Absent ⇒ blocking, so a new descriptor that forgets
   * the field fails safe.
   */
  advisory?: boolean;
  /**
   * Which field the operator has to touch to clear it (#2243). The host uses it
   * to open the edit modal focused on that field - a chip that knows what it is
   * about should not drop the operator at the top of a long form. The platform
   * declares it because the platform owns the blocker; the host owns only the
   * neutral ids. Absent ⇒ the modal opens unfocused, as before.
   */
  field?: OfferBlockerField;
  /**
   * The sentence the bulk editor and the Review chip show for this blocker
   * (#4003). The platform owns the blocker, so it owns the words: without this
   * the host can only say "needs attention", which names neither the problem
   * nor the field. Must be pure and read only `context`. Absent ⇒ the host's
   * generic sentence, which still names the chip label.
   */
  describe?: (context: OfferBlockerDescribeContext) => OfferBlockerCopy;
}

/**
 * What the host knows when it asks a blocker for its sentence (#4003).
 *
 * `missingParameterNames` keeps three states apart on purpose, because an
 * empty list must never read as "nothing is missing" when nobody checked:
 * - `undefined` - this surface did not compute it (the Review chip tooltip);
 * - `null` - it tried and the category's parameter list could not be loaded;
 * - an array - the required product parameters still without a value, by
 *   their marketplace name (possibly empty: everything is filled in now).
 *
 * It carries no destination name: a platform's sentence names its own
 * marketplace, and an operator's connection label would read wrongly there.
 */
export interface OfferBlockerDescribeContext {
  missingParameterNames?: readonly string[] | null;
}

/** A blocker's sentence (#4003): what is wrong, then what to do about it. */
export interface OfferBlockerCopy {
  title: string;
  detail: string;
  /**
   * Values the title refers to, rendered as a list (e.g. the missing
   * parameter names). Shown verbatim - they come from the marketplace.
   */
  items?: readonly string[];
}

/**
 * Fields a blocker chip can route to in the bulk edit modal (#2243). A closed
 * set on purpose: each value corresponds to a `data-focus-field` anchor that
 * exists in the modal, so a typo cannot silently route nowhere.
 */
export const OfferBlockerFieldValues = [
  'title',
  'ean',
  'price',
  'images',
  'parameters',
  'category',
  'bundle',
] as const;
export type OfferBlockerField = (typeof OfferBlockerFieldValues)[number];

/**
 * Neutral, host-mapped inputs a platform validator reads (#1096). NOT the
 * wizard's internal row type — the host translates its row → this shape at the
 * call site, keeping the contract free of `features/listings` types. Each
 * validator reads only the fields relevant to its platform.
 */
export interface OfferRowValidationInput {
  /** Resolved master image count (Erli requires ≥1). */
  imageCount: number;
  /** Submit category needs product params the operator hasn't supplied (Allegro). */
  needsProductParameters: boolean;
  /** A catalogue card will be linked, exempting product-param requirements (Allegro). */
  willLinkProductCard: boolean;
  /**
   * The title the submit would actually carry — the row's own override when the
   * operator set one, else the master product name (the same fallback the core
   * `OfferBuilderService` applies). Platforms with a title-length limit measure
   * this; a row nobody opened in the Edit modal carries no override, so the
   * length of the product name is the only thing there is to check (#1962).
   */
  title: string;
  /**
   * The submit category's parameter schema, when the host has it (#2243). Every
   * bound a value is checked against comes from here - the validator carries
   * none of its own. Absent ⇒ the schema is not loaded (or the platform opted
   * out via `needsCategoryParameterSchema`), and no value-level check runs.
   */
  categoryParameters?: readonly CategoryParameterLike[];
  /**
   * Parameters the OPERATOR supplied for this row. Deliberately only those: a
   * value injected server-side by an attribute mapping rule (#1841) is
   * assembled in the worker and has no HTTP surface, so the browser cannot see
   * it and must not pretend to have checked it. CORE checks that half.
   */
  suppliedParameters?: readonly SuppliedParameterLike[];
  /** Effective barcode for the row (operator override, else the master's). */
  barcode?: string | null;
  /**
   * Whether a catalogue lookup actually ran for this batch (#2211). `false`
   * means no catalogue was consulted, so "no card found" says nothing at all
   * and no barcode warning may be raised from it.
   */
  catalogueConsulted?: boolean;
  /**
   * The lookup DID find a catalogue product for this row's barcode, even though
   * no card will be linked - it sat in a different category than the operator's
   * mapping and was set aside (#3994). A "barcode not in the catalogue" warning
   * would then be false. Absent ⇒ unknown, read as before.
   */
  barcodeMatchedCatalogue?: boolean;
  /**
   * How many INCLUDED siblings of this row's product would create a catalogue
   * card of their own. On a multi-variant product Allegro binds the new card to
   * the first variant it accepts and rejects the others, so this is a
   * product-level fact a per-row check cannot see on its own.
   */
  siblingsWithoutCatalogueCard?: number;
  /** Included sibling count for the row's product; 1 ⇒ nothing to group. */
  includedSiblingCount?: number;
  /**
   * Present when the row is a bundle published as ONE offer made of several
   * products (#3520). Its own barcode and catalogue card then say nothing about
   * the offer - the components carry them - so a destination skips the
   * single-product checks and reads this instead.
   */
  bundle?: OfferRowBundleInput;
}

/** One component of a bundle row, as the destination's preview reported it (#3520). */
export interface OfferRowBundleComponent {
  variantId: string;
  productId: string;
  name: string;
  /** Destination-neutral problems the preview attached; `code` is the destination's own. */
  problems: readonly { code: string; message: string }[];
  /** Category of the component's product card, when known. */
  cardCategoryId?: string;
}

export interface OfferRowBundleInput {
  components: readonly OfferRowBundleComponent[];
  /** Category the destination requires: that of the first component's card. */
  suggestedCategoryId: string | null;
  /** Category the offer would be submitted under right now. */
  chosenCategoryId: string | null;
}

/**
 * The subset of a destination's category-parameter schema a validator reads
 * (#2243). Structurally compatible with `features/listings`'s `CategoryParameter`
 * without importing it - the plugin contract stays free of feature types, the
 * same reason `OfferRowValidationInput` exists at all.
 */
export interface CategoryParameterLike {
  id: string;
  name: string;
  type: 'string' | 'integer' | 'float' | 'dictionary';
  required: boolean;
  /**
   * Present when the parameter only applies once another one holds a value
   * (#4456). A validator that asks "is every required parameter filled?" skips
   * these, the same way the host's own required-parameter rule does.
   */
  dependsOn?: unknown;
  dictionary?: readonly { id: string; value: string }[];
  restrictions: {
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
    precision?: number;
    allowedNumberOfValues?: number;
    customValuesEnabled?: boolean;
  };
}

/** One operator-supplied parameter value for a row (#2243). */
export interface SuppliedParameterLike {
  id: string;
  values?: readonly string[];
  valuesIds?: readonly string[];
  rangeValue?: { from: string; to: string };
}

/**
 * Neutral input a platform's BATCH validator reads (#2240). Batch-level, not
 * row-level: some platform preconditions are properties of the destination
 * connection, and a row cannot observe them.
 */
export interface OfferBatchValidationInput {
  /**
   * The destination connection's stored config, as the API returned it. The
   * plugin owns the shape of its own keys; the host never inspects them.
   */
  connectionConfig: Record<string, unknown>;
}

/**
 * One batch-level precondition a platform reports as unmet (#2240). Copy comes
 * from the plugin because only it knows what its platform requires; the host
 * renders it as a single banner and never as a per-row chip - a row cannot
 * observe a connection-level fact, and repeating it per row would state N times
 * something true once.
 *
 * **Reporting one BLOCKS the submit.** There is no advisory variant and no
 * override, deliberately: a precondition at this level is connection-wide and
 * deterministic, so every offer in the batch is rejected, and a banner an
 * operator can read past does not prevent the wasted batch - it only explains it
 * afterwards. That is materially different from a per-row blocker, where
 * proceeding partially succeeds.
 *
 * The cost of that choice sits on the plugin: a platform must report here only
 * what its own destination DECLARES, never an inference of its own, and a mirror
 * of a destination gate must not be stricter than the gate - over-reporting
 * locks an operator out of a batch the destination would have accepted. A
 * platform that wants to warn without blocking has the per-row chip seam for it,
 * not this one.
 */
export interface OfferBatchIssue {
  /** Stable id, namespaced like a blocker (e.g. `allegro:missing-seller-details`). */
  id: string;
  /** One sentence naming what is unmet. */
  title: string;
  /** One sentence naming the consequence and where to fix it. */
  detail: string;
}

/**
 * Per-platform offer-validation contribution (#1096). Declares the platform's
 * blocker descriptors once and a pure row validator; serves BOTH the bulk
 * Review step and the single-offer wizard so a marketplace declares its
 * blockers in exactly one place. Lives on `PlatformContribution` (resolved via
 * `usePlatform`).
 */
export interface OfferValidationContribution {
  blockers: readonly OfferBlockerDescriptor[];
  /** Returns the active platform-specific blocker ids for a row. Pure. */
  validateRow: (input: OfferRowValidationInput) => string[];
  /**
   * Returns the platform's unmet batch-level preconditions (#2240). Pure.
   * Absent ⇒ the platform declares none. Introduced for Allegro's seller
   * defaults, whose gate is the first statement of `createOffer` and applies to
   * every offer on the connection: without this the batch read `ready`,
   * submitted, and then failed one child job at a time. Same failure shape as
   * `allegro:title-too-long` (#1962), one level up.
   *
   * A non-empty result LOCKS the submit - see `OfferBatchIssue` for why that is
   * the contract and what it asks of the plugin.
   */
  validateBatch?: (input: OfferBatchValidationInput) => OfferBatchIssue[];
  /**
   * Whether this platform's `validateRow` reads `needsProductParameters` (#1096).
   * The host's per-category required-product-parameter schema fetch
   * (`useBulkRequiredProductParams`, an Allegro #810 concern) is wasted work for
   * platforms whose validator ignores that input (e.g. Erli reads only
   * `imageCount`). Opt-in keeps the host neutral — it gates the fetch on this
   * flag rather than on a `platformType` string. Absent ⇒ treated as `false`.
   */
  needsCategoryParameterSchema?: boolean;
  /**
   * Category parameter ids the platform's adapter writes itself (#4456): Erli
   * sends "Stan" from the offer's condition. The editor never marks such a
   * parameter as missing, so it does not ask for a value the publish always
   * carries. Absent = none.
   */
  adapterSuppliedParameterIds?: readonly string[];
  /**
   * Names of the category parameters this platform's own missing-parameter
   * blocker counts, for a row's schema and supplied values (#4456). Lets the
   * Review step name them where the blocker is raised instead of only in the
   * editor. Absent = the host passes no names, and the blocker's `describe`
   * says the list is shown in the editor.
   */
  missingParameterNames?: (
    schema: readonly CategoryParameterLike[],
    supplied: readonly SuppliedParameterLike[]
  ) => readonly string[];
  /**
   * Error codes with which this marketplace refuses an offer because of the
   * SELLER ACCOUNT rather than the offer (#4004), plus the sentence the batch
   * page shows once for them. Nothing in the offer can fix such a refusal, so
   * the host states it once per batch and stops offering a per-row fix.
   * Absent ⇒ every failure is treated as offer-level, as before.
   */
  accountLevelRefusal?: OfferAccountRefusalContribution;
}

/** See `OfferValidationContribution.accountLevelRefusal` (#4004). */
export interface OfferAccountRefusalContribution {
  /** The marketplace's own error codes, matched verbatim on `errors[].code`. */
  errorCodes: readonly string[];
  describe: (context: OfferAccountRefusalContext) => OfferAccountRefusalCopy;
}

/** What the host knows when it asks for the account-refusal notice (#4004). */
export interface OfferAccountRefusalContext {
  /** Failed records refused for an account-level reason. */
  affected: number;
  /** Variants in the batch. */
  total: number;
  /** The batch connection's config, e.g. to pick a sandbox or production link. */
  connectionConfig: Record<string, unknown>;
}

/** The account-refusal notice (#4004): what happened, and where to fix it. */
export interface OfferAccountRefusalCopy {
  title: string;
  detail: string;
  /** A link to the marketplace's own seller surface, where the account is fixed. */
  action?: { label: string; href: string };
}

/**
 * Props the per-provider invoice detail section receives (#1240). Content-only
 * — the host owns the surrounding card chrome and the capability gate; the slot
 * renders the platform-specific regulatory region (KSeF: UPO + FA(3) + KSeF
 * number; Subiekt: read-only KSeF status + PDF). Resolved via
 * `usePlatform(connection.platformType)`. Absent ⇒ no provider region renders.
 * Reused by the order panel, the list-row affordances, and the detail page.
 */
/**
 * Props the per-carrier shipment details section receives (#4326).
 *
 * Content-only, the `invoiceDetailSection` pattern: the host keeps the card, its
 * badge and the "Details from {carrier}" disclosure, and a plugin supplies only
 * the carrier's own facts (service code, carrier shipment id, pickup point, cash
 * on delivery). Resolved via `usePlatform(connection.platformType)`; absent means
 * the host renders no details section for that carrier.
 */
export interface ShipmentDetailsSectionProps {
  shipment: Shipment;
  connection: Connection;
}

/**
 * Props the per-integration receipt details section receives on the order page
 * (#4330). Structural on purpose: only the fields a plugin may show, so the
 * contract does not import the fiscalization feature's record type. Content only;
 * the host owns the "Details from {provider}" disclosure.
 */
export interface ReceiptDetailsSectionProps {
  record: {
    readonly documentReference: string | null;
    readonly signingIdentity: string | null;
    readonly artefacts: ReadonlyArray<{
      readonly medium: string;
      readonly content: string;
      readonly label: string | null;
    }> | null;
  };
  connection: Connection;
}

export interface InvoiceDetailSectionProps {
  invoice: InvoiceRecord;
  connection: Connection;
}

/**
 * Props the per-integration receipt section on the pack bench receives (#3647).
 *
 * Content-only, the `invoiceDetailSection` pattern: the host keeps the card's
 * badge, top line and title, so no integration can restate a status the host
 * owns. A plugin replaces the body and the actions of a REGISTERED receipt only.
 * Resolved via `usePlatform(document.platformType)`; absent means the host
 * renders its neutral default (a file prints, a link opens, nothing says so).
 *
 * The same rules bind a plugin as the host: say nothing about paper or the box
 * that OpenLinker cannot see, and never that the buyer received the receipt.
 */
export interface BenchReceiptArtefactLike {
  /** `document` | `link` | `markup` | `code` | `text`, or something newer. */
  readonly medium: string;
  /** A hint, never evidence of delivery. */
  readonly disposition: string;
  readonly label: string | null;
  readonly contentType: string | null;
}

export interface BenchReceiptSectionProps {
  readonly workId: string;
  readonly documentReference: string | null;
  /** Payload-free: the bench is never handed a receipt's content in its read. */
  readonly artefacts: readonly BenchReceiptArtefactLike[];
  /** The host's own body and actions, for a plugin that only adds to them. */
  readonly defaultBody: ReactNode;
}

/**
 * Props the per-provider correction flow receives (#1240, Wave C). Launched
 * from "Issue correction" on an issued invoice. The form is per-provider by
 * design (KSeF emits a KOR linked to the original KSeF number; Subiekt issues a
 * correcting document by adjusted quantity + price) — "a form for everything is
 * a form for nothing". Content-only; the host owns the Dialog chrome and closes
 * it on `onClose`. Resolved via `usePlatform(connection.platformType)`. Absent
 * ⇒ correction is unavailable for that provider.
 */
export interface InvoiceCorrectionFlowProps {
  invoice: InvoiceRecord;
  /** Optional: only KSeF, Subiekt, and inFakt implementers ignore it today. */
  connection?: Connection;
  onClose: () => void;
  onCorrectionIssued: (correctionInvoiceId: string) => void;
  /**
   * Lines a return's own correction proposal already resolved (#3090) — the
   * mount site on the return-detail page supplies these from
   * `ReturnCorrectionProposal.lines`; the order-detail mount omits the field
   * entirely, and every implementer's `CorrectionLineGrid` degrades to
   * showing every invoice line unprefilled when it is absent.
   */
  suggestedLines?: CorrectionSuggestedLine[];
}

/**
 * One order line as the per-issue options slot sees it: enough to name the
 * line, nothing that identifies the buyer.
 */
export interface InvoiceIssueOptionsLine {
  id: string;
  name: string | null;
  quantity: number;
}

/**
 * Props the per-provider "options for this invoice" slot receives (DEF-20).
 * Rendered by the host inside the manual-issue disclosure, before the Issue
 * button. The plugin only collects what the operator states about THIS sale
 * (fiscal annotations, an extra party, per-line markers) - never a default
 * applied on its own, and never anything that sets a rate. The host owns the
 * value and sends it with the issue request. Absent means the provider takes
 * no per-issue options.
 */
export interface InvoiceIssueOptionsProps {
  connection: Connection;
  lines: InvoiceIssueOptionsLine[];
  value: IssueInvoiceOptions;
  onChange: (next: IssueInvoiceOptions) => void;
  disabled?: boolean;
}

/**
 * Build-time contribution bag. Folded by the host at module load.
 */
export interface BuildContribution {
  /** React Router route objects appended to the root route's children. */
  routes?: RouteObject[];
  /** Sidebar nav items merged into the existing nav groups by label. */
  navItems?: NavContribution[];
  /** Factory that produces typed API client namespaces. */
  apiNamespaces?: PluginApiNamespacesFactory;
  /** Per-platform shop-publish wizard registered against the
   *  `ShopPublishLauncher` dispatch site (#1044). */
  shopProductPublishWizard?: ShopProductPublishWizardContribution;
}

/**
 * Platform-side contribution bag. Resolved at render time via context.
 * Sibling to `BuildContribution` on the same plugin object — a plugin
 * representing a platform sets both.
 */
/** How a platform names the order id an operator pastes (#4458). */
export interface OrderReferenceCopy {
  /** Field label, e.g. "Order ID in Allegro". */
  label: string;
  /** A short example of the id, shown as the placeholder. */
  example: string;
  /** Where the id is found, or which other number is accepted too. */
  hint: string;
}

/**
 * What a platform may read to word a failed connection test. The tester's
 * English `message` is left out, so no plugin can show it as its own copy.
 */
export interface ConnectionTestFailure {
  readonly outcome?: string;
  readonly status?: number;
  readonly permissions?: { readonly missing: ReadonlyArray<{ readonly code: string }> };
}

export interface PlatformContribution {
  /** Human-readable display name (dropdown labels, etc.). */
  displayName: string;
  /**
   * Compact label for space-constrained surfaces such as the connection chip
   * face (#3670). Set it only when part of `displayName` is incidental detail
   * (`Subiekt GT (Sfera GT bridge)` → `Subiekt GT`); omitted, surfaces use
   * `displayName`. Declared here because only the plugin knows which part of
   * its own name is detail - see `resolvePlatformShortLabel`. Sentences that
   * name the platform use it too ("InPost - shipping labels" → "InPost").
   */
  shortLabel?: string;
  /**
   * The platform whose category IDs this destination accepts, when it takes
   * another platform's category tree instead of its own (a borrowed
   * taxonomy, #1045 - Erli uses Allegro category IDs). Surfaces that ask the
   * operator to type a category ID name this platform, so the operator knows
   * which ID to look up. Omitted, the destination's own name is used.
   */
  categoryIdSource?: string;
  /** Setup-card metadata for `PlatformPicker`. Omit if no guided wizard. */
  setupCard?: PlatformSetupCard;
  /**
   * When true, the platform is NOT offered by "Add new connection" (the
   * picker or the advanced form's platform dropdown), while its existing
   * connections still render normally everywhere else. For a platform whose
   * connection is created by its own setup flow rather than by hand — the
   * OpenLinker OMS, created by `/settings/packing` (#3457), where a bare
   * connection with none of the flow's other writes would pack nothing.
   */
  hideFromCreateConnection?: boolean;
  /**
   * When true, the inline create-connection form replaces its submit
   * affordances with an Alert linking to the guided setup wizard (today:
   * Allegro OAuth). Named broadly so non-OAuth redirect flows (e.g. magic
   * link, device-code) can opt into the same UX.
   */
  requiresExternalAuthRedirect?: boolean;
  /**
   * Connection-detail: label of the button that sends an operator to enter a
   * credential again when the connection needs re-authentication and the
   * platform has no external redirect (#4447), e.g. "Paste a new token".
   * Already resolved in the operator's language (use a getter, like
   * `setupCard.description`). Omitted, the generic "Update credentials" is used.
   */
  reauthActionLabel?: string;
  /**
   * Connection-detail: one-click re-authentication of an OAuth connection
   * (#4569). When set, "log in again" starts the provider login straight from
   * the connection page instead of opening the setup wizard; the server reuses
   * the app credentials stored on the connection (#4568). Omitted, the
   * platform keeps the `requiresExternalAuthRedirect` wizard path.
   */
  oauthReauth?: PlatformOAuthReauth;
  /**
   * Sync dialog, "One order": how this platform names the id to paste, an
   * example, and where to find it (#4458). Resolved in the operator's language
   * (getters, like `reauthActionLabel`). Omitted, a generic label is used.
   */
  orderReference?: OrderReferenceCopy;
  /** Edit-connection: default value for the OL callback URL field. */
  getCallbackUrlDefault?: () => string | undefined;
  /**
   * Edit-connection: the config key `getCallbackUrlDefault` fills (#4451).
   * Omitted means `openlinkerCallbackBaseUrl`; Erli stores it as `callbackBaseUrl`.
   */
  callbackUrlConfigKey?: 'openlinkerCallbackBaseUrl' | 'callbackBaseUrl';
  /**
   * Edit-connection: name of this plugin's settings in the page contents
   * (#4133). Already resolved in the operator's language, from the plugin's
   * own namespace (use a getter, like `setupCard.description`). Omitted, the
   * contents shows one generic "Platform settings" entry. Additive: a plugin
   * that does not set it behaves exactly as before.
   */
  sectionTitle?: string;
  /**
   * Edit-connection: a short status shown beside this plugin's section heading
   * (e.g. whether webhooks are set up). Omitted, the heading stands alone.
   */
  SectionBadge?: ComponentType<{ connection: Connection }>;
  /** Edit-connection: render the platform-specific structured config inputs. */
  StructuredConfigSection?: ComponentType<StructuredConfigSectionProps>;
  /**
   * Edit-connection: the non-render half of the platform's structured-config
   * editing (#1330) — Zod schema fragment, read-side hydration, write-side
   * config assembly. Consumed by `EditConnectionForm` when composing the
   * resolver schema / default values, and threaded into
   * `mergeStructuredIntoConfig` for the per-keystroke JSON sync. A platform
   * that renders a `StructuredConfigSection` with its own form fields must
   * also contribute this bag (and merge its field names into
   * `PluginEditConnectionFields`).
   */
  connectionConfig?: ConnectionConfigContribution;
  /**
   * #759 — adapter-provided capability-toggle descriptors. The generic
   * `CapabilityTogglesSection` renders one on/off switch per entry and
   * reads its label/help text from HERE, never from a literal in the
   * shared component (AC-8 international safety — e.g. the 'Show KSeF
   * status badge' label is provider-supplied). Keyed by capability id
   * (e.g. `regulatory-transmission-tracking`). Only Subiekt populates it
   * today; this is the general capability-toggle pattern.
   */
  capabilityDescriptors?: Record<string, { label: string; help?: string }>;
  /** Edit-connection: render extra section below structured/raw. */
  ExtraConfigSection?: ComponentType<ExtraConfigSectionProps>;
  /**
   * Edit-connection: render the credentials panel (e.g. rotate-webservice-key
   * for PrestaShop). When omitted, the parent renders a generic read-only
   * "Stored securely (managed by integration)" affordance. Plugins that need
   * a custom rotation flow contribute the full panel so the form labels and
   * mutation payload match the platform's actual credential shape.
   */
  CredentialsPanel?: ComponentType<{ connection: Connection }>;
  /**
   * Connection-detail: contribute extra platform-specific actions to the
   * actions panel. Rendered as a sub-tree below the generic actions; the
   * component owns its mutation hooks and toast feedback.
   *
   * `readOnly` is set when the panel is shown to a demo read-only viewer
   * (#1615): the action stays visible but its write buttons render disabled
   * with a read-only tooltip.
   */
  ConnectionActions?: ComponentType<{ connection: Connection; readOnly?: boolean }>;
  /**
   * The sentence for a failed connection test in this platform's own words,
   * naming what to fix and where. `null` means the host's sentence for the
   * outcome, followed by the tester's English detail.
   */
  describeTestFailure?: (failure: ConnectionTestFailure) => string | null;
  /** Listing-detail: gate the "Edit offer" button on `ListingDetailPage`. */
  supportsListingEdit?: boolean;
  /**
   * `true` when the platform's order pickup-point payload resolves
   * asynchronously after the order is received — the buyer selects the
   * locker on the platform, but it arrives on a later platform poll.
   * Drives:
   *   - `OrderShipmentPanel`'s paczkomat-row caption ("buyer-selected via
   *     {displayName}" vs. "operator-selected")
   *   - `GenerateLabelForm`'s pickup-point retry hint (#839 AC-3)
   * Omit for platforms where the pickup-point arrives synchronously with the
   * order payload.
   */
  pickupPointResolvesAsync?: boolean;
  /**
   * `true` when the platform is a shipping BROKER (#4501): one connection
   * buys labels from several carriers. A shipment then names its real carrier
   * (`shipment.carrier`), and surfaces show that carrier first with the
   * connection as secondary text ("DPD via ..."), instead of the connection
   * name alone. Omit for a single-carrier platform.
   */
  isShippingBroker?: boolean;
  /**
   * What this sales channel does with the tracking number once it gets it
   * (#4465), shown as the last line of the edit page's shipping-notice section
   * ("What changes in {channel}: ..."). Each adapter's `dispatched` writeback
   * decides the wording, so the plugin owns it rather than the host branching
   * on `platformType`. A string (write it as a getter, so the copy follows the
   * language) for a fixed effect; a component when the operator can change it,
   * which renders the host's `EffectLine` itself. Absent ⇒ the host's generic
   * "order marked as shipped".
   */
  shippingNoticeEffect?: string | ComponentType<ShippingNoticeEffectProps>;
  /**
   * Set when this sales channel finds the order's parcel by itself, from the
   * data on the carrier's label, and takes no tracking number from OpenLinker
   * (#4692). The browser side of the adapter's `linksParcelsByItself`. The
   * connection page then offers no moment for the number and shows only
   * `shippingNoticeEffect`, and an order says whether the channel shows the
   * parcel. `notLinked` is the full reason shown when it does not. Write it as a
   * getter, so the copy follows the language.
   *
   * The other three are shown before a label is chosen (#4739), on the routing
   * rule and in the label form. The backend decides which carrier gets which
   * text: `otherCarrier` for a carrier whose labels do not link,
   * `brokerCarrier` for a broker (the parcel may not appear), and
   * `carrierOnlyMethod` for another carrier on a method that only the
   * channel's carrier delivers (a rule that the backend refuses to save).
   */
  parcelLink?: {
    readonly notLinked: string;
    readonly otherCarrier: string;
    readonly brokerCarrier: string;
    readonly carrierOnlyMethod: string;
  };
  /**
   * `true` when this CARRIER reports the courier pickup by itself (#4465), so a
   * shop on the "handed over" moment gets the number without anyone clicking.
   * The carrier's shipping-notice section says so. Omit when not verified.
   */
  reportsCarrierPickup?: boolean;
  /**
   * Content feature: optional platform-specific structured-error extractor
   * for content-publish failures (#613). Given an unknown error thrown by
   * the publish mutation, return a `StructuredError[]` for inline rendering
   * by `StructuredErrorList`, or `null` if the error shape isn't one this
   * plugin recognises. Caller (`extractPlatformErrors`) iterates plugins
   * and returns the first non-null result, so the dispatch is
   * shape-based — the content-editor doesn't need to know which channel
   * produced the error.
   */
  extractContentPublishErrors?: (err: unknown) => StructuredError[] | null;
  /**
   * Bulk offer creation: render the platform-specific bulk-config section
   * inside `bulk-config-step` (#1096). Same altitude as `StructuredConfigSection`
   * — a render-time, per-platform config form section resolved via
   * `usePlatform(platformType)`. Absent ⇒ the bulk-config step renders a
   * "marketplace not supported for bulk" fallback.
   */
  bulkOfferConfigSection?: BulkOfferConfigSectionContribution;
  /**
   * Bulk offer creation: render a platform-specific section in the Review
   * edit modal so an operator can override a platform field PER PRODUCT (e.g.
   * Erli dispatch time), not only batch-wide (#1096). Resolved via
   * `usePlatform(platformType)`. Absent ⇒ the edit modal shows only the
   * host-generic per-row fields (title, category, price, stock, description).
   */
  bulkOfferRowSection?: ComponentType<BulkOfferRowSectionProps>;
  /**
   * Bulk offer creation: per-connection override for whether the Review edit
   * modal shows the browsable category tree (`BulkCategoryChooseModal` +
   * category-parameters step) instead of the manual Allegro-category-id
   * input. The default signal (`connection.supportedCapabilities.includes
   * ('CategoryBrowser')`) is a static, manifest-level flag — it can never be
   * true for a `borrows`-taxonomy destination like Erli, whose category
   * browsing is a *dynamic per-connection* toggle
   * (`config.allegroCategoryAccessEnabled`, set via the credentials panel),
   * not a capability the adapter always has. This slot lets the bulk flow
   * reach the same per-connection signal without a `platformType ===` check
   * in the shared bulk components. ORed with the
   * static capability check, never replacing it — a real `CategoryBrowser`
   * adapter (Allegro) keeps working with no contribution needed. Absent ⇒
   * only the static capability decides.
   */
  bulkCategoryBrowsingEnabled?: (connection: Connection) => boolean;
  /**
   * Offer creation: declare the platform's blocker chips + row validator once
   * (#1096), consumed by BOTH the bulk Review step and the single-offer wizard.
   * Resolved via `usePlatform(platformType)`. Absent ⇒ only the host-neutral
   * blockers (price/stock/category) apply.
   */
  offerValidation?: OfferValidationContribution;
  /**
   * Invoicing: render the platform-specific regulatory region of an invoice
   * (#1240). Content-only, resolved via `usePlatform(connection.platformType)`;
   * the host owns the card chrome and gates on the connection's regulatory
   * capability. KSeF (transmits directly) renders UPO + FA(3) + KSeF number;
   * Subiekt (transmits to KSeF natively) renders a read-only KSeF status + PDF
   * link. Reused by the order panel, list rows, and detail page. Absent ⇒ no
   * provider region renders (the neutral shell stands alone). Mirrors the
   * `bulkOfferRowSection` content-only precedent.
   */
  invoiceDetailSection?: ComponentType<InvoiceDetailSectionProps>;
  /**
   * The name of the tax authority a document goes through, for the shared
   * document card's neutral copy ("Sent to {authority}"). Declared by the plugin
   * that owns the authority (KSeF), so shared copy never names it. Absent on
   * every other plugin.
   */
  regulatoryAuthorityName?: string;
  /**
   * One sentence on how THIS provider's invoices reach the authority ("Invoice in
   * inFakt, inFakt sends it to KSeF"), shown in the document card's bench variant.
   * Provider wording is the plugin's own. Absent => the card shows no note.
   */
  documentRouteNote?: string;
  /**
   * What to say while a document waits on this provider when the provider, not an
   * authority, is the one being waited for (eparagony.pl). Absent => the card
   * says it is waiting for the authority.
   */
  documentWaitingNote?: string;
  /**
   * Shipping: the carrier's own facts on the order page's label card (#4326).
   * Resolved via `usePlatform(connection.platformType)`.
   *
   * Content-only: the host owns the card, the heading, the "from {provider}"
   * disclosure and the decision to render it at all; the plugin returns the
   * facts (service, locker, COD, parcel as the carrier names them) and nothing
   * that decides state. It never draws a print, void or replace control, and it
   * never re-reads the shipment's status: the label's state is the shared
   * resolver's answer, so a section that restated it could disagree with the
   * card above it. Absent => the card shows only the neutral facts.
   */
  shipmentDetailsSection?: ComponentType<ShipmentDetailsSectionProps>;
  /**
   * Fiscalization: the integration's own facts on a registered receipt on the
   * order page (#4330). Resolved via `usePlatform(connection.platformType)`.
   *
   * Content-only, on the same terms as `shipmentDetailsSection`: the host owns
   * the card and the disclosure, rendered only for a REGISTERED receipt, and the
   * plugin returns what the provider reports (device, mode, document ids).
   * It states nothing about whether the buyer received the receipt: an
   * artefact's disposition is a hint, not evidence. Absent => the neutral
   * receipt facts stand alone. (The bench's receipt body is the separate
   * `benchReceiptSection`.)
   */
  receiptDetailsSection?: ComponentType<ReceiptDetailsSectionProps>;
  /**
   * Invoicing: render the platform-specific correction flow (#1240, Wave C).
   * Launched from "Issue correction" on an issued invoice; per-provider steps
   * by design. Resolved via `usePlatform(connection.platformType)`. Absent ⇒
   * the correction affordance is hidden for that provider.
   */
  invoiceCorrectionFlow?: ComponentType<InvoiceCorrectionFlowProps>;
  /**
   * Invoicing: per-issue options the operator states about one sale when
   * issuing by hand (DEF-20). Resolved via `usePlatform(connection.platformType)`.
   * Absent means the issue request carries no per-issue options.
   */
  invoiceIssueOptions?: ComponentType<InvoiceIssueOptionsProps>;
  /**
   * Pack bench: the body and actions of a registered fiscal receipt's card
   * (#3647). Resolved via `usePlatform(document.platformType)`. Absent means the
   * host's neutral default by artefact medium.
   */
  benchReceiptSection?: ComponentType<BenchReceiptSectionProps>;
}

/**
 * The unified plugin shape (#702).
 *
 * Invariant: a plugin contributing platform-side affordances must set both
 * `platformType` (top-level discriminator) and `platform` (the bag). A
 * build-only plugin omits both. The registry barrel asserts this at module
 * load via `assertUniquePluginInvariants`.
 */
export interface OpenLinkerPlugin {
  /** Stable id, kebab-case. Must be unique across the registry. */
  id: string;
  /**
   * Stable key matching `connection.platformType`. Required iff `platform`
   * is set; null otherwise. The runtime context lookup keys on this value.
   */
  platformType?: string;
  /** Build-time contributions. Folded by the host at module load. */
  build?: BuildContribution;
  /** Platform-side contributions. Resolved at render time via context. */
  platform?: PlatformContribution;
  /**
   * The plugin's own translation namespace, from `definePluginMessages`
   * (ADR-081). Referencing it here keeps the namespace registered at module
   * load, before the host loads the operator's language.
   */
  messages?: { readonly namespace: string };
}

/**
 * Flattened platform view returned by `usePlatform(target)` / `usePlatforms()`.
 * Preserves the field-access shape the original `PlatformPlugin` contract
 * exposed — call sites read `platform.displayName`, `platform.setupCard`,
 * `platform.platformType` etc. directly without a `.platform.` chain.
 */
export type Platform = { platformType: string } & PlatformContribution;
