import { z } from 'zod';
import type { BuyerDataOverride } from '../../buyer-data';
import type {
  ConnectionConfigContribution,
  PluginEditConnectionFields,
} from '../../../shared/plugins';
import type { UpdateConnectionInput } from '../api/connections.types';
import { POLISH_VOIVODESHIP_VALUES } from '../types/polish-voivodeship.types';
import { INVOICE_TRIGGER_MODEL_VALUES } from '../types/invoice-trigger-model.types';
import { writeTriggerModelForKind } from '../lib/resolve-trigger-model-for-kind';
import { CatalogueModeValues, type CatalogueMode } from '../lib/catalogue-mode';
import { schemaMessage } from '../lib/schema-message';
import {
  SHIPPING_CONFIG_KEY,
  TRACKING_NOTICE_MOMENT_CONFIG_KEY,
  TrackingNoticeMomentValues,
  type TrackingNoticeMoment,
} from '../lib/shipping-notice-moment';

const msg = schemaMessage('editConnectionSchema');

/**
 * Connection-level seller-defaults schema (#430 / #445). Each sub-field is
 * optional at the FE level so the operator can save incremental progress
 * (e.g. fill location now, return for safety info later); the BE DTO
 * validator at `apps/api/src/integrations/application/dto/allegro-connection-config.dto.ts`
 * is the strict gate.
 *
 * `safetyInformation` is a discriminated union — when `type` is `TEXT`,
 * `description` becomes required server-side (1–5000 chars per Allegro).
 * `ATTACHMENTS` carries `attachments[].id`; the FE upload UI for that
 * variant is out of scope for #445 — operators can still target it via
 * the JSON view if they have pre-uploaded attachment ids.
 */
const allegroSellerLocationSchema = z.object({
  countryCode: z.literal('PL').optional(),
  province: z.union([z.enum(POLISH_VOIVODESHIP_VALUES), z.literal('')]).optional(),
  city: z.string().trim().max(200).optional(),
  postCode: z
    .union([
      z.string().regex(/^\d{2}-\d{3}$/, msg('postcodeFormat')),
      z.literal(''),
    ])
    .optional(),
});

// FE schema is permissive (optional everywhere) so the operator can save
// incremental progress. The BE DTO is the strict gate — see #445. The one
// cross-field check added for #449 surfaces a clear error when the operator
// has actively selected ATTACHMENTS but hasn't uploaded any file yet — the
// BE DTO would reject this anyway, but catching it client-side gives a
// targeted error next to the file-upload field rather than a generic
// 400. We deliberately don't migrate to `z.discriminatedUnion` here because
// it would force `attachments` to be required up-front and break the
// incremental-progress contract.
const allegroSafetyInformationSchema = z
  .object({
    type: z.enum(['NO_SAFETY_INFORMATION', 'TEXT', 'ATTACHMENTS']).optional(),
    description: z.string().trim().max(5000).optional(),
    attachments: z
      .array(z.object({ id: z.string().trim().min(1) }))
      .max(20)
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'ATTACHMENTS' && (!val.attachments || val.attachments.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attachments'],
        message: msg('attachmentRequired').error(),
      });
    }
  });

const allegroSellerDefaultsSchema = z.object({
  location: allegroSellerLocationSchema.optional(),
  responsibleProducerId: z.string().trim().optional(),
  safetyInformation: allegroSafetyInformationSchema.optional(),
});

export type AllegroSellerDefaultsFormValues = z.input<typeof allegroSellerDefaultsSchema>;

/**
 * InPost sender-address structured schema (#771). Mirrors the shipped backend
 * config DTO (`libs/integrations/inpost/.../inpost-connection-config.dto.ts`):
 * `senderAddress: { name?, email, phone, address: { street, buildingNumber,
 * city, postCode (NN-NNN), countryCode (ISO2) } }`. Every sub-field is optional
 * at the FE level so the operator can save incremental progress; the BE DTO is
 * the strict gate (email/phone/address required). Format IS enforced
 * client-side when a value is present (email shape, PL postcode, ISO2 country)
 * for fast, targeted feedback. Modelled on the `sellerDefaults` whole-object
 * pattern: a nested `inpostSenderAddress` object on the form that the merge
 * helper prunes into `config.senderAddress`.
 */
const inpostAddressSchema = z.object({
  street: z.string().trim().max(200).optional(),
  buildingNumber: z.string().trim().max(50).optional(),
  city: z.string().trim().max(200).optional(),
  postCode: z
    .union([
      z.string().regex(/^\d{2}-\d{3}$/, msg('postcodeFormat')),
      z.literal(''),
    ])
    .optional(),
  // Coerce to uppercase before the ISO2 check so a lowercase `pl` is accepted
  // and normalized — parity with the setup wizard's countryCode transform
  // (`inpost-setup.schema.ts`). `z.literal('')` is listed first so an empty
  // value short-circuits before the transform (an uppercased '' would fail the regex).
  countryCode: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .transform((v) => v.toUpperCase())
        .pipe(z.string().regex(/^[A-Z]{2}$/, msg('countryCode'))),
    ])
    .optional(),
});

const inpostSenderAddressSchema = z.object({
  // Allegro Delivery only; InPost never sets it, so its saves are unchanged.
  company: z.string().trim().max(200).optional(),
  name: z.string().trim().max(200).optional(),
  email: z.union([z.string().trim().email(msg('emailInvalid')), z.literal('')]).optional(),
  phone: z.string().trim().max(30).optional(),
  address: inpostAddressSchema.optional(),
});

export type InpostSenderAddressFormValues = z.input<typeof inpostSenderAddressSchema>;

/**
 * Per-connection outbound rate limit (#1810) — platform-neutral, rendered
 * for every connection. Bounds mirror the server-side check in
 * `ConnectionService.validateRateLimitConfig` (1-6000 / 1-64) so an
 * out-of-range value is caught client-side before the round-trip; empty
 * string is the unset sentinel for each independently-optional knob.
 */
const rateLimitFormSchema = z.object({
  requestsPerMinute: z
    .union([
      z
        .string()
        .regex(/^[1-9]\d*$/, msg('positiveWholeNumber'))
        .refine((v) => Number(v) <= 6000, msg('atMost6000')),
      z.literal(''),
    ])
    .optional(),
  maxConcurrent: z
    .union([
      z
        .string()
        .regex(/^[1-9]\d*$/, msg('positiveWholeNumber'))
        .refine((v) => Number(v) <= 64, msg('atMost64')),
      z.literal(''),
    ])
    .optional(),
});

