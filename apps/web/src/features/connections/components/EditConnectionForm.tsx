import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  interpolate,
  renderRich,
  useMessages,
  usePlural,
  type Messages,
  type PluralFn,
  type ResolvedCopy,
} from '../../../shared/i18n';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { useApiClient } from '../../../app/api/api-client-provider';
import type { Connection } from '../api/connections.types';
import { hasMissingCredentials } from '../api/connections.types';
import { useUpdateConnectionMutation } from '../hooks/use-update-connection-mutation';
import { useTestConnectionMutation } from '../hooks/use-test-connection-mutation';
import { useProductMasterConnections } from '../hooks/use-product-master-connections';
import {
  buildEditConnectionSchema,
  mergeStructuredIntoConfig,
  seedCallbackUrlDefault,
  toUpdateConnectionInput,
  type EditConnectionFormSubmission,
  type EditConnectionFormValues,
  type RateLimitFormValues,
  type PricingRuleFormValues,
  type StockPolicyFormValues,
} from './edit-connection.schema';
import { RateLimitSection } from './rate-limit-section';
import { StockAndPricingSection } from './stock-and-pricing-section';
import { FulfilmentOwnershipSection } from './fulfilment-ownership-section';
import { CatalogueStreamSection } from './catalogue-stream-section';
import { UnmappedAttributesSection } from './unmapped-attributes-section';
import { PaymentWritebackSection } from './payment-writeback-section';
import { ChannelShippingSummarySection } from './channel-shipping-summary-section';
import { ShippingNoticeTimingSection } from './shipping-notice-timing-section';
import { CarrierNoticeSection } from './carrier-notice-section';
import { BuyerDataSection, readBuyerDataSettings } from '../../buyer-data';
import { isShippingNoticeChannel, readTrackingNoticeMoment } from '../lib/shipping-notice-moment';
import { readFulfilmentOwnedByDestination } from '../lib/fulfilment-ownership';
import { readCatalogueStream } from '../lib/catalogue-stream';
import { readSendUnmappedAttributes } from '../lib/unmapped-attributes';
import { PaymentMethodsLinkSection } from './payment-methods-link-section';
import { readPaymentWritebackForm } from '../lib/payment-writeback-config';
import { SalesDocumentStatusSection } from './sales-document-status-section';
import { Alert, Button, FormErrorSummary, FormField, Input, Select, SettingsPageFrame, Textarea } from '@openlinker/ui';
import type { SettingsPageSection } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { useSession } from '../../../shared/auth/use-session';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { useDemoMode } from '../../system';
import { resolvePlatformLabel } from '../../mappings';
import { findPlatformAdapter, useAdaptersQuery } from '../../adapters';
import {
  usePlatform,
  usePlatforms,
  readConfigString,
  type PluginEditConnectionFields,
} from '../../../shared/plugins';
import { POLISH_VOIVODESHIP_VALUES } from '../types/polish-voivodeship.types';
import { resolveTriggerModelForKind } from '../lib/resolve-trigger-model-for-kind';
import { isPricingDestination } from '../lib/pricing-destination';
import { readCatalogueMode } from '../lib/catalogue-mode';
import { CatalogueModeFieldset } from './catalogue-mode-fieldset';
import { ConnectionPlatformMark } from './connection-platform-mark';
import { ApiError } from '../../../shared/api/api-error';
import { isStockLocationOverrideValidationError } from '../lib/stock-location-override-error';
import { collectFormErrorMessages } from '../lib/collect-form-error-messages';
import { isOmsRoutingUiEnabled } from '../../../shared/config/oms-routing-ui';
import { describeApiError } from '../../../shared/api/describe-api-error';

interface EditConnectionFormProps {
  connection: Connection;
  /** Back link above the header; the page owns where it points. */
  backTo?: { to: string; label: ReactNode };
  /** Platform tile shown left of the connection name. */
  mark?: ReactNode;
  /** Replaces the default one-line description (platform, environment, status). */
  subtitle?: ReactNode;
  /** Line under the condensed title once the page scrolls (what this page is). */
  eyebrow?: string;
  /** Page title; the connection's name when omitted. */
  title?: ReactNode;
}

type EditConnectionCopy = ResolvedCopy<Messages['connections']>['editConnectionForm'];

function describeInvalidFields(copy: EditConnectionCopy, plural: PluralFn, count: number): string {
  if (count >= 1) return plural(count, copy.needsAttention, { n: count });
  return copy.someNeedAttention;
}

/**
 * Host-owned structured fields with an explicit merge clause in
 * `mergeStructuredIntoConfig`. Kept as a runtime array (`as const` + derived
 * union) so `syncStructuredToJson` can detect a plugin field synced with no
 * `connectionConfig` contribution to assemble it (or a contribution whose
 * `schemaShape` never declares the field) - the silent-drop misconfiguration
 * #1330 exists to prevent.
 */
const HOST_STRUCTURED_FIELDS = [
  'baseUrl',
  'siteUrl',
  'shopId',
  'storefrontBaseUrl',
  'openlinkerCallbackBaseUrl',
  'callbackBaseUrl',
  'masterCatalogConnectionId',
  'catalogueMode',
  'defaultCarrierId',
  'unmanagedStockQuantity',
  'inpostPsModuleType',
  'subiektBridgeUrl',
  'subiektTriggerModel',
  'inpostEnvironment',
  'inpostOrganizationId',
  'infaktPaymentMethod',
  'infaktEnvironment',
] as const;

type StructuredField = (typeof HOST_STRUCTURED_FIELDS)[number];

/**
 * Field names accepted by the per-field JSON sync: the host's own structured
 * fields plus any plugin-contributed field names (#1330, declaration-merged
 * into `PluginEditConnectionFields` — e.g. KSeF's seller/payment fields).
 */
type SyncableField = StructuredField | (keyof PluginEditConnectionFields & string);

/**
 * Read the WooCommerce unmanaged-stock cap out of `config.inventory` (#969 §7.3).
 * Persisted as a number nested under `inventory`; the form keeps it as a string
 * (same shape as `defaultCarrierId`). Empty string = no override (adapter default).
 */
function readUnmanagedStockQuantity(config: Record<string, unknown>): string {
  const inventory =
    typeof config.inventory === 'object' && config.inventory !== null
      ? (config.inventory as Record<string, unknown>)
      : {};
  return typeof inventory.unmanagedStockQuantity === 'number'
    ? String(inventory.unmanagedStockQuantity)
    : '';
}

/**
 * #759 — Read the Subiekt invoice trigger model. Since #3582 this is the
 * EFFECTIVE `invoice` model, resolved like the BE gate
 * (`salesDocument.triggerModels.invoice` → legacy `invoicing.triggerModel`), so
 * the form shows the value that will be enforced even after the sales-documents
 * table set a kind-scoped one. Nothing recognised reads as `''` (the operator
 * re-picks), as before.
 */
function readTriggerModel(
  config: Record<string, unknown>,
): NonNullable<EditConnectionFormValues['subiektTriggerModel']> {
  const resolved = resolveTriggerModelForKind(config, 'invoice');
  return resolved.source === 'default' ? '' : resolved.model;
}

/**
 * Read the per-connection outbound rate limit out of `config.rateLimit`
 * (#1810). Each knob is independently optional; missing/non-number values
 * read as `''` (unset), same shape as `defaultCarrierId`/`unmanagedStockQuantity`.
 */
function readRateLimit(config: Record<string, unknown>): RateLimitFormValues {
  const rateLimit =
    typeof config.rateLimit === 'object' && config.rateLimit !== null
      ? (config.rateLimit as Record<string, unknown>)
      : {};
  return {
    requestsPerMinute:
      typeof rateLimit.requestsPerMinute === 'number' ? String(rateLimit.requestsPerMinute) : '',
    maxConcurrent:
      typeof rateLimit.maxConcurrent === 'number' ? String(rateLimit.maxConcurrent) : '',
  };
}