/**
 * Per-connection stock publish policy (#2610) - platform-neutral, rendered for
 * every connection. Two independent whole-number knobs on `config`:
 * `stockSafetyBuffer` (#1844) holds units back, `stockZeroThreshold` publishes
 * `0` below a floor. Empty string is the unset sentinel; a typed `0` is a real,
 * persisted value meaning "no reserve" / "no floor" and must survive a
 * round-trip as `0`, never collapse into unset.
 */
const stockPolicyFormSchema = z.object({
  safetyBuffer: z
    .union([
      z
        .string()
        .regex(/^\d+$/, msg('wholeNumberOrZero'))
        .refine((v) => Number(v) <= 100000, msg('atMost100000')),
      z.literal(''),
    ])
    .optional(),
  zeroThreshold: z
    .union([
      z
        .string()
        .regex(/^\d+$/, msg('wholeNumberOrZero'))
        .refine((v) => Number(v) <= 100000, msg('atMost100000')),
      z.literal(''),
    ])
    .optional(),
});

/**
 * Per-connection pricing rule (#2610) - platform-neutral. Mirrors `PricingRule`
 * (`@openlinker/core/identifier-mapping`) as form-input strings.
 *
 * The `margin` guard is the reason this is a `superRefine` and not two plain
 * fields: the server degrades a margin of 100% or more back to the catalogue
 * price, so an operator who typed 120 would save happily and then quietly
 * publish an unchanged price. Refusing it here is where they find out while
 * they can still fix it.
 *
 * It is not the only place. The same bound is enforced server-side on the
 * neutral config keys, which is what covers the raw JSON editor on this very
 * form and every non-browser caller.
 */
/**
 * Per-connection stock-location override (#3206/#3207) - platform-neutral,
 * flat string field. An operator ASSERTION ("all of this connection's
 * currently un-located stock physically lives here"), not a detected fact -
 * the server (`ConnectionService.validateStockLocationOverride`) is the only
 * place the location id is actually checked for existence/active status, so
 * this schema stays a plain non-empty-string check and lets the 400 surface
 * as a field-level error on submit (see `EditConnectionForm.onSubmit`).
 */
const stockLocationOverrideFormSchema = z
  .union([z.string().trim().min(1), z.literal('')])
  .optional();

const pricingRuleFormSchema = z
  .object({
    type: z
      .union([z.enum(['passthrough', 'markup', 'margin']), z.literal('')])
      .optional(),
    percent: z
      .union([
        // Any decimal precision the backend accepts. A tighter rule rejected a
        // value already stored on the connection, which blocked every save on
        // the page until the operator fixed a field they never set.
        z.string().regex(/^\d+(\.\d+)?$/, msg('numberOrZero')),
        z.literal(''),
      ])
      .optional(),
    rounding: z
      .union([z.enum(['none', 'nearestWhole', 'endingIn99']), z.literal('')])
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type !== 'markup' && value.type !== 'margin') {
      return;
    }
    if (!value.percent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['percent'],
        message: msg('percentRequired').error(),
      });
      return;
    }
    if (value.type === 'margin' && Number(value.percent) >= 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['percent'],
        message: msg('marginTooHigh').error(),
      });
    }
  });