/**
 * Read the stock publish policy out of the two flat config keys (#2610).
 * A persisted `0` reads back as `'0'`, NOT as `''` - unset and an explicit
 * zero are different operator statements and must round-trip apart.
 *
 * Both knobs are whole units and the backend floors a fractional value, so a
 * fraction that reached the config through the raw JSON editor is floored on
 * the way in as well. Hydrating it verbatim would put a value the form's own
 * rule rejects into the field, and because Zod validates the whole form that
 * blocks every save on the page, including an unrelated name change.
 */
function readStockPolicy(config: Record<string, unknown>): StockPolicyFormValues {
  return {
    safetyBuffer: readWholeUnits(config.stockSafetyBuffer),
    zeroThreshold: readWholeUnits(config.stockZeroThreshold),
  };
}

function readWholeUnits(raw: unknown): string {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return '';
  }
  return String(Math.max(0, Math.floor(raw)));
}

function readChannelCurrency(config: Record<string, unknown>): string {
  return typeof config.currency === 'string' ? config.currency : '';
}

/**
 * Read the per-connection stock-location override out of
 * `config.stockLocationOverride` (#3206/#3207). Mirrors the core reader
 * `readStockLocationOverride` - a missing, blank or non-string value reads
 * as `''` (unset).
 */
function readStockLocationOverride(config: Record<string, unknown>): string {
  const raw = config.stockLocationOverride;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : '';
}

/**
 * Read the pricing rule out of `config.pricingRule` (#2610, widened by #3142
 * ADR-072 decision 2). This form edits only the DESTINATION-level default
 * rule — not `sourceOverrides` (a separate per-source picker, #3149) — so it
 * must read the `default` sub-object out of the nested
 * `{ default, sourceOverrides }` shape rather than the whole `pricingRule`
 * value, or every widened connection would render as unconfigured
 * (`raw.type` reading `undefined` off the wrapper object). The discriminator
 * mirrors `readPricingRuleConfig`'s own `'default' in candidate` check
 * (`@openlinker/core/identifier-mapping`) exactly, so this reader can never
 * disagree with what the backend actually resolves. The legacy flat shape
 * (pre-#3142, no `default` key) is read as before. An absent or unrecognised
 * `type` reads as `''` (no rule).
 */
function readPricingRuleForm(config: Record<string, unknown>): PricingRuleFormValues {
  const container =
    typeof config.pricingRule === 'object' && config.pricingRule !== null
      ? (config.pricingRule as Record<string, unknown>)
      : {};
  const raw =
    'default' in container
      ? typeof container.default === 'object' && container.default !== null
        ? (container.default as Record<string, unknown>)
        : {}
      : container;
  const type =
    raw.type === 'passthrough' || raw.type === 'markup' || raw.type === 'margin' ? raw.type : '';
  const rounding =
    raw.rounding === 'none' || raw.rounding === 'nearestWhole' || raw.rounding === 'endingIn99'
      ? raw.rounding
      : '';
  return {
    type,
    // Any finite non-negative percent the backend accepts, decimals included.
    // The field's own rule matches, so a config written through the raw JSON
    // editor can never hydrate into a value the form refuses to submit.
    percent:
      typeof raw.percent === 'number' && Number.isFinite(raw.percent) && raw.percent >= 0
        ? String(raw.percent)
        : '',
    rounding,
  };
}

/** Read the InPost environment out of `config.environment` (#771). */
function readInpostEnvironment(config: Record<string, unknown>): '' | 'sandbox' | 'production' {
  const value = config.environment;
  return value === 'sandbox' || value === 'production' ? value : '';
}

/**
 * Read the Infakt default payment method out of `config.defaultPaymentMethod`
 * (#1303). Absent keys hydrate to `'cash'` — the adapter's own fallback — so
 * the select (and the disclosure summary reading it) always reflects what
 * will actually be sent, never a blank/unset state.
 */
function readInfaktPaymentMethod(config: Record<string, unknown>): 'cash' | 'transfer' {
  return config.defaultPaymentMethod === 'transfer' ? 'transfer' : 'cash';
}

/**
 * Read the Infakt environment out of `config.environment` (#2174). Clone of
 * `readInpostEnvironment` — kept as its own named reader rather than a shared
 * generic helper, matching this file's per-platform reader convention.
 */
// Exported for unit testing (mirrors `readInfaktBankAccount`); consumed only
// via the component's `defaultValues`.
export function readInfaktEnvironment(config: Record<string, unknown>): '' | 'sandbox' | 'production' {
  const value = config.environment;
  return value === 'sandbox' || value === 'production' ? value : '';
}

/**
 * Read the Infakt bank-account snapshot out of `config.bankAccount` (#1303
 * follow-up). `id` is a string end-to-end (matching the neutral
 * `InvoicingBankAccount.id`); a legacy numeric `id` persisted by an earlier
 * build is coerced so the select still preselects it.
 */
// Exported for unit testing the legacy-id coercion / shape-guard seam
// (#1310 review, finding 6); consumed only via the component's `defaultValues`.
export function readInfaktBankAccount(
  config: Record<string, unknown>,
): { id: string; accountNumber: string; bankName: string } | null {
  const raw = config.bankAccount;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    typeof (raw as { accountNumber?: unknown }).accountNumber !== 'string' ||
    typeof (raw as { bankName?: unknown }).bankName !== 'string'
  ) {
    return null;
  }
  const id = (raw as { id?: unknown }).id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  return {
    id: String(id),
    accountNumber: (raw as { accountNumber: string }).accountNumber,
    bankName: (raw as { bankName: string }).bankName,
  };
}

/**
 * Read the InPost sender address out of `config.senderAddress` (#771). Returns
 * a fully-populated form shape — empty-string fields where the operator hasn't
 * filled them yet — so RHF's nested `register()` paths work without per-field
 * undefined guards. Clone of `readSellerDefaults`'s shape-guard discipline.
 */
function readInpostSenderAddress(
  config: Record<string, unknown>,
): NonNullable<EditConnectionFormValues['inpostSenderAddress']> {
  const raw =
    typeof config.senderAddress === 'object' && config.senderAddress !== null
      ? (config.senderAddress as Record<string, unknown>)
      : {};
  const address =
    typeof raw.address === 'object' && raw.address !== null
      ? (raw.address as Record<string, unknown>)
      : {};
  return {
    company: typeof raw.company === 'string' ? raw.company : '',
    name: typeof raw.name === 'string' ? raw.name : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    phone: typeof raw.phone === 'string' ? raw.phone : '',
    address: {
      street: typeof address.street === 'string' ? address.street : '',
      buildingNumber: typeof address.buildingNumber === 'string' ? address.buildingNumber : '',
      city: typeof address.city === 'string' ? address.city : '',
      postCode: typeof address.postCode === 'string' ? address.postCode : '',
      countryCode: typeof address.countryCode === 'string' ? address.countryCode : '',
    },
  };
}

/**
 * #759 — Read the Subiekt capability toggles out of whole-object
 * `config.capabilities`. Coerces only boolean-valued entries; a non-object
 * or non-boolean values fall through to `{}` (clone of the `readSellerDefaults`
 * shape-guard discipline).
 */