export const editConnectionSchema = z
  .object({
    name: z.string().trim().min(1, msg('nameRequired')),
    baseUrl: z.string().trim().optional(),
    // WooCommerce-only structured field surfacing `config.siteUrl` — the key
    // the WooCommerce backend config DTO validates (#975). Mirrors the setup
    // wizard's https-only rule (Basic Auth credentials must not travel in
    // cleartext); empty string stays allowed (delete-on-empty merge semantics).
    siteUrl: z
      .union([
        z
          .url(msg('siteUrlInvalid'))
          .refine((value) => value.startsWith('https://'), msg('siteUrlHttps')),
        z.literal(''),
      ])
      .optional(),
    shopId: z.string().trim().optional(),
    // Optional override for the split-host case (webservice host ≠ public storefront).
    // Accepts a validated URL or an empty string (to unset). See #271 / #283.
    storefrontBaseUrl: z
      .union([
        z
          .url(msg('storefrontUrlInvalid'))
          .refine(
            (value) => value.startsWith('http://') || value.startsWith('https://'),
            msg('storefrontUrlProtocol'),
          ),
        z.literal(''),
      ])
      .optional(),
    // OL's URL from PrestaShop's perspective — used by the webhook auto-install
    // flow (#168). FE pre-fills this with the API address the web app calls on
    // first render when empty so most operators don't have to think about it; dev
    // override is `http://host.docker.internal:3000`.
    openlinkerCallbackBaseUrl: z
      .union([
        z
          .url(msg('callbackUrlInvalid'))
          .refine(
            (value) => value.startsWith('http://') || value.startsWith('https://'),
            msg('callbackUrlProtocol'),
          ),
        z.literal(''),
      ])
      .optional(),
    // Erli-only structured field surfacing `config.callbackBaseUrl` — the
    // key `ErliWebhookProvisioningAdapter` reads (distinct from PrestaShop's
    // `openlinkerCallbackBaseUrl`; the two integrations chose different wire
    // key names before this field existed on the FE, so both are kept
    // verbatim rather than unified). FE pre-fills from the web app's API address
    // via `getCallbackUrlDefault`, same convenience as PrestaShop's field.
    callbackBaseUrl: z
      .union([
        z
          .url(msg('callbackUrlInvalid'))
          .refine(
            (value) => value.startsWith('http://') || value.startsWith('https://'),
            msg('callbackUrlProtocol'),
          ),
        z.literal(''),
      ])
      .optional(),
    masterCatalogConnectionId: z
      .union([z.string().uuid(msg('productCatalogInvalid')), z.literal('')])
      .optional(),
    // #4281: `config.catalogueMode` (#4280). Defaults to `linked`, which is what a
    // missing key means, so the form never reports a spurious change.
    catalogueMode: z.enum(CatalogueModeValues).optional(),
    // PrestaShop-only structured field surfacing `config.defaultCarrierId`
    // (#517). Stored as a string on the form so the same `<Select>`
    // primitive can serve both this field and the per-method mapping
    // dropdown (which uses string `id_reference` values). `mergeStructuredIntoConfig`
    // coerces to an integer at submit; non-integer/zero/negative input is
    // refused with a Zod refine.
    defaultCarrierId: z
      .union([
        z
          .string()
          .refine((v) => v === '' || /^[1-9]\d*$/.test(v.trim()), msg('defaultCarrierInvalid')),
        z.literal(''),
      ])
      .optional(),
    // WooCommerce-only structured field surfacing `config.inventory.unmanagedStockQuantity`
    // (#969 §7.3). Quantity reported for products with stock management disabled but
    // `stock_status=instock`. String on the form (same shape as defaultCarrierId);
    // `mergeStructuredIntoConfig` coerces to an integer nested under `inventory` at
    // submit. Empty clears the override so the adapter default (1000) applies.
    unmanagedStockQuantity: z
      .union([
        z
          .string()
          .refine((v) => v === '' || /^[1-9]\d*$/.test(v.trim()), msg('unmanagedStockInvalid')),
        z.literal(''),
      ])
      .optional(),
    // PS-only structured field for the installed InPost PS module type (#767/#1155).
    // Controls whether OL reads the paczkomat locker code from address2 on order
    // ingestion. '' (empty string, select sentinel) = clear the key; 'official_inpost' = enabled.
    inpostPsModuleType: z.union([z.literal('official_inpost'), z.literal('')]).optional(),
    configText: z
      .string()
      .trim()
      .min(2, msg('configRequired'))
      .refine((value) => {
        try {
          JSON.parse(value);
          return true;
        } catch {
          return false;
        }
      }, msg('configInvalid')),
    adapterKey: z.string().trim().optional(),
    // #430 — Allegro-only structured fields. Always optional at the form
    // level; the BE DTO validates strict shape on PATCH.
    sellerDefaults: allegroSellerDefaultsSchema.optional(),
    // #759 — Subiekt-only structured fields.
    // Bridge URL → flat `config.subiektBridgeUrl`. URL-or-empty (empty unsets,
    // delete-on-empty merge). Mirrors `storefrontBaseUrl` (http/https allowed).
    subiektBridgeUrl: z
      .union([
        z
          .url(msg('bridgeUrlInvalid'))
          .refine(
            (value) => value.startsWith('http://') || value.startsWith('https://'),
            msg('bridgeUrlProtocol'),
          ),
        z.literal(''),
      ])
      .optional(),
    // Invoice trigger model → NESTED `config.invoicing.triggerModel` (NOT flat).
    // Empty allowed for unset. The 4 values mirror the live BE reader
    // `getInvoiceTriggerModel` (see `types/invoice-trigger-model.types.ts`).
    subiektTriggerModel: z.union([z.enum(INVOICE_TRIGGER_MODEL_VALUES), z.literal('')]).optional(),
    // Capability toggles → whole-object `config.capabilities.<key> = boolean`.
    subiektCapabilities: z.record(z.string(), z.boolean()).optional(),
    // Infakt-only structured field surfacing `config.defaultPaymentMethod`
    // (#1303). Empty allowed for unset — the adapter falls back to `'cash'`.
    infaktPaymentMethod: z.union([z.enum(['cash', 'transfer']), z.literal('')]).optional(),
    // Infakt-only environment selector surfacing `config.environment` (#2174).
    // Field name is `infakt*`-prefixed to avoid an RHF/Zod SCHEMA-KEY collision
    // with InPost's `inpostEnvironment` below - both intentionally persist to
    // the SAME flat `config.environment` key, which is safe because a
    // `Connection` has exactly one `platformType`, so the InPost and Infakt
    // structured sections never render (or submit) for the same row. The
    // prefix namespaces the two form fields, not the persisted config key.
    // Empty allowed for unset.
    // Like `infaktPaymentMethod` and `infaktBankAccount` above, this field is
    // declared host-side rather than contributed through the plugin
    // `connectionConfig` seam (#1330) - the third inFakt field still awaiting
    // that migration.
    infaktEnvironment: z.union([z.enum(['sandbox', 'production']), z.literal('')]).optional(),
    // Infakt-only bank-account snapshot surfacing `config.bankAccount`
    // (#1303 follow-up). Whole-object field (like `sellerDefaults`) — the
    // structured section fetches the live list and writes the whole object
    // in one shot, never a sub-field at a time.
    infaktBankAccount: z
      .object({ id: z.string(), accountNumber: z.string(), bankName: z.string() })
      .nullable()
      .optional(),
    // InPost-only structured fields (#771). `inpostEnvironment` → flat
    // `config.environment`, `inpostOrganizationId` → flat `config.organizationId`,
    // `inpostSenderAddress` → whole-object `config.senderAddress`. Field names are
    // `inpost*`-prefixed to avoid colliding with DPD's `environment` / other
    // platforms' flat keys; the merge clauses map them to the real config keys.
    // All optional at the FE level for incremental save; the BE DTO is the gate.
    inpostEnvironment: z.union([z.enum(['sandbox', 'production']), z.literal('')]).optional(),
    inpostOrganizationId: z.string().trim().optional(),
    inpostSenderAddress: inpostSenderAddressSchema.optional(),
    // Per-connection outbound rate limit (#1810) — platform-neutral, every connection.
    rateLimit: rateLimitFormSchema.optional(),
    // Per-connection stock publish policy + pricing rule (#2610) — platform-neutral.
    stockPolicy: stockPolicyFormSchema.optional(),
    pricingRule: pricingRuleFormSchema.optional(),
    // Per-connection stock-location override (#3206/#3207) — platform-neutral.
    stockLocationOverride: stockLocationOverrideFormSchema,
    /** ISO 4217 code, or empty for "ask the channel" (#3152). */
    channelCurrency: z.string().optional(),
    // Per-connection "this system packs and ships orders itself" flag (#2118) — platform-neutral.
    fulfilmentOwnedByDestination: z.boolean().nullable().optional(),
    // Read refunds made in the channel (#4767) - `null` leaves the adapter default.
    refundObservation: z.boolean().nullable().optional(),
    documentEmailToBuyer: z.boolean().nullable().optional(),
    // "When the buyer pays later" (#3963) — platform-neutral.
    paymentWriteback: z
      .object({ mode: z.enum(['mark-paid', 'leave']), paidStateId: z.string() })
      .optional(),
    // When a sales channel gets the tracking number (#4465).
    trackingNoticeMoment: z.enum(TrackingNoticeMomentValues).optional(),
    // Per-connection buyer data rules (#4289) - `null` inherits the general rules.
    buyerDataRetention: z.custom<BuyerDataOverride | null>().optional(),
  });

/**
 * Form value types are widened with `PluginEditConnectionFields` (#1330) — the
 * declaration-merging seam plugins populate with the field names their
 * `ConnectionConfigContribution.schemaShape` adds. All merged fields are
 * optional, so base-only usage (and every non-contributing platform) is
 * unaffected.
 */
export type EditConnectionFormValues = z.input<typeof editConnectionSchema> &
  Partial<PluginEditConnectionFields>;
export type EditConnectionFormSubmission = z.output<typeof editConnectionSchema> &
  Partial<PluginEditConnectionFields>;

/**
 * Compose the edit-connection resolver schema for one connection (#1330). The
 * shared base carries the platform-neutral fields plus the not-yet-migrated
 * inline platform fields; a platform's `ConnectionConfigContribution` (resolved
 * via `usePlatform(connection.platformType)`) extends it with that platform's
 * own field fragment and optional cross-field `superRefine` checks. Only the
 * edited connection's platform matters at edit time, so composition happens at
 * render time — never from a `features → plugins` import.
 */
export function buildEditConnectionSchema(
  contribution?: ConnectionConfigContribution,
): z.ZodType<EditConnectionFormSubmission, EditConnectionFormValues> {
  // `schemaShape` is keyed by `keyof PluginEditConnectionFields` (a mapped
  // type whose values may read as `| undefined`), so it needs a structural
  // cast to the `ZodRawShape` that `.extend()` accepts - key/field agreement
  // is already compiler-enforced at the contribution literal.
  const objectSchema = contribution
    ? editConnectionSchema.extend(contribution.schemaShape as z.ZodRawShape)
    : editConnectionSchema;
  const refine = contribution?.superRefine;
  const composed = refine ? objectSchema.superRefine((values, ctx) => refine(values, ctx)) : objectSchema;
  // The extended shape is opaque to the static base types; the contribution's
  // declaration-merged fields make the runtime and static views agree.
  return composed as unknown as z.ZodType<EditConnectionFormSubmission, EditConnectionFormValues>;
}

export function toUpdateConnectionInput(values: EditConnectionFormSubmission): UpdateConnectionInput {
  return {
    name: values.name,
    adapterKey: values.adapterKey ? values.adapterKey : undefined,
    config: JSON.parse(values.configText) as Record<string, unknown>,
  };
}

/**
 * Structured patch merged into the raw config JSON. Declared as a type alias
 * (not an interface) so it carries an implicit index signature — plugin
 * sections sync their own field names through the same
 * `mergeStructuredIntoConfig` path, and their patches flow through to the
 * platform's `ConnectionConfigContribution.applyToConfig` (#1330).
 */
export type StructuredConfigPatch = {
  baseUrl?: string;
  /** WooCommerce store root URL — `config.siteUrl` (#975). */
  siteUrl?: string;
  shopId?: string;
  storefrontBaseUrl?: string;
  openlinkerCallbackBaseUrl?: string;
  /** Erli webhook callback URL — `config.callbackBaseUrl` (#1454 follow-up). */
  callbackBaseUrl?: string;
  masterCatalogConnectionId?: string;
  /** `config.catalogueMode` (#4281). `linked` is written as an explicit `null`. */
  catalogueMode?: CatalogueMode;
  /**
   * PrestaShop fallback carrier id (#517). Empty string clears the key;
   * a non-empty value is coerced to a positive integer. Values that fail
   * coercion are filtered out by the Zod refine on the schema, so by the
   * time `mergeStructuredIntoConfig` sees the value it's already either
   * `""` or a valid digit-only string.
   */
  defaultCarrierId?: string;
  /**
   * WooCommerce unmanaged-stock cap — `config.inventory.unmanagedStockQuantity`
   * (#969 §7.3). Empty string clears the key (and drops an emptied `inventory`
   * object); a non-empty value is coerced to a positive integer. Sibling keys
   * under `inventory` are preserved.
   */
  unmanagedStockQuantity?: string;
  /**
   * PS-only: which InPost PS module is installed (#767/#1155). Empty string is the
   * select sentinel — clears the key from config (no locker-code read);
   * 'official_inpost' enables address2 read.
   */
  inpostPsModuleType?: 'official_inpost' | '';
  /**
   * #430 — Allegro seller defaults. The merge helper writes a fully
   * resolved object into `config.sellerDefaults` whenever `sellerDefaults`
   * is supplied; pass `null` to clear the key entirely (operator opting
   * out — rare). Partial updates are not supported here intentionally,
   * because the BE DTO requires the full nested shape on save.
   */
  sellerDefaults?: AllegroSellerDefaultsFormValues | null;
  /**
   * #759 — Subiekt bridge URL → flat `config.subiektBridgeUrl`. Empty string
   * clears the key (delete-on-empty), mirroring `storefrontBaseUrl`.
   */
  subiektBridgeUrl?: string;
  /**
   * #759 / #3582 — Subiekt invoice trigger model → kind-scoped
   * `config.salesDocument.triggerModels.invoice` (the legacy
   * `config.invoicing.triggerModel` is removed on write). Empty string clears
   * the entry and drops emptied objects; sibling keys are preserved.
   */
  subiektTriggerModel?: string;
  /**
   * #759 — Subiekt capability toggles → whole-object `config.capabilities`
   * (`Record<string, boolean>`). An empty/undefined record drops the key.
   * Mirrors the `sellerDefaults` whole-object seam.
   */
  subiektCapabilities?: Record<string, boolean>;
  /**
   * Infakt default payment method — `config.defaultPaymentMethod` (#1303).
   * Empty string clears the key (adapter falls back to `'cash'`).
   */
  infaktPaymentMethod?: string;
  /**
   * Infakt environment — `config.environment` (#2174). Empty string clears
   * the key (adapter falls back to production). Mirrors `inpostEnvironment`.
   */
  infaktEnvironment?: 'sandbox' | 'production' | '';
  /**
   * Infakt bank-account snapshot — `config.bankAccount` (#1303 follow-up).
   * Whole-object field, like `sellerDefaults`/`inpostSenderAddress`. `null`
   * (or absent) clears the key.
   */
  infaktBankAccount?: { id: string; accountNumber: string; bankName: string } | null;
  /** InPost environment → flat `config.environment` (#771). Empty string clears the key. */
  inpostEnvironment?: 'sandbox' | 'production' | '';
  /** InPost organization id → flat `config.organizationId` (#771). Empty clears. */
  inpostOrganizationId?: string;
  /**
   * InPost sender address → whole-object `config.senderAddress` (#771). The
   * merge helper writes a pruned object whenever a value is supplied (mirrors
   * the `sellerDefaults` whole-object seam); pass `null` to clear the key, and
   * an all-empty pruned object also drops the key (delete-on-empty).
   */
  inpostSenderAddress?: InpostSenderAddressFormValues | null;
  /**
   * Per-connection outbound rate limit — whole-object `config.rateLimit`
   * (#1810). Platform-neutral, rendered for every connection regardless of
   * `platformType` (unlike every other field in this type, which is
   * platform-specific). Each knob is a digit-string field (empty clears,
   * mirrors `unmanagedStockQuantity`/`defaultCarrierId`); an all-empty result
   * persists an EXPLICIT `config.rateLimit: null` rather than deleting the
   * key (#2016) — see `mergeStructuredIntoConfig`'s rateLimit clause for why.
   */
  rateLimit?: RateLimitFormValues | null;
  /**
   * Per-connection stock publish policy — the two flat config keys
   * `stockSafetyBuffer` (#1844) and `stockZeroThreshold` (#2610).
   * Platform-neutral, rendered for every connection. Each knob is a
   * digit-string field where `''` clears the key and `'0'` persists a real
   * `0`; a cleared knob writes an EXPLICIT `null` rather than deleting the
   * key, for the same shallow-spread reason as `rateLimit` (#2016).
   */
  stockPolicy?: StockPolicyFormValues | null;
  /**
   * Per-connection pricing rule — whole-object `config.pricingRule`
   * (#2610). Platform-neutral. An empty `type` writes an explicit `null`
   * (see `rateLimit` for why not a delete).
   */
  pricingRule?: PricingRuleFormValues | null;
  /**
   * Per-connection stock-location override — flat `config.stockLocationOverride`
   * (#3206/#3207). Platform-neutral. An empty selection writes an EXPLICIT
   * `null` rather than deleting the key (see `rateLimit` for why not a delete).
   */
  stockLocationOverride?: string | null;
  /** Flat `config.currency`; empty writes an explicit `null` (#3152). */
  channelCurrency?: string;
  /**
   * Per-connection display flag — flat `config.fulfilmentOwnedByDestination`
   * (#2118). Platform-neutral. Written as an explicit boolean, never deleted:
   * `false` is the same "off" statement an absent key makes, and writing it
   * keeps the shallow-spread merge honest (see `rateLimit`).
   */
  fulfilmentOwnedByDestination?: boolean | null;
  /**
   * Read refunds made in the channel (#4767) - flat `config.refundObservation`.
   * Written as an explicit boolean once the operator changes it; `null` (the
   * value read for a connection with no choice) leaves the key as it is.
   */
  refundObservation?: boolean | null;
  /**
   * Email the sales document to the buyer when the channel cannot hold it
   * (#4768) - flat `config.documentEmailToBuyer`. `null` ("Automatic") is
   * written too, so the operator can hand the choice back to the channel.
   */
  documentEmailToBuyer?: boolean | null;
  /**
   * "When the buyer pays later" (#3963) — flat `config.paymentWriteback`.
   * Platform-neutral. `paidStateId: ''` is written as `null` (the shop's own
   * default paid state).
   */
  paymentWriteback?: { mode: 'mark-paid' | 'leave'; paidStateId: string };
  /**
   * When a sales channel gets the tracking number (#4465) — nested
   * `config.shipping.trackingNoticeMoment`. Written as an explicit value; other
   * keys in the `shipping` namespace are kept.
   */
  trackingNoticeMoment?: TrackingNoticeMoment;
  /**
   * Per-connection buyer data rules (#4289) - flat `config.buyerDataRetention`.
   * `null` inherits the general rules and is written as an explicit `null`, never
   * a deleted key (see `rateLimit`).
   */
  buyerDataRetention?: BuyerDataOverride | null;
};