function readSubiektCapabilities(config: Record<string, unknown>): Record<string, boolean> {
  const raw =
    typeof config.capabilities === 'object' && config.capabilities !== null
      ? (config.capabilities as Record<string, unknown>)
      : {};
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

/**
 * Read the connection-level Allegro seller defaults out of `config` (#430).
 * Always returns a fully-populated form-shape — empty-string fields where
 * the operator hasn't filled them yet — so RHF's `register()` paths work
 * without per-field undefined guards.
 */
function readSellerDefaults(
  config: Record<string, unknown>,
): NonNullable<EditConnectionFormValues['sellerDefaults']> {
  const raw =
    typeof config.sellerDefaults === 'object' && config.sellerDefaults !== null
      ? (config.sellerDefaults as Record<string, unknown>)
      : {};
  const location =
    typeof raw.location === 'object' && raw.location !== null
      ? (raw.location as Record<string, unknown>)
      : {};
  const safety =
    typeof raw.safetyInformation === 'object' && raw.safetyInformation !== null
      ? (raw.safetyInformation as Record<string, unknown>)
      : {};
  // #445 — discriminator now matches Allegro's actual API: `TEXT` (with
  // `description`) and `ATTACHMENTS` replace the legacy `SAFETY_INFORMATION`
  // shape. Pre-#445 persisted configs may still carry `{ type: 'SAFETY_INFORMATION',
  // content }` if the data migration hasn't run yet on this environment;
  // when seen, we surface them as `TEXT` + `description` so the operator
  // can re-save them in the correct shape.
  const legacySafetyContent =
    safety.type === 'SAFETY_INFORMATION' && typeof safety.content === 'string'
      ? safety.content
      : '';
  // Edge case: a legacy `SAFETY_INFORMATION` row with empty `content` falls
  // through to `NO_SAFETY_INFORMATION` because empty content cannot be a
  // valid `TEXT` value either — the operator would have to re-enter the
  // text anyway. The dedicated migration (#445) rewrites
  // `SAFETY_INFORMATION` → `TEXT` for non-empty content rows in production.
  const safetyType: 'NO_SAFETY_INFORMATION' | 'TEXT' | 'ATTACHMENTS' =
    safety.type === 'TEXT' || (safety.type === 'SAFETY_INFORMATION' && legacySafetyContent.length > 0)
      ? 'TEXT'
      : safety.type === 'ATTACHMENTS'
        ? 'ATTACHMENTS'
        : 'NO_SAFETY_INFORMATION';
  // Narrow `province` to the FE Zod union; out-of-band values fall through
  // as '' so the operator picks again. Mirrors `safetyInformation.type`'s
  // guard above.
  const provinceRaw = typeof location.province === 'string' ? location.province : '';
  const province: NonNullable<
    NonNullable<EditConnectionFormValues['sellerDefaults']>['location']
  >['province'] = (POLISH_VOIVODESHIP_VALUES as readonly string[]).includes(provinceRaw)
    ? (provinceRaw as (typeof POLISH_VOIVODESHIP_VALUES)[number])
    : '';
  return {
    location: {
      countryCode: 'PL',
      province,
      city: typeof location.city === 'string' ? location.city : '',
      postCode: typeof location.postCode === 'string' ? location.postCode : '',
    },
    responsibleProducerId:
      typeof raw.responsibleProducerId === 'string' ? raw.responsibleProducerId : '',
    safetyInformation: {
      type: safetyType,
      description:
        typeof safety.description === 'string'
          ? safety.description
          : legacySafetyContent,
      attachments: Array.isArray(safety.attachments)
        ? (safety.attachments as Array<{ id: string }>)
        : undefined,
    },
  };
}

// The config a form was reset from; it was serialised by this component, so a
// parse failure means "nothing loaded" rather than a user error.
function readLoadedConfig(configText: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(configText ?? '{}');
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function isParseableJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}


/**
 * Marks the save bar while it is stuck to the bottom of the window, so it drops
 * its bottom corners only then. A stuck bar sits flush with the viewport edge,
 * which a 1px inset root makes it overhang.
 */
function observeStuckToBottom(el: HTMLDivElement | null): (() => void) | undefined {
  if (!el || typeof IntersectionObserver === 'undefined') return undefined;
  const io = new IntersectionObserver(
    ([entry]) => el.toggleAttribute('data-stuck', entry.intersectionRatio < 1),
    { rootMargin: '0px 0px -1px 0px', threshold: [1] }
  );
  io.observe(el);
  return () => io.disconnect();
}

export function EditConnectionForm({ connection, backTo, mark, subtitle, title, eyebrow }: EditConnectionFormProps): ReactElement {
  const apiClient = useApiClient();
  const updateConnection = useUpdateConnectionMutation();
  const { showToast } = useToast();
  const copy = useMessages('connections').editConnectionForm;
  const plural = usePlural();
  // DEF-21: advisory notices the save returned. They outlive the toast, so the
  // form stays put and lets the operator read them before moving on.
  const [saveWarnings, setSaveWarnings] = useState<string[]>([]);
  // A changed storefront URL is where orders are sent to the OpenLinker module,
  // so the save re-runs the connection test and warns under the field when the
  // module does not answer there. Advisory only: the save already happened.
  const testConnection = useTestConnectionMutation();
  const [storefrontWarning, setStorefrontWarning] = useState<string | null>(null);
  const navigate = useNavigate();
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  // Until the session resolves the permission list is empty, which is "not known yet", not "denied":
  // locking the form then would flash a read-only form at every operator on each page load.
  const { isReady: sessionReady } = useSession();
  // The public demo deliberately shows editable inputs with a disabled Save (#1615), so only a real
  // read-only session locks the whole form.
  const readOnly = sessionReady && !write.canWrite && !demoMode;
  const [showRawJson, setShowRawJson] = useState(false);
  const [emptySlots, setEmptySlots] = useState<ReadonlySet<string>>(new Set());
  const markSlotEmpty = useCallback((id: string): void => {
    setEmptySlots((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  const plugin = usePlatform(connection.platformType);
  // The placeholder names THIS platform's default adapter, the one the backend
  // uses when the field is empty. A fixed example named PrestaShop's on every
  // platform, which read as a misconfigured connection (#4447).
  const adaptersQuery = useAdaptersQuery();
  const defaultAdapterKey = findPlatformAdapter(
    adaptersQuery.data,
    connection.platformType
  )?.adapterKey;
  const platforms = usePlatforms();
  // #1330 — the platform's non-render structured-config half: Zod schema
  // fragment, read-side hydration, write-side assembly. Memoized on the plugin
  // reference (stable from the registry) so the RHF resolver isn't rebuilt per
  // render.
  const connectionConfig = plugin?.connectionConfig;
  const resolverSchema = useMemo(
    () => buildEditConnectionSchema(connectionConfig),
    [connectionConfig],
  );

  const callbackKey = plugin?.callbackUrlConfigKey ?? 'openlinkerCallbackBaseUrl';
  const callbackDefault = plugin?.getCallbackUrlDefault?.() ?? '';
  const buildDefaultValues = (): EditConnectionFormValues => ({
      name: connection.name,
      baseUrl: readConfigString(connection.config, 'baseUrl'),
      siteUrl: readConfigString(connection.config, 'siteUrl'),
      shopId: readConfigString(connection.config, 'shopId'),
      storefrontBaseUrl: readConfigString(connection.config, 'storefrontBaseUrl'),
      // #168 — pre-fill OL callback URL via the platform plugin when the
      // connection has none yet. Browser-context value, not server-trusted; the
      // BE doesn't derive this from request headers (host-header injection risk),
      // so the FE owns the convenience default. Operator can override for dev
      // (e.g. http://host.docker.internal:3000) by editing the field. Only the
      // key the platform actually uses is pre-filled, and `configText` below is
      // seeded with the same value so Save persists it (#4451).
      openlinkerCallbackBaseUrl:
        readConfigString(connection.config, 'openlinkerCallbackBaseUrl') ||
        (callbackKey === 'openlinkerCallbackBaseUrl' ? callbackDefault : '') ||
        '',
      // Erli's own callback-URL config key (#1454 follow-up).
      callbackBaseUrl:
        readConfigString(connection.config, 'callbackBaseUrl') ||
        (callbackKey === 'callbackBaseUrl' ? callbackDefault : '') ||
        '',
      masterCatalogConnectionId: readConfigString(connection.config, 'masterCatalogConnectionId'),
      catalogueMode: readCatalogueMode(connection.config),
      // PS `defaultCarrierId` is persisted as a number; the form keeps it
      // as a string so the same `<Select>` primitive serves both this
      // field and the per-method mapping dropdown (#517).
      defaultCarrierId:
        typeof connection.config.defaultCarrierId === 'number'
          ? String(connection.config.defaultCarrierId)
          : '',
      // WC `inventory.unmanagedStockQuantity` is persisted as a number nested
      // under `config.inventory`; the form keeps it as a string (#969 §7.3).
      unmanagedStockQuantity: readUnmanagedStockQuantity(connection.config),
      inpostPsModuleType:
        connection.config.inpostPsModuleType === 'official_inpost' ? 'official_inpost' : '',
      configText: JSON.stringify(
        seedCallbackUrlDefault(connection.config, callbackKey, callbackDefault),
        null,
        2,
      ),
      adapterKey: connection.adapterKey ?? '',
      sellerDefaults: readSellerDefaults(connection.config),
      // #759 — symmetric read-side hydration for the Subiekt fields, or an
      // existing connection renders empty and an unrelated save blanks the
      // persisted state (reverting the live getInvoiceTriggerModel consumer to 'manual').
      subiektBridgeUrl: readConfigString(connection.config, 'subiektBridgeUrl'),
      subiektTriggerModel: readTriggerModel(connection.config),
      subiektCapabilities: readSubiektCapabilities(connection.config),
      // InPost structured fields (#771) — read from `config.{environment,
      // organizationId,senderAddress}`. Symmetric read-side hydration so an
      // unrelated save doesn't blank the persisted InPost config.
      inpostEnvironment: readInpostEnvironment(connection.config),
      inpostOrganizationId: readConfigString(connection.config, 'organizationId'),
      inpostSenderAddress: readInpostSenderAddress(connection.config),
      // Infakt default payment method (#1303) — `config.defaultPaymentMethod`.
      infaktPaymentMethod: readInfaktPaymentMethod(connection.config),
      infaktBankAccount: readInfaktBankAccount(connection.config),
      // Infakt environment (#2174) — `config.environment`. Symmetric read-side
      // hydration so an unrelated save doesn't blank the persisted choice.
      infaktEnvironment: readInfaktEnvironment(connection.config),
      // Per-connection outbound rate limit (#1810) — platform-neutral.
      rateLimit: readRateLimit(connection.config),
      // Per-connection stock publish policy + pricing rule (#2610) — platform-neutral.
      stockPolicy: readStockPolicy(connection.config),
      pricingRule: readPricingRuleForm(connection.config),
      // Per-connection stock-location override (#3206/#3207) — platform-neutral.
      stockLocationOverride: readStockLocationOverride(connection.config),
      // The operator's own statement of the channel's currency (#3152).
      channelCurrency: readChannelCurrency(connection.config),
      // "This system packs and ships orders itself" (#2118) — platform-neutral.
      fulfilmentOwnedByDestination: readFulfilmentOwnedByDestination(connection.config),
      // Product attributes without a mapping go to the shop too (#4711) - platform-neutral.
      sendUnmappedAttributes: readSendUnmappedAttributes(connection.config),
      // Products of the main catalogue go to the shop by themselves (#4710) - platform-neutral.
      catalogueStream: readCatalogueStream(connection.config),
      // "When the buyer pays later" (#3963) — platform-neutral.
      paymentWriteback: readPaymentWritebackForm(connection.config),
      // When a sales channel gets the tracking number (#4465).
      trackingNoticeMoment: readTrackingNoticeMoment(connection.config),
      // Per-connection buyer data rules (#4289) - `null` inherits the general rules.
      buyerDataRetention: readBuyerDataSettings(connection.config),
      // Plugin-owned structured fields (#1330) — the platform's contribution
      // hydrates its own field slice (e.g. KSeF seller/payment) so an
      // unrelated save doesn't blank the persisted platform config.
      ...(connectionConfig?.readConfigToForm(connection.config) ?? {}),
    });

  const form = useForm<EditConnectionFormValues, undefined, EditConnectionFormSubmission>({
    defaultValues: buildDefaultValues(),
    resolver: zodResolver(resolverSchema),
  });

  // The guided tour (and any other writer) saves a setting while this page is open; without a reset the
  // form keeps showing the old value and a later Save would write it back. A form with unsaved edits is left alone.
  // Read during render: react-hook-form only tracks `isDirty` once it has been read, so reading it
  // first inside the effect returned false and a sibling save wiped the operator's unsaved edits.
  const { isDirty } = form.formState;
  const seenUpdatedAtRef = useRef(connection.updatedAt);
  useEffect(() => {
    if (seenUpdatedAtRef.current === connection.updatedAt) return;
    seenUpdatedAtRef.current = connection.updatedAt;
    if (!isDirty) form.reset(buildDefaultValues());
    // Only a new server version resets the form, so the effect depends on that alone (the react-hooks lint rule is not enabled in this repo).
  }, [connection.updatedAt]);

  const validationMessages = collectFormErrorMessages(form.formState.errors);

  // Structured-config dispatch (#578/#579):
  //   - A platform plugin may contribute its own structured inputs (today: PS).
  //   - Independently, marketplace-class connections (capability `OfferManager`)
  //     render the generic catalog picker.
  //   - Either / both is "structured"; otherwise the operator only sees raw JSON.
  const StructuredSection = plugin?.StructuredConfigSection;
  const ExtraSection = plugin?.ExtraConfigSection;
  const PluginCredentialsPanel = plugin?.CredentialsPanel;
  // Both marketplace offer connections and shop-publish connections resolve
  // master-catalog product data (name/description/images/price) through
  // `masterCatalogConnectionId` — `OfferBuilderService` and
  // `ProductPublishBuilderService` share the same requirement.
  // ONE predicate, shared with the pricing-sync page and the detail page
  // (#3166 round-3 review) — `onSubmit` deletes `config.pricingRule` for this
  // population, so a divergence here is silently destructive.
  const needsMasterCatalog = isPricingDestination(connection);
  const hasStructuredInputs = StructuredSection !== undefined || needsMasterCatalog;
  // #3207 review — `config.stockLocationOverride` is read by
  // `MasterInventorySyncService` only, so offering the knob on a connection
  // with no enabled `InventoryMaster` capability would let it persist and be
  // read by nothing: the configuration-that-decides-nothing shape #2407
  // refuses. Gating here also stops `StockAndPricingSection` from firing its
  // `GET /inventory/locations` read on every connection-edit page load.
  //
  // #3634 — the override only feeds OMS routing, so it is also withheld unless
  // the build opts into that UI. Hiding the group does not drop a stored value:
  // `stockLocationOverride` is hydrated from config and written back unchanged.
  const isInventoryMaster = connection.enabledCapabilities.includes('InventoryMaster');
  const offersStockLocationOverride = isInventoryMaster && isOmsRoutingUiEnabled();

  // Tracks whether the raw JSON currently parses. When it doesn't, we lock the
  // structured inputs so typing in them can't silently drop custom keys that
  // the user added in raw mode — the user must fix the JSON first.
  const configText = form.watch('configText');
  const configIsParseable = isParseableJson(configText);

  const { connectionsQuery, productMasterConnections } = useProductMasterConnections();
  const candidates = useMemo(
    () => productMasterConnections.filter((c) => c.id !== connection.id),
    [productMasterConnections, connection.id],
  );
  const localAutoSelectId = candidates.length === 1 ? candidates[0].id : undefined;

  const masterCatalogValue = form.watch('masterCatalogConnectionId') ?? '';
  const catalogueModeValue = form.watch('catalogueMode') === 'none' ? 'none' : 'linked';
  const storedMasterRaw = connection.config.masterCatalogConnectionId;
  const hasStoredMaster = typeof storedMasterRaw === 'string';
  const isStaleMaster =
    masterCatalogValue !== '' && !candidates.some((c) => c.id === masterCatalogValue);

  // Operator-touched flag for the catalog picker. Any user-driven change to
  // `masterCatalogConnectionId` flips this to true so auto-select can skip.
  // We do NOT rely on RHF's `dirtyFields`, since RHF clears dirty when a field
  // value matches its default — the operator could legitimately pick "None"
  // (which is the default for a fresh connection) and RHF would report not-dirty.
  const operatorTouchedCatalogRef = useRef(false);

  // Keep the raw configText in sync with structured inputs so the power-user
  // JSON view always reflects the live form state, and submission goes through
  // a single JSON payload. Refuses to write when the JSON is unparseable so we
  // never discard the user's in-progress raw edits.
  function syncStructuredToJson(
    field: SyncableField,
    value: string,
    options: { markDirty?: boolean } = {},
  ): void {
    const markDirty = options.markDirty ?? true;
    if (import.meta.env.DEV && !(HOST_STRUCTURED_FIELDS as readonly string[]).includes(field)) {
      // Dev-only misconfiguration signal (#1330): a plugin section synced a
      // field that has no host merge clause and either (a) its platform ships
      // no `connectionConfig` contribution to assemble it, or (b) the
      // contribution never declares the field in its `schemaShape` (the
      // compiler-enforced key set every contributed field must appear in) -
      // either way the value would be silently dropped from the config JSON.
      if (connectionConfig === undefined) {
        console.warn(
          `[EditConnectionForm] Structured field "${field}" has no host merge clause and platform "${connection.platformType}" contributes no connectionConfig - the value will not be persisted into the config JSON.`,
        );
      } else if (!(field in connectionConfig.schemaShape)) {
        console.warn(
          `[EditConnectionForm] Structured field "${field}" has no host merge clause and is not declared in platform "${connection.platformType}"'s connectionConfig.schemaShape - the value will not be persisted into the config JSON.`,
        );
      }
    }
    if (markDirty && field === 'masterCatalogConnectionId') {
      operatorTouchedCatalogRef.current = true;
    }
    form.setValue(field, value, { shouldDirty: markDirty });
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, { [field]: value }, connectionConfig);
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: markDirty });
  }

  // #430 — re-serialize the entire `sellerDefaults` shape into configText
  // on every sub-field change. Treated as a single structured patch (vs.
  // the per-field syncs above) because the BE DTO requires the full nested
  // shape on save and partial-empty fields would round-trip awkwardly.
  function syncSellerDefaultsToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(
      parsed,
      { sellerDefaults: form.getValues('sellerDefaults') },
      connectionConfig,
    );
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #759 — re-serialize the whole `subiektCapabilities` record into configText.
  // Clone of `syncSellerDefaultsToJson`: reads CURRENT form state, takes NO
  // argument, and KEEPS the `!configIsParseable` early-return (the divergence
  // gate — toggles are rendered disabled in that state so this can't drop a flip).
  // ORDERING: the section MUST setValue('subiektCapabilities', …) BEFORE calling
  // this, or it persists the previous toggle state.
  function syncSubiektCapabilitiesToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(
      parsed,
      { subiektCapabilities: form.getValues('subiektCapabilities') },
      connectionConfig,
    );
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #771 — re-serialize the whole `inpostSenderAddress` object into configText.
  // Clone of `syncSellerDefaultsToJson`: reads CURRENT form state, takes NO
  // argument, and KEEPS the `!configIsParseable` early-return. The InPost
  // section MUST setValue('inpostSenderAddress.*', …) BEFORE calling this.
  function syncInpostSenderAddressToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(
      parsed,
      { inpostSenderAddress: form.getValues('inpostSenderAddress') },
      connectionConfig,
    );
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #1303 follow-up — re-serialize the whole `infaktBankAccount` snapshot into
  // configText. Clone of `syncInpostSenderAddressToJson`: reads CURRENT form
  // state, takes NO argument, and KEEPS the `!configIsParseable` early-return.
  // The Infakt section MUST setValue('infaktBankAccount', …) BEFORE calling this.
  function syncInfaktBankAccountToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      infaktBankAccount: form.getValues('infaktBankAccount'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #1810 — re-serialize the whole `rateLimit` object into configText.
  // Clone of `syncSubiektCapabilitiesToJson`: reads CURRENT form state,
  // takes NO argument, and KEEPS the `!configIsParseable` early-return. The
  // section MUST setValue('rateLimit.*', …) BEFORE calling this.
  function syncRateLimitToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, { rateLimit: form.getValues('rateLimit') });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #2610 — re-serialize the stock publish policy (two flat keys) and the
  // whole `pricingRule` object into configText. Same contract as
  // `syncRateLimitToJson`: reads CURRENT form state, takes NO argument, keeps
  // the `!configIsParseable` early-return, and the section MUST setValue
  // BEFORE calling.
  function syncStockPolicyToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      stockPolicy: form.getValues('stockPolicy'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  function syncPricingRuleToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      pricingRule: form.getValues('pricingRule'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #3206/#3207 — re-serialize `config.stockLocationOverride` into configText.
  // Clone of `syncRateLimitToJson`: reads CURRENT form state, takes NO
  // argument, keeps the `!configIsParseable` early-return. The section MUST
  // setValue('stockLocationOverride', …) BEFORE calling this.
  function syncStockLocationOverrideToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      stockLocationOverride: form.getValues('stockLocationOverride'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #3152 - `config.currency`, same contract as the serializer above.
  function syncChannelCurrencyToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      channelCurrency: form.getValues('channelCurrency'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #2118 — re-serialize `config.fulfilmentOwnedByDestination` into configText.
  // Clone of `syncStockLocationOverrideToJson`: reads CURRENT form state, takes
  // NO argument, keeps the `!configIsParseable` early-return. The section MUST
  // setValue('fulfilmentOwnedByDestination', …) BEFORE calling this.
  function syncFulfilmentOwnershipToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      fulfilmentOwnedByDestination: form.getValues('fulfilmentOwnedByDestination'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #4711 - re-serialize `config.sendUnmappedAttributes` into configText. Same shape
  // as `syncFulfilmentOwnershipToJson`: the section sets the value FIRST.
  function syncUnmappedAttributesToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      sendUnmappedAttributes: form.getValues('sendUnmappedAttributes'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #4710 - re-serialize `config.catalogueStream` into configText. Same shape as
  // `syncFulfilmentOwnershipToJson`: the section sets the value FIRST.
  function syncCatalogueStreamToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      catalogueStream: form.getValues('catalogueStream'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #3963 — re-serialize `config.paymentWriteback` into configText. Same shape
  // as `syncFulfilmentOwnershipToJson`: the section sets the value FIRST.
  function syncPaymentWritebackToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      paymentWriteback: form.getValues('paymentWriteback'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // #4465 — re-serialize `config.shipping.trackingNoticeMoment` into
  // configText. Same shape as `syncFulfilmentOwnershipToJson`: the section sets
  // the value FIRST; the merge keeps the namespace's other keys.
  function syncTrackingNoticeMomentToJson(): void {
    if (!configIsParseable) return;
    const parsed = JSON.parse(form.getValues('configText')) as Record<string, unknown>;
    const merged = mergeStructuredIntoConfig(parsed, {
      trackingNoticeMoment: form.getValues('trackingNoticeMoment'),
    });
    form.setValue('configText', JSON.stringify(merged, null, 2), { shouldDirty: true });
  }

  // Auto-select the sole candidate ONCE on mount, only when the server never
  // stored a value (typeof check distinguishes "unset" from an explicit `""`
  // opt-out) and the operator hasn't already touched the picker. Never marks
  // the form dirty so save-without-changes doesn't trigger a confirm-leave.
  const autoSelectFiredRef = useRef(false);
  useEffect(() => {
    if (autoSelectFiredRef.current) return;
    if (!needsMasterCatalog) return;
    // #4281: a connection that declares it has no catalog must not get one picked
    // for it behind the operator's back.
    if (catalogueModeValue === 'none') return;
    if (hasStoredMaster) return;
    if (!localAutoSelectId) return;
    if (connectionsQuery.isLoading) return;
    if (connectionsQuery.error) return;
    if (operatorTouchedCatalogRef.current) return;
    if (form.getValues('masterCatalogConnectionId')) return;
    autoSelectFiredRef.current = true;
    syncStructuredToJson('masterCatalogConnectionId', localAutoSelectId, { markDirty: false });
  }, [
    localAutoSelectId,
    connectionsQuery.isLoading,
    connectionsQuery.error,
    needsMasterCatalog,
    hasStoredMaster,
  ]);

  // #3765 - every click on Save must end in a visible signal. The inline
  // `Alert` / `FormErrorSummary` sit at the top of a long form while the
  // button is at the bottom, so a failure is also reported as a toast.
  const showSaveFailedToast = (description: string): void => {
    showToast({ tone: 'error', title: copy.notSavedTitle, description });
  };

  const findStorefrontModuleWarning = async (
    config: Record<string, unknown>,
  ): Promise<string | null> => {
    try {
      const result = await testConnection.mutateAsync(connection.id);
      if (result.outcome !== 'module-unreachable') return null;
      // Same fallback the backend uses for the module address.
      const url =
        typeof config.storefrontBaseUrl === 'string' ? config.storefrontBaseUrl : config.baseUrl;
      return interpolate(copy.moduleUnreachable, { url: typeof url === 'string' ? url : '' });
    } catch {
      // A test that could not run says nothing about the module.
      return null;
    }
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setStorefrontWarning(null);
    try {
      const input = toUpdateConnectionInput(values);
      // A sibling plugin-owned panel (e.g. a platform's CredentialsPanel) may
      // have written its own config field independently of this form, at any
      // point after this component mounted — the raw-JSON textarea's snapshot
      // predates that write and knows nothing about it. Refetching the
      // connection right before submit and layering this form's edits on top
      // (rather than sending the load-time snapshot wholesale) means a field
      // the operator never touched survives a concurrent sibling write, while
      // anything the operator actually edited in the raw JSON still wins.
      const fresh = await apiClient.connections.getById(connection.id);
      const mergedConfig: Record<string, unknown> = { ...fresh.config, ...input.config };
      // #4462 - a key the operator cleared (present at load, absent from this
      // form's config) must stay cleared; the spread above would otherwise put
      // the stored value back, e.g. a broken storefront URL that cannot be removed.
      // "Present at load" is the config this form was last reset from, not the
      // live `connection` prop: a sibling panel's save refreshes that prop while
      // the form is dirty, and its new keys must survive the spread.
      if (input.config) {
        const loadedConfig = readLoadedConfig(form.formState.defaultValues?.configText);
        for (const key of Object.keys(loadedConfig)) {
          if (!(key in input.config)) delete mergedConfig[key];
        }
      }
      // #3149/#3166 review — for a viable pricing DESTINATION,
      // `config.pricingRule` is owned exclusively by the dedicated
      // `PricingAndSyncSection` page (nested `{default, sourceOverrides}`,
      // PATCHed through its own lock-guarded endpoint). This form's
      // `input.config.pricingRule` is derived from `configText`, whose
      // snapshot predates this submit and can never see a save made there
      // concurrently — spreading it over `fresh.config.pricingRule` would
      // silently roll that save back (and, via the legacy flat-shape
      // `StockAndPricingSection`, could drop every per-source override too).
      // Deleting the key here means `fresh.config.pricingRule` — whatever it
      // currently holds — always survives this form's own submit.
      if (needsMasterCatalog) {
        delete mergedConfig.pricingRule;
      }
      // #3908 - `config.deliveryOnDocuments` is owned by the mappings page's
      // "Delivery on documents" tab, which writes it immediately. This form's
      // `configText` snapshot predates any such save, so letting it through
      // would restore a stale copy over the operator's newer settings. Keep
      // whatever the fresh connection holds, and never let the snapshot add
      // the key where the connection has none.
      if (fresh.config.deliveryOnDocuments === undefined) {
        delete mergedConfig.deliveryOnDocuments;
      } else {
        mergedConfig.deliveryOnDocuments = fresh.config.deliveryOnDocuments;
      }
      const saved = await updateConnection.mutateAsync({
        connectionId: connection.id,
        input: { ...input, config: mergedConfig },
      });
      showToast({
        tone: 'success',
        title: copy.updatedTitle,
        description: copy.updatedDescription,
      });
      const moduleWarning =
        fresh.config.storefrontBaseUrl !== mergedConfig.storefrontBaseUrl
          ? await findStorefrontModuleWarning(mergedConfig)
          : null;
      setStorefrontWarning(moduleWarning);
      if (saved?.warnings && saved.warnings.length > 0) {
        setSaveWarnings(saved.warnings);
        return;
      }
      // Stay on the form so the warning under the field is read.
      if (moduleWarning !== null) return;
      void navigate(`/connections/${connection.id}`);
    } catch (error) {
      // #3207 — a 400 naming `config.stockLocationOverride` (unknown/retired
      // location id, #3206's server-side guard) surfaces as a field-level
      // error rather than the generic `updateConnection.error` alert below.
      // This is the first field-level API-error mapping in this component;
      // `updateConnection.reset()` clears the mutation's own error state
      // (set automatically by `useMutation` on rejection, independent of
      // this catch) so the generic alert doesn't also render the same
      // message a second time beneath it.
      //
      // Branches on the backend's machine-readable `error` code, not on
      // `error.message.includes('stockLocationOverride')` — that matched on
      // prose the backend is free to reword, and a reworded message would
      // have silently reverted this to the generic banner (review finding).
      if (error instanceof ApiError && isStockLocationOverrideValidationError(error)) {
        form.setError('stockLocationOverride', { message: describeApiError(error, 'connections') });
        updateConnection.reset();
        // The field and the summary already carry the message; the toast
        // points at them rather than repeating it a third time.
        showSaveFailedToast(describeInvalidFields(copy, plural, 1));
        return;
      }
      // Covers the PATCH rejecting (also shown in the top-of-form `Alert`) and
      // anything thrown before it - the pre-submit refetch or the input
      // mapping - which `updateConnection.error` never sees.
      showSaveFailedToast(describeApiError(error, 'connections'));
    }
  }, (errors) => {
    showSaveFailedToast(
      describeInvalidFields(copy, plural, collectFormErrorMessages(errors).length),
    );
  });

  // The raw JSON mirrors every structured edit, so it counts on its own only
  // when it is the one thing that changed (an edit made in the JSON editor).
  const dirtyKeys = Object.keys(form.formState.dirtyFields);
  // A pre-filled callback URL that is not stored yet sits in the default values,
  // so RHF never marks it dirty; count it, or the save bar says nothing is
  // unsaved while the value is not on the server (#4451). A field the operator
  // edited is already counted as dirty.
  const callbackSeedPending =
    readConfigString(connection.config, callbackKey) === '' &&
    !dirtyKeys.includes(callbackKey) &&
    configIsParseable &&
    readConfigString(JSON.parse(configText) as Record<string, unknown>, callbackKey) !== '';
  // The seed is not a change the operator made, so it is not counted as one; the bar
  // names it on its own instead, so it never claims nothing will be written (#4451).
  const unsavedCount =
    dirtyKeys.length === 1 && dirtyKeys[0] === 'configText'
      ? 1
      : dirtyKeys.filter((key) => key !== 'configText').length;

  // A reload or a closed tab used to drop the edits without a word (#4466).
  const hasUnsavedEdits = unsavedCount > 0;
  useEffect(() => {
    if (!hasUnsavedEdits) return undefined;
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedEdits]);

  const PluginSectionBadge = plugin?.SectionBadge;
  const platformLabel = resolvePlatformLabel(platforms, connection);
  const platformSectionLabel = plugin?.sectionTitle || copy.sections.platform;
  const sections: SettingsPageSection[] = [
    {
      id: 'general',
      label: copy.sections.general,
      title: copy.sections.general,
      children: (
        <>
          <div className="form-rows">
            <FormField
              label={copy.fields.name.label}
              name="name"
              error={form.formState.errors.name?.message}
              description={copy.fields.name.description}
            >
              <Input
                {...form.register('name')}
                placeholder={copy.fields.name.placeholder}
                invalid={Boolean(form.formState.errors.name)}
              />
            </FormField>

            {/* The platform cannot change after create, so it reads as a value,
                not a disabled field that looks like it is waiting for input (#4451). */}
            <FormField
              label={copy.fields.platformType.label}
              name="platformType"
              description={copy.fields.platformType.description}
            >
              <output className="form-value edit-connection__platform" title={connection.platformType}>
                <ConnectionPlatformMark platformType={connection.platformType} label={platformLabel} size="sm" />
                {platformLabel}
              </output>
            </FormField>

            {PluginCredentialsPanel ? (
              <PluginCredentialsPanel connection={connection} />
            ) : (
              <FormField label={copy.fields.credentials.label} name="credentials">
                <Input
                  value={
                    hasMissingCredentials(connection)
                      ? copy.fields.credentials.removed
                      : connection.credentialsBacked
                        ? copy.fields.credentials.stored
                        : copy.fields.credentials.environment
                  }
                  disabled
                />
              </FormField>
            )}
          </div>
        </>
      ),
    },
    {
      id: 'platform',
      label: platformSectionLabel,
      title: platformSectionLabel,
      badge: PluginSectionBadge ? <PluginSectionBadge connection={connection} /> : undefined,
      children: (
        <PlatformSlots id="platform" onEmpty={markSlotEmpty}>
          {hasStructuredInputs && !configIsParseable ? (
            <Alert tone="warning" title={copy.rawJsonInvalid.title}>
              {copy.rawJsonInvalid.body}
            </Alert>
          ) : null}

          {StructuredSection ? (
            <StructuredSection
              connection={connection}
              form={form}
              configIsParseable={configIsParseable}
              syncStructuredToJson={(field, value, options) =>
                syncStructuredToJson(field as SyncableField, value, options)
              }
              syncObjectToJson={syncSubiektCapabilitiesToJson}
              syncInpostSenderAddressToJson={syncInpostSenderAddressToJson}
              syncInfaktBankAccountToJson={syncInfaktBankAccountToJson}
              fieldWarnings={
                storefrontWarning === null ? undefined : { storefrontBaseUrl: storefrontWarning }
              }
            />
          ) : null}

          {needsMasterCatalog ? (
            <CatalogueModeFieldset
              value={catalogueModeValue}
              disabled={!configIsParseable}
              onChange={(value) => syncStructuredToJson('catalogueMode', value)}
            >
              <MarketplaceCatalogPicker
                value={masterCatalogValue}
                candidates={candidates}
                isLoading={connectionsQuery.isLoading}
                loadError={connectionsQuery.error}
                isStale={isStaleMaster}
                errorMessage={form.formState.errors.masterCatalogConnectionId?.message}
                disabled={!configIsParseable}
                onChange={(value) => syncStructuredToJson('masterCatalogConnectionId', value)}
                onRetry={() => void connectionsQuery.refetch()}
              />
            </CatalogueModeFieldset>
          ) : null}

          {ExtraSection ? (
            <ExtraSection
              connection={connection}
              form={form}
              configIsParseable={configIsParseable}
              syncSellerDefaultsToJson={syncSellerDefaultsToJson}
            />
          ) : null}
        </PlatformSlots>
      ),
    },
  ];

  // #2159 - capability-gated, not platform-gated: any connection that can
  // issue a sales document (invoice OR fiscal receipt) shows its routing
  // status here, read-only. Editing lives ONLY at Settings -> Sales
  // documents - see `SalesDocumentStatusSection`'s doc comment for why.
  if (
    connection.enabledCapabilities.includes('Invoicing') ||
    connection.enabledCapabilities.includes('Fiscalization')
  ) {
    sections.push({
      id: 'sales-documents',
      label: copy.sections.salesDocuments,
      children: (
        <SalesDocumentStatusSection
          connection={connection}
          allConnections={connectionsQuery.data ?? []}
        />
      ),
    });
  }

  // #1810 - generic, platform-neutral: rendered for every connection regardless of platformType.
  sections.push({
    id: 'rate-limit',
    label: copy.sections.rateLimit,
    children: (
      <RateLimitSection
        connectionId={connection.id}
        form={form}
        configIsParseable={configIsParseable}
        syncRateLimitToJson={syncRateLimitToJson}
        defaultRateLimit={connection.defaultRateLimit ?? null}
      />
    ),
  });

  // #2610 - generic, platform-neutral: rendered for every connection.
  // `pricingRuleManagedElsewhere` (#3149/#3166 review) is true for a viable
  // pricing DESTINATION (`needsMasterCatalog`): that population owns
  // `config.pricingRule` exclusively through the dedicated
  // `PricingAndSyncSection` page, so this section renders a read-only pointer
  // there. Two editors of one config key on one form contradicted each other,
  // and `onSubmit` also excludes `pricingRule` for that population.
  sections.push({
    id: 'stock-pricing',
    label: copy.sections.stockPricing,
    children: (
      <StockAndPricingSection
        form={form}
        configIsParseable={configIsParseable}
        syncStockPolicyToJson={syncStockPolicyToJson}
        syncPricingRuleToJson={syncPricingRuleToJson}
        syncStockLocationOverrideToJson={syncStockLocationOverrideToJson}
        stockLocationOverrideCapable={offersStockLocationOverride}
        syncChannelCurrencyToJson={needsMasterCatalog ? syncChannelCurrencyToJson : undefined}
        pricingRuleManagedElsewhere={
          needsMasterCatalog ? { href: `/connections/${connection.id}/pricing-sync` } : undefined
        }
      />
    ),
  });

  // #4710 - a shop that already has the setting on keeps the section, so it can be
  // turned off whatever the adapter list says.
  const followsCatalogue =
    (
      adaptersQuery.data?.find(({ adapterKey }) => adapterKey === connection.adapterKey) ??
      findPlatformAdapter(adaptersQuery.data, connection.platformType)
    )?.acceptsCatalogueStream === true || readCatalogueStream(connection.config).enabled;
  if (connection.enabledCapabilities.includes('ProductPublisher') && followsCatalogue) {
    sections.push({
      id: 'catalogue-stream',
      label: copy.sections.catalogueStream,
      children: (
        <CatalogueStreamSection
          connectionId={connection.id}
          form={form}
          configIsParseable={configIsParseable}
          syncCatalogueStreamToJson={syncCatalogueStreamToJson}
        />
      ),
    });
  }

  // #4711 - only a shop products are published to reads the setting.
  if (connection.enabledCapabilities.includes('ProductPublisher')) {
    sections.push({
      id: 'product-attributes',
      label: copy.sections.productAttributes,
      children: (
        <UnmappedAttributesSection
          form={form}
          configIsParseable={configIsParseable}
          syncUnmappedAttributesToJson={syncUnmappedAttributesToJson}
        />
      ),
    });
  }

  // #2118 - only a connection that can be an order destination can own
  // fulfilment, so the checkbox is withheld elsewhere rather than persisting a
  // flag nothing reads. #3963 - the payment writeback is read in the same place.
  if (connection.enabledCapabilities.includes('OrderProcessorManager')) {
    sections.push({
      id: 'fulfilment',
      label: copy.sections.fulfilment,
      children: (
        <FulfilmentOwnershipSection
          form={form}
          configIsParseable={configIsParseable}
          syncFulfilmentOwnershipToJson={syncFulfilmentOwnershipToJson}
        />
      ),
    });
    sections.push({
      id: 'payment-writeback',
      label: copy.sections.paymentWriteback,
      children: (
        <PaymentWritebackSection
          connectionId={connection.id}
          form={form}
          configIsParseable={configIsParseable}
          syncPaymentWritebackToJson={syncPaymentWritebackToJson}
        />
      ),
    });
  }

  // #4465 - one "shipping notice" section, capability-driven. A sales channel chooses WHEN it gets the
  // tracking number; a carrier only points to the shops, since the moment is each shop's choice. A
  // connection that is both (Allegro) shows the channel section plus one line about its labels.
  const isNoticeChannel = isShippingNoticeChannel(connection);
  const isNoticeCarrier = connection.enabledCapabilities.includes('ShippingProviderManager');
  if (isNoticeChannel || isNoticeCarrier) {
    sections.push({
      id: 'shipping-notice',
      label: copy.sections.shippingNotice,
      children: isNoticeChannel ? (
        <ShippingNoticeTimingSection
          connection={connection}
          form={form}
          configIsParseable={configIsParseable}
          alsoCarrier={isNoticeCarrier}
          syncTrackingNoticeMomentToJson={syncTrackingNoticeMomentToJson}
          syncStructuredToJson={(field, value) => syncStructuredToJson(field as SyncableField, value)}
        />
      ) : (
        <CarrierNoticeSection connection={connection} allConnections={connectionsQuery.data ?? []} />
      ),
    });
  }

  // #3775 - what a connection's payments mean is set on Orders > Payment kinds,
  // for every channel at once; the section only points there. The map is not a
  // form field here, so saving this form never rewrites it.
  if (connection.enabledCapabilities.includes('OrderSource')) {
    sections.push({
      id: 'payment-methods',
      label: copy.sections.paymentMethods,
      title: copy.sections.paymentMethods,
      children: <PaymentMethodsLinkSection connectionId={connection.id} />,
    });
  }

  // #4289 - buyer data rules: read for any connection that takes orders. `null` inherits
  // the general rules from the settings page.
  if (connection.enabledCapabilities.includes('OrderSource')) {
    sections.push({
      id: 'buyer-data',
      label: copy.sections.buyerData,
      children: <BuyerDataSection connectionId={connection.id} form={form} />,
    });
  }

  if (connection.enabledCapabilities.includes('OrderSource') || connection.enabledCapabilities.includes('ProductMaster')) {
    sections.push({
      id: 'shipping',
      label: copy.sections.shipping,
      title: copy.sectionTitles.shipping,
      children: <ChannelShippingSummarySection connection={connection} />,
    });
  }

  sections.push({
    id: 'advanced',
    label: copy.sections.advanced,
    title: copy.sections.advanced,
    children: (
      <>
        {/* Rarely changed and easy to misread as broken, so it lives with the
            raw config rather than among the everyday fields (#4451). */}
        <FormField
          label={copy.fields.adapterKey.label}
          name="adapterKey"
          error={form.formState.errors.adapterKey?.message}
          description={copy.fields.adapterKey.description}
        >
          <Input
            {...form.register('adapterKey')}
            placeholder={defaultAdapterKey}
            invalid={Boolean(form.formState.errors.adapterKey)}
          />
        </FormField>

        <div className="config-panel__toggle">
          <Button
            tone="secondary"
            type="button"
            onClick={() => setShowRawJson((prev) => !prev)}
            aria-expanded={showRawJson}
          >
            {showRawJson ? copy.rawJson.hide : copy.rawJson.show}
          </Button>
        </div>

        {showRawJson || !hasStructuredInputs ? (
          <FormField
            label={copy.rawJson.label}
            name="configText"
            error={form.formState.errors.configText?.message}
            description={copy.rawJson.description}
          >
            <Textarea
              {...form.register('configText')}
              rows={10}
              invalid={Boolean(form.formState.errors.configText)}
            />
          </FormField>
        ) : null}
      </>
    ),
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate>
      {form.formState.submitCount > 0 && validationMessages.length > 0 ? (
        <FormErrorSummary errors={validationMessages} />
      ) : null}
      {updateConnection.error ? (
        <Alert tone="error" title={copy.errorTitle}>
          {describeApiError(updateConnection.error, 'connections')}
        </Alert>
      ) : null}
      {saveWarnings.length > 0 ? (
        <Alert
          tone="warning"
          title={copy.warningsTitle}
          data-testid="connection-save-warnings"
          action={
            <Button tone="secondary" onClick={() => void navigate(`/connections/${connection.id}`)}>
              {copy.goToConnection}
            </Button>
          }
        >
          {saveWarnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </Alert>
      ) : null}

      <SettingsPageFrame
        backTo={backTo}
        mark={mark}
        title={title ?? connection.name}
        short={connection.name}
        eyebrow={eyebrow}
        description={subtitle ?? copy.meta}
        sections={sections.filter((section) => !emptySlots.has(section.id))}
        readOnly={readOnly}
        className="edit-connection"
      />
      {/* Outside the template's card so the bar spans the contents and every section
          card; it disables Save itself, so it does not need the card's fieldset. */}
      <div
        ref={observeStuckToBottom}
        className="edit-connection__savebar"
        data-dirty={unsavedCount > 0 || callbackSeedPending || undefined}
      >
        <span className="edit-connection__dirty" aria-live="polite">
          {unsavedCount > 0
            ? plural(unsavedCount, copy.unsaved.some, { n: unsavedCount })
            : callbackSeedPending
              ? copy.unsaved.seedOnly
              : copy.unsaved.none}
        </span>
        <Button tone="secondary" onClick={() => void navigate(`/connections/${connection.id}`)}>
          {copy.cancel}
        </Button>
        <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
          <Button type="submit" disabled={updateConnection.isPending || write.demoReadOnly || readOnly}>
            {updateConnection.isPending ? copy.saving : copy.save}
          </Button>
        </ReadOnlyLock>
      </div>
    </form>
  );
}

interface PlatformSlotsProps {
  id: string;
  onEmpty: (id: string) => void;
  children: ReactNode;
}

/**
 * Wraps the plugin-supplied slots of one contents entry. A slot is a component,
 * so whether it renders anything is only known after it ran; this reports an
 * empty wrapper so the entry is dropped from the contents instead of leaving a
 * link to a blank section. The form state lives in the parent, so unmounting a
 * slot that rendered nothing loses no input.
 */
function PlatformSlots({ id, onEmpty, children }: PlatformSlotsProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current && ref.current.childElementCount === 0) onEmpty(id);
  });
  return (
    <div ref={ref} className="settings-page__slots">
      {children}
    </div>
  );
}

interface MarketplaceCatalogPickerProps {
  value: string;
  candidates: Connection[];
  isLoading: boolean;
  loadError: Error | null;
  isStale: boolean;
  errorMessage: string | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
  onRetry: () => void;
}

function MarketplaceCatalogPicker({
  value,
  candidates,
  isLoading,
  loadError,
  isStale,
  errorMessage,
  disabled,
  onChange,
  onRetry,
}: MarketplaceCatalogPickerProps): ReactElement {
  const copy = useMessages('connections').editConnectionForm.catalogPicker;
  const noCandidates = !isLoading && !loadError && candidates.length === 0 && !isStale;

  return (
    <>
      {loadError ? (
        <Alert
          tone="error"
          title={copy.loadErrorTitle}
          action={
            <Button tone="secondary" type="button" onClick={onRetry}>
              {copy.retry}
            </Button>
          }
        >
          {describeApiError(loadError, 'connections')}
        </Alert>
      ) : null}

      {noCandidates ? (
        <Alert tone="info" title={copy.emptyTitle}>
          {renderRich(copy.emptyBody, {
            link: (text) => <Link to="/connections/new?platform=prestashop">{text}</Link>,
          })}
        </Alert>
      ) : null}

      {isStale ? (
        <Alert tone="error" title={copy.staleTitle}>
          {copy.staleBody}
        </Alert>
      ) : null}

      <FormField
        label={copy.label}
        name="masterCatalogConnectionId"
        error={errorMessage}
        description={copy.description}
      >
        {isLoading ? (
          <Select disabled>
            <option>{copy.loading}</option>
          </Select>
        ) : loadError ? (
          <Select disabled>
            <option>{copy.loadFailed}</option>
          </Select>
        ) : (
          <Select
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            invalid={Boolean(errorMessage) || isStale}
          >
            <option value="">{copy.none}</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {isStale ? (
              <option value={value} disabled>
                {interpolate(copy.missing, { id: value })}
              </option>
            ) : null}
          </Select>
        )}
      </FormField>
    </>
  );
}