/**
 * Mirrors the two flat stock config keys as FE form-input strings.
 * `''` = unset, `'0'` = an explicit zero. The two are different states and the
 * form must not conflate them.
 */
export interface StockPolicyFormValues {
  safetyBuffer?: string;
  zeroThreshold?: string;
}

/**
 * Mirrors `PricingRule` (`@openlinker/core/identifier-mapping`) as FE
 * form-input strings. `''` type = no rule (catalogue price passes through).
 */
export interface PricingRuleFormValues {
  type?: '' | 'passthrough' | 'markup' | 'margin';
  percent?: string;
  rounding?: '' | 'none' | 'nearestWhole' | 'endingIn99';
}

/**
 * Mirrors `ConnectionRateLimit` (`@openlinker/core/identifier-mapping`) but
 * as FE form-input strings (empty = unset), like every other numeric field
 * in this schema — coerced to a number in `mergeStructuredIntoConfig`.
 */
export interface RateLimitFormValues {
  requestsPerMinute?: string;
  maxConcurrent?: string;
}

/**
 * The patch shape `mergeStructuredIntoConfig` accepts: the host's own
 * structured keys plus any plugin-contributed field names (#1330,
 * declaration-merged into `PluginEditConnectionFields`) — those ride through
 * to the platform contribution's `applyToConfig`.
 */
export type EditConnectionStructuredPatch = StructuredConfigPatch &
  Partial<PluginEditConnectionFields>;

/** Config key a platform stores its OpenLinker callback URL under. */
export type CallbackUrlConfigKey = 'openlinkerCallbackBaseUrl' | 'callbackBaseUrl';

/**
 * #4451 - the edit form pre-fills the callback URL field with the platform's
 * default when the connection has none, but submit sends `configText`, not the
 * field. Without this, a pre-filled value the operator never touched is shown as
 * if it were set and silently dropped on save. Seeding the same value into the
 * JSON at hydration makes what the field shows and what Save sends agree.
 */
export function seedCallbackUrlDefault(
  config: Record<string, unknown>,
  key: CallbackUrlConfigKey,
  fallback: string | undefined,
): Record<string, unknown> {
  const current = config[key];
  if (typeof current === 'string' && current.length > 0) return config;
  if (!fallback) return config;
  return mergeStructuredIntoConfig(config, { [key]: fallback });
}

/**
 * Merge structured inputs into a raw config object. Preserves unknown keys so
 * operators can still drop in custom config fields via the JSON view without
 * losing them when the structured form re-serializes.
 *
 * When the edited connection's platform ships a
 * `ConnectionConfigContribution` (#1330), its `applyToConfig` runs as the
 * final pass so plugin-owned fields on the patch are assembled by the plugin,
 * with the same partial-patch semantics (untouched siblings preserved).
 */
export function mergeStructuredIntoConfig(
  base: Record<string, unknown>,
  structured: EditConnectionStructuredPatch,
  contribution?: ConnectionConfigContribution,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...base };
  if (structured.baseUrl !== undefined) {
    if (structured.baseUrl.length === 0) {
      delete next.baseUrl;
    } else {
      next.baseUrl = structured.baseUrl;
    }
  }
  if (structured.siteUrl !== undefined) {
    if (structured.siteUrl.length === 0) {
      delete next.siteUrl;
    } else {
      next.siteUrl = structured.siteUrl;
    }
  }
  if (structured.unmanagedStockQuantity !== undefined) {
    // Nested under `config.inventory` — preserve sibling inventory keys, and
    // drop the `inventory` object entirely when clearing leaves it empty.
    const inventory: Record<string, unknown> =
      typeof next.inventory === 'object' && next.inventory !== null
        ? { ...(next.inventory as Record<string, unknown>) }
        : {};
    if (structured.unmanagedStockQuantity.length === 0) {
      delete inventory.unmanagedStockQuantity;
    } else {
      // Schema's Zod refine guarantees this is a positive-integer string.
      inventory.unmanagedStockQuantity = Number.parseInt(structured.unmanagedStockQuantity, 10);
    }
    if (Object.keys(inventory).length === 0) {
      delete next.inventory;
    } else {
      next.inventory = inventory;
    }
  }
  if (structured.shopId !== undefined) {
    if (structured.shopId.length === 0) {
      delete next.shopId;
    } else {
      next.shopId = structured.shopId;
    }
  }
  if (structured.storefrontBaseUrl !== undefined) {
    if (structured.storefrontBaseUrl.length === 0) {
      delete next.storefrontBaseUrl;
    } else {
      next.storefrontBaseUrl = structured.storefrontBaseUrl;
    }
  }
  if (structured.openlinkerCallbackBaseUrl !== undefined) {
    if (structured.openlinkerCallbackBaseUrl.length === 0) {
      delete next.openlinkerCallbackBaseUrl;
    } else {
      next.openlinkerCallbackBaseUrl = structured.openlinkerCallbackBaseUrl;
    }
  }
  if (structured.callbackBaseUrl !== undefined) {
    if (structured.callbackBaseUrl.length === 0) {
      delete next.callbackBaseUrl;
    } else {
      next.callbackBaseUrl = structured.callbackBaseUrl;
    }
  }
  // Unlike baseUrl/shopId, masterCatalogConnectionId uses `""` as an explicit
  // opt-out signal (see offer-mapping-sync.service.ts:278 — `""` disables
  // barcode linking, absent key falls back to auto-resolve). So we persist the
  // value verbatim instead of deleting on empty.
  if (structured.masterCatalogConnectionId !== undefined) {
    next.masterCatalogConnectionId = structured.masterCatalogConnectionId;
  }
  // #4281: the default is written as an explicit `null`, never by deleting the
  // key (#2016). The submit merge is a shallow spread over the freshly fetched
  // config, so a deleted key would let a stale `'none'` survive; every reader
  // (core `readCatalogueMode`, the service validator) treats `null` as absent.
  if (structured.catalogueMode !== undefined) {
    next.catalogueMode = structured.catalogueMode === 'none' ? 'none' : null;
  }
  if (structured.defaultCarrierId !== undefined) {
    if (structured.defaultCarrierId.length === 0) {
      delete next.defaultCarrierId;
    } else {
      // Schema's Zod refine guarantees this is a positive-integer string.
      next.defaultCarrierId = Number.parseInt(structured.defaultCarrierId, 10);
    }
  }
  if (structured.inpostPsModuleType !== undefined) {
    if (structured.inpostPsModuleType === '') {
      delete next.inpostPsModuleType;
    } else {
      next.inpostPsModuleType = structured.inpostPsModuleType;
    }
  }
  if (structured.sellerDefaults !== undefined) {
    if (structured.sellerDefaults === null) {
      delete next.sellerDefaults;
    } else {
      // Drop empty-string sub-fields so the BE DTO sees a clean shape (the
      // FE schema accepts `''` for incremental editing; the BE rejects it).
      next.sellerDefaults = pruneEmptySellerDefaults(structured.sellerDefaults);
    }
  }
  // #759 — Subiekt bridge URL: flat, delete-on-empty (mirrors storefrontBaseUrl).
  if (structured.subiektBridgeUrl !== undefined) {
    if (structured.subiektBridgeUrl.length === 0) {
      delete next.subiektBridgeUrl;
    } else {
      next.subiektBridgeUrl = structured.subiektBridgeUrl;
    }
  }
  // #759 / #3582 — Subiekt invoice trigger model: written to the kind-scoped
  // `config.salesDocument.triggerModels.invoice`, the key the BE gate reads
  // first. A write to the legacy `config.invoicing.triggerModel` would be
  // shadowed the moment the sales-documents table set a kind-scoped value, so
  // the form would report "saved" while nothing changed. The legacy key is
  // dropped here too: Subiekt issues only invoices, so it was the invoice
  // fallback and nothing else, and leaving it would make clearing the field
  // fall back to the old value instead of to `manual`. Sibling `invoicing`
  // keys are preserved; an emptied `invoicing` object is dropped.
  if (structured.subiektTriggerModel !== undefined) {
    const invoicing: Record<string, unknown> =
      typeof next.invoicing === 'object' && next.invoicing !== null
        ? { ...(next.invoicing as Record<string, unknown>) }
        : {};
    delete invoicing.triggerModel;
    if (Object.keys(invoicing).length === 0) {
      delete next.invoicing;
    } else {
      next.invoicing = invoicing;
    }
    const written = writeTriggerModelForKind(next, 'invoice', structured.subiektTriggerModel);
    if (written.salesDocument === undefined) {
      delete next.salesDocument;
    } else {
      next.salesDocument = written.salesDocument;
    }
  }
  // #759 — Subiekt capability toggles: whole-object under `config.capabilities`
  // (clone of the `sellerDefaults` seam). Persist ONLY the enabled (`true`)
  // toggles and drop the key entirely when none are on, so an all-off
  // connection carries no `capabilities` blob — an explicitly-off toggle is
  // absence, not a persisted `{ key: false }` (which a presence-checking BE
  // reader could otherwise misread as enabled).
  if (structured.subiektCapabilities !== undefined) {
    const enabled = Object.fromEntries(
      Object.entries(structured.subiektCapabilities).filter(([, on]) => on === true),
    );
    if (Object.keys(enabled).length === 0) {
      delete next.capabilities;
    } else {
      next.capabilities = enabled;
    }
  }
  // InPost structured fields (#771). `inpostEnvironment`/`inpostOrganizationId`
  // are flat (delete-on-empty); `inpostSenderAddress` is a whole-object pruned
  // into `config.senderAddress` (clone of the `sellerDefaults` seam).
  if (structured.inpostEnvironment !== undefined) {
    if (structured.inpostEnvironment.length === 0) {
      delete next.environment;
    } else {
      next.environment = structured.inpostEnvironment;
    }
  }
  if (structured.inpostOrganizationId !== undefined) {
    if (structured.inpostOrganizationId.length === 0) {
      delete next.organizationId;
    } else {
      next.organizationId = structured.inpostOrganizationId;
    }
  }
  if (structured.inpostSenderAddress !== undefined) {
    if (structured.inpostSenderAddress === null) {
      delete next.senderAddress;
    } else {
      const pruned = pruneEmptyInpostSenderAddress(structured.inpostSenderAddress);
      if (Object.keys(pruned).length === 0) {
        delete next.senderAddress;
      } else {
        next.senderAddress = pruned;
      }
    }
  }
  // Infakt default payment method (#1303) — `config.defaultPaymentMethod`.
  // The form field is named `infaktPaymentMethod` to avoid colliding with a
  // future generic `paymentMethod` field on another platform.
  if (structured.infaktPaymentMethod !== undefined) {
    if (structured.infaktPaymentMethod.length === 0) {
      delete next.defaultPaymentMethod;
    } else {
      next.defaultPaymentMethod = structured.infaktPaymentMethod;
    }
  }
  // Infakt environment (#2174) — flat `config.environment`, delete-on-empty.
  // Mirrors the InPost `inpostEnvironment` clause above.
  if (structured.infaktEnvironment !== undefined) {
    if (structured.infaktEnvironment.length === 0) {
      delete next.environment;
    } else {
      next.environment = structured.infaktEnvironment;
    }
  }
  // Infakt bank-account snapshot (#1303 follow-up) — `config.bankAccount`.
  // Whole-object field: `null`/absent clears the key, matching the
  // `sellerDefaults`/`inpostSenderAddress` whole-object precedent.
  if (structured.infaktBankAccount !== undefined) {
    if (structured.infaktBankAccount === null) {
      delete next.bankAccount;
    } else {
      next.bankAccount = structured.infaktBankAccount;
    }
  }
  // Outbound rate limit (#1810). Platform-neutral. `null` (or an all-empty
  // result after pruning empty-string knobs) sets `config.rateLimit` to an
  // EXPLICIT `null` (#2016) rather than deleting the key. This matters for
  // the pre-submit merge in `EditConnectionForm.onSubmit`
  // (`{ ...fresh.config, ...input.config }`): a shallow spread can only
  // override a key present on the right side — deleting the key would let a
  // stale, still-configured `rateLimit` from the pre-submit refetch survive
  // an operator's "revert to adapter default / unlimited" edit. Every
  // consumer already treats `null` the same as absent (`validateRateLimitConfig`
  // early-returns on `null`; `RateLimitStatusService` / `HttpTransportFactory`
  // fall through via `?? defaultRateLimit`), so persisting `null` instead of
  // omitting the key changes nothing downstream.
  if (structured.rateLimit !== undefined) {
    if (structured.rateLimit === null) {
      next.rateLimit = null;
    } else {
      const pruned: Record<string, number> = {};
      if (structured.rateLimit.requestsPerMinute) {
        pruned.requestsPerMinute = Number.parseInt(structured.rateLimit.requestsPerMinute, 10);
      }
      if (structured.rateLimit.maxConcurrent) {
        pruned.maxConcurrent = Number.parseInt(structured.rateLimit.maxConcurrent, 10);
      }
      next.rateLimit = Object.keys(pruned).length === 0 ? null : pruned;
    }
  }
  // Stock publish policy (#2610). Platform-neutral, two FLAT keys. A cleared
  // knob writes an EXPLICIT `null` rather than deleting the key - same
  // shallow-spread reason as the rateLimit clause above, and every reader
  // (`readStockSafetyBuffer` / `readStockZeroThreshold`) already treats `null`
  // exactly like absent. A typed `'0'` persists a real `0`, which is a
  // different state from unset and must round-trip as `0`.
  if (structured.stockPolicy !== undefined) {
    if (structured.stockPolicy === null) {
      next.stockSafetyBuffer = null;
      next.stockZeroThreshold = null;
    } else {
      const buffer = structured.stockPolicy.safetyBuffer;
      const threshold = structured.stockPolicy.zeroThreshold;
      next.stockSafetyBuffer =
        buffer === undefined || buffer === '' ? null : Number.parseInt(buffer, 10);
      next.stockZeroThreshold =
        threshold === undefined || threshold === '' ? null : Number.parseInt(threshold, 10);
    }
  }
  // Pricing rule (#2610, widened by #3142 ADR-072 decision 2). An empty
  // `type` means the operator wants the catalogue price untouched, which is
  // an explicit `null` for the DEFAULT rule (see the rateLimit clause for why
  // not a delete). `percent` is omitted for `passthrough` - the core helper
  // ignores it there, and writing a stale percentage into a passthrough rule
  // invites a later misreading.
  //
  // This form edits only the destination-level DEFAULT rule -
  // `structured.pricingRule` never carries `sourceOverrides` (a separate
  // per-source picker, #3149). `base.pricingRule` may already hold the #3142
  // nested `{ default, sourceOverrides }` shape with real overrides in it, so
  // writing the flat legacy shape back unconditionally would SILENTLY DESTROY
  // every per-source override the first time an operator saved an unrelated
  // field on this page. When overrides exist they are preserved by re-nesting
  // the edited default underneath them; only when there is nothing to
  // preserve does this write the flat legacy shape, matching the pre-#3142
  // wire format byte-for-byte for every connection that never used overrides.
  if (structured.pricingRule !== undefined) {
    const existingContainer =
      typeof base.pricingRule === 'object' && base.pricingRule !== null
        ? (base.pricingRule as Record<string, unknown>)
        : null;
    // `readPricingRuleConfig` (core) recognises the nested shape by
    // `'default' in candidate || 'sourceOverrides' in candidate` - a legacy
    // flat rule can never carry either key. Testing only `'default' in
    // existingContainer` here missed a headless `{ sourceOverrides: {...} }`
    // container (no `default` key): `existingSourceOverrides` resolved to
    // `null` even though real overrides were present, so this clause -
    // written specifically to preserve per-source overrides - destroyed them
    // the moment such a connection saved any unrelated field on this page.
    const existingSourceOverrides =
      existingContainer &&
      ('default' in existingContainer || 'sourceOverrides' in existingContainer) &&
      typeof existingContainer.sourceOverrides === 'object' &&
      existingContainer.sourceOverrides !== null &&
      Object.keys(existingContainer.sourceOverrides as Record<string, unknown>).length > 0
        ? (existingContainer.sourceOverrides as Record<string, unknown>)
        : null;

    let defaultRule: Record<string, unknown> | null = null;
    if (structured.pricingRule !== null && structured.pricingRule.type) {
      defaultRule = { type: structured.pricingRule.type };
      if (
        structured.pricingRule.type !== 'passthrough' &&
        structured.pricingRule.percent !== undefined &&
        structured.pricingRule.percent !== ''
      ) {
        defaultRule.percent = Number(structured.pricingRule.percent);
      }
      if (structured.pricingRule.rounding) {
        defaultRule.rounding = structured.pricingRule.rounding;
      }
    }

    next.pricingRule = existingSourceOverrides
      ? { default: defaultRule, sourceOverrides: existingSourceOverrides }
      : defaultRule;
  }
  // Channel currency (#3152): empty means "ask the channel", an explicit `null`.
  if (structured.channelCurrency !== undefined) {
    next.currency = structured.channelCurrency || null;
  }
  // Stock-location override (#3206/#3207). Platform-neutral, one flat key. An
  // empty selection writes an EXPLICIT `null` rather than deleting the key -
  // same shallow-spread reason as rateLimit/stockPolicy above. Trimmed to
  // match `readStockLocationOverride`'s own trim (core), so a value that
  // round-trips through this form never differs from what the core reader
  // sees, and an unrelated save never blanks an already-stored id (the
  // server-side guard only re-validates the id when its trimmed value CHANGES).
  if (structured.stockLocationOverride !== undefined) {
    const trimmed =
      typeof structured.stockLocationOverride === 'string' ? structured.stockLocationOverride.trim() : '';
    next.stockLocationOverride = trimmed.length === 0 ? null : trimmed;
  }
  // "This system packs and ships orders itself" (#2118). One flat boolean; only
  // `true` is a statement, everything else is written as an explicit `false`.
  if (structured.fulfilmentOwnedByDestination !== undefined) {
    next.fulfilmentOwnedByDestination = structured.fulfilmentOwnedByDestination === true;
  }
  // Read refunds made in the channel (#4767). Only a choice is written: `null`
  // means the operator made none, so the adapter default stays in force.
  if (typeof structured.refundObservation === 'boolean') {
    next.refundObservation = structured.refundObservation;
  }
  // Sales document by email (#4768). `null` is "Automatic": the channel decides.
  if (structured.documentEmailToBuyer !== undefined) {
    next.documentEmailToBuyer = structured.documentEmailToBuyer;
  }
  // "When the buyer pays later" (#3963). Written whole, never deleted, so the
  // shallow-spread merge stays honest (see `rateLimit`).
  if (structured.paymentWriteback !== undefined) {
    const stateId = structured.paymentWriteback.paidStateId.trim();
    next.paymentWriteback = {
      mode: structured.paymentWriteback.mode,
      paidStateId: stateId.length === 0 ? null : stateId,
    };
  }
  // When a sales channel gets the tracking number (#4465). The value lives
  // inside the `shipping` namespace, which the shallow spread above would
  // replace whole, so the namespace's other keys are carried over by hand. A
  // namespace that is not a plain object reads as the default in core and is
  // replaced. The default is written explicitly, never deleted (see `rateLimit`).
  if (structured.trackingNoticeMoment !== undefined) {
    const existing = base[SHIPPING_CONFIG_KEY];
    const namespace =
      typeof existing === 'object' && existing !== null && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {};
    next[SHIPPING_CONFIG_KEY] = {
      ...namespace,
      [TRACKING_NOTICE_MOMENT_CONFIG_KEY]: structured.trackingNoticeMoment,
    };
  }
  if (structured.buyerDataRetention !== undefined) {
    next.buyerDataRetention = structured.buyerDataRetention;
  }
  // Platform-owned assembly pass (#1330): plugin field names on the patch are
  // assembled by the platform contribution with the same partial-patch
  // semantics as the host clauses above.
  return contribution ? contribution.applyToConfig(next, structured) : next;
}

function pruneEmptySellerDefaults(
  values: AllegroSellerDefaultsFormValues,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (values.location) {
    const loc: Record<string, unknown> = {};
    if (values.location.countryCode) loc.countryCode = values.location.countryCode;
    if (values.location.province) loc.province = values.location.province;
    if (values.location.city && values.location.city.length > 0) {
      loc.city = values.location.city;
    }
    if (values.location.postCode && values.location.postCode.length > 0) {
      loc.postCode = values.location.postCode;
    }
    if (Object.keys(loc).length > 0) out.location = loc;
  }
  if (values.responsibleProducerId && values.responsibleProducerId.length > 0) {
    out.responsibleProducerId = values.responsibleProducerId;
  }
  if (values.safetyInformation?.type) {
    const safety: Record<string, unknown> = { type: values.safetyInformation.type };
    if (
      values.safetyInformation.type === 'TEXT' &&
      values.safetyInformation.description &&
      values.safetyInformation.description.length > 0
    ) {
      safety.description = values.safetyInformation.description;
    } else if (
      values.safetyInformation.type === 'ATTACHMENTS' &&
      Array.isArray(values.safetyInformation.attachments) &&
      values.safetyInformation.attachments.length > 0
    ) {
      safety.attachments = values.safetyInformation.attachments;
    }
    out.safetyInformation = safety;
  }
  return out;
}

/**
 * Prune empty-string sub-fields out of the InPost sender address so the BE DTO
 * sees a clean nested shape (the FE schema accepts `''` for incremental
 * editing; the BE rejects it). Clone of `pruneEmptySellerDefaults`. The nested
 * `address` object is dropped entirely when none of its fields are set.
 */
function pruneEmptyInpostSenderAddress(
  values: InpostSenderAddressFormValues,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (values.company && values.company.length > 0) out.company = values.company;
  if (values.name && values.name.length > 0) out.name = values.name;
  if (values.email && values.email.length > 0) out.email = values.email;
  if (values.phone && values.phone.length > 0) out.phone = values.phone;
  if (values.address) {
    const addr: Record<string, unknown> = {};
    if (values.address.street && values.address.street.length > 0) {
      addr.street = values.address.street;
    }
    if (values.address.buildingNumber && values.address.buildingNumber.length > 0) {
      addr.buildingNumber = values.address.buildingNumber;
    }
    if (values.address.city && values.address.city.length > 0) addr.city = values.address.city;
    if (values.address.postCode && values.address.postCode.length > 0) {
      addr.postCode = values.address.postCode;
    }
    if (values.address.countryCode && values.address.countryCode.length > 0) {
      addr.countryCode = values.address.countryCode;
    }
    if (Object.keys(addr).length > 0) out.address = addr;
  }
  return out;
}
