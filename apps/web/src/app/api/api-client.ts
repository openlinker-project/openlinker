/**
 * API client — composition of feature API factories
 *
 * Owns the typed `ApiClient` interface and the `createApiClient` factory.
 * Split into two surfaces (#605):
 *
 *   - `CoreApiClient` — namespaces every host needs (auth, health, generic
 *     resource CRUD). Closed and shipped with the host.
 *   - `PluginApiNamespaces` — empty by default; plugins extend it via TS
 *     declaration merging (see `apps/web/src/plugins/<name>/index.ts`).
 *
 *   `ApiClient = CoreApiClient & PluginApiNamespaces`.
 *
 * Composition order in `createApiClient`: build core namespaces → iterate
 * `plugins` and merge each plugin's `apiNamespaces(request)` result. Caller
 * overrides (test-utils only) merge last; see `apps/web/src/test/test-utils.tsx`.
 *
 * @module app/api
 * @see apps/web/src/shared/plugins/plugin.types.ts — the OpenLinkerPlugin contract (#702)
 */
import { withApiVersion } from '../../shared/config/api-version';
import { getBcp47Locale, getLocale, getMessages } from '../../shared/i18n';
import { createAdaptersApi, type AdaptersApi } from '../../features/adapters/api/adapters.api';
import {
  createAiProviderSettingsApi,
  type AiProviderSettingsApi,
} from '../../features/ai-provider-settings/api/ai-provider-settings.api';
import { parseContentDispositionFilename } from '../../shared/api/content-disposition';
import {
  createMarginAnalyticsApi,
  type MarginAnalyticsApi,
} from '../../features/analytics/api/margin-analytics.api';
import {
  createAnalyticsExportApi,
  type AnalyticsExportApi,
} from '../../features/analytics/api/analytics-export.api';
import { createGiftReportApi, type GiftReportApi } from '../../features/gift-report/api/gift-report.api';
import { createReleaseStateApi, type ReleaseStateApi } from '../../features/release-center/api/release-state.api';
import { createReturnGiftsApi, type ReturnGiftsApi } from '../../features/returns/api/return-gifts.api';
import {
  createReturnRefundPaymentApi,
  type ReturnRefundPaymentApi,
} from '../../features/returns/api/return-refund-payment.api';
import { createReturnReceiveApi, type ReturnReceiveApi } from '../../features/returns/api/return-receive.api';
import { createAnalyticsApi, type AnalyticsApi } from '../../features/analytics/api/sales-analytics.api';
import {
  createAnalyticsCoverageApi,
  type AnalyticsCoverageApi,
} from '../../features/analytics/api/analytics-coverage.api';
import {
  createAnalyticsRemediationApi,
  type AnalyticsRemediationApi,
} from '../../features/analytics/api/analytics-remediation.api';
import {
  createAnalyticsTaxCoverageApi,
  type AnalyticsTaxCoverageApi,
} from '../../features/analytics/api/analytics-tax-coverage.api';
import {
  createAnalyticsMatchingCoverageApi,
  type AnalyticsMatchingCoverageApi,
} from '../../features/analytics/api/analytics-matching-coverage.api';
import {
  createAnalyticsSettingsApi,
  type AnalyticsSettingsApi,
} from '../../features/analytics/api/analytics-settings.api';
import {
  createAnalyticsTrustApi,
  type AnalyticsTrustApi,
} from '../../features/analytics/api/analytics-trust.api';
import {
  createTopProductsApi,
  type TopProductsApi,
} from '../../features/analytics/api/top-products.api';
import { createAuthApi, type AuthApi } from '../../features/auth/api/auth.api';
import {
  createConnectionsApi,
  type ConnectionsApi,
} from '../../features/connections/api/connections.api';
import { createContentApi, type ContentApi } from '../../features/content/api/content.api';
import {
  createCurrencySettingsApi,
  type CurrencySettingsApi,
} from '../../features/currency-settings/api/currency-settings.api';
import { createCursorsApi, type CursorsApi } from '../../features/cursors/api/cursors.api';
import { createBuyerBlocklistApi, type BuyerBlocklistApi } from '../../features/customers/api/buyer-blocklist.api';
import { createCustomersApi, type CustomersApi } from '../../features/customers/api/customers.api';
import {
  createFiscalizationApi,
  type FiscalizationApi,
} from '../../features/fiscalization/api/fiscalization.api';
import { createHealthApi, type HealthApi } from '../../features/health/api/health.api';
import { createInventoryApi, type InventoryApi } from '../../features/inventory/api/inventory.api';
import { createInvoicingApi, type InvoicingApi } from '../../features/invoicing/api/invoicing.api';
import { createListingsApi, type ListingsApi } from '../../features/listings/api/listings.api';
import {
  createPriceChangesApi,
  type PriceChangesApi,
} from '../../features/price-changes/api/price-changes.api';
import {
  createSalesDocumentListApi,
  type SalesDocumentListApi,
} from '../../features/sales-documents/api/sales-document-list.api';
import {
  createSalesDocumentBatchApi,
  type SalesDocumentBatchApi,
} from '../../features/sales-documents/api/sales-document-batch.api';
import {
  createPricingSyncApi,
  type PricingSyncApi,
} from '../../features/price-changes/api/pricing-sync.api';
import { createMailboxesApi, type MailboxesApi } from '../../features/mailboxes/api/mailboxes.api';
import { createMcpTokensApi, type McpTokensApi } from '../../features/mcp-tokens';
import { createSavedViewsApi, type SavedViewsApi } from '../../features/saved-views';
import { createOrdersApi, type OrdersApi } from '../../features/orders/api/orders.api';
import {
  createOperationalSettingsApi,
  type OperationalSettingsApi,
} from '../../features/settings/api/operational-settings.api';
import {
  createSalesDocumentRulesApi,
  type SalesDocumentRulesApi,
} from '../../features/sales-documents/api/sales-document-rules.api';
import {
  createDeliveryOnDocumentsApi,
  type DeliveryOnDocumentsApi,
} from '../../features/delivery-on-documents/api/delivery-on-documents.api';
import {
  createGiftDocumentsApi,
  type GiftDocumentsApi,
} from '../../features/gift-documents/api/gift-documents.api';
import {
  createSourcingRulesApi,
  type SourcingRulesApi,
} from '../../features/oms/api/sourcing-rules.api';
import {
  createRoutingDryRunApi,
  type RoutingDryRunApi,
} from '../../features/oms/api/routing-dry-run.api';
import {
  createFulfillmentAuthorityApi,
  type FulfillmentAuthorityApi,
} from '../../features/fulfillment-authority/api/who-decides.api';
import {
  createBenchApi,
  type BenchApi,
} from '../../features/bench/api/bench-work.api';
import {
  createFulfillmentApi,
  type FulfillmentApi,
} from '../../features/fulfillment/api/fulfillment.api';
import {
  createPosthogSettingsApi,
  type PosthogSettingsApi,
} from '../../features/posthog-settings/api/posthog-settings.api';
import { createSalesSpacesApi, type SalesSpacesApi } from '../../features/sales-spaces/api/sales-spaces.api';
import { createBundlesApi, type BundlesApi } from '../../features/bundles/api/bundles.api';
import { createGiftsApi, type GiftsApi } from '../../features/gifts/api/gifts.api';
import { createPromotionsApi, type PromotionsApi } from '../../features/promotions/api/promotions.api';
import { createProductsApi, type ProductsApi } from '../../features/products/api/products.api';
import { createAutomationsApi, type AutomationsApi } from '../../features/automation';
import { createBuyerDataApi, type BuyerDataApi } from '../../features/buyer-data/api/buyer-data.api';
import { createBuyerEmailsApi, type BuyerEmailsApi } from '../../features/buyer-emails/api/buyer-emails.api';
import { createBuyerMessagesApi, type BuyerMessagesApi } from '../../features/buyer-messages/api/buyer-messages.api';
import { createReturnsApi, type ReturnsApi } from '../../features/returns';
import { createShipmentsApi, type ShipmentsApi } from '../../features/shipments/api/shipments.api';
import {
  createPromptTemplatesApi,
  type PromptTemplatesApi,
} from '../../features/prompt-templates/api/prompt-templates.api';
import { createSyncJobsApi, type SyncJobsApi } from '../../features/sync-jobs/api/sync.api';
import {
  createStreamDeadLettersApi,
  type StreamDeadLettersApi,
} from '../../features/sync-jobs/api/stream-dead-letters.api';
import { createMappingsApi, type MappingsApi } from '../../features/mappings/api/mappings.api';
import {
  createWebhookDeliveriesApi,
  type WebhookDeliveriesApi,
} from '../../features/webhook-deliveries/api/webhook-deliveries.api';
import { createUsersApi, type UsersApi } from '../../features/users/api/users.api';
import { createSystemApi, type SystemApi } from '../../features/system/api/system.api';
import {
  createLoginPageSettingsApi,
  type LoginPageSettingsApi,
} from '../../features/login-page-settings/api/login-page-settings.api';
import { plugins } from '../../plugins';
import { ApiError } from '../../shared/api/api-error';
import type { SessionAdapter } from '../../shared/auth/session-adapter';

const DEFAULT_TIMEOUT_MS = 30_000;

interface ApiClientConfig {
  baseUrl: string;
  fetchFn?: typeof fetch;
  requestTimeoutMs?: number;
  sessionAdapter: SessionAdapter;
}

/**
 * The bound `request` function plugins receive from `createApiClient`.
 * Already wraps auth-header injection, timeout, and error normalisation.
 * Exposed as a named export so plugin types have a stable import target.
 */
export type ApiRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Binary-response variant of {@link ApiRequest}. Reuses the same auth-header
 * injection + 401-refresh + timeout machinery as `request`, but reads the
 * success response as a `Blob` (e.g. a label PDF) instead of JSON/text. Errors
 * still normalize to `ApiError`.
 */
export type ApiBlobRequest = (path: string, init?: RequestInit) => Promise<Blob>;

/**
 * A downloaded file together with the name the server chose for it
 * (`Content-Disposition`, exposed to the browser by the API's CORS config).
 * `filename` is `null` when the response named none.
 */
export interface ApiFileResponse {
  blob: Blob;
  filename: string | null;
}

/** {@link ApiBlobRequest} that also reports the server-chosen filename (CSV exports, #3590). */
export type ApiFileRequest = (path: string, init?: RequestInit) => Promise<ApiFileResponse>;

/**
 * Streaming variant of {@link ApiRequest}. Same auth-header injection,
 * 401-refresh and `ApiError` normalisation as `request`, but it hands the
 * caller the undrained `ReadableStream` body instead of parsing it - the shape
 * an NDJSON route needs (`POST .../categories/resolve-stream`, #2211), where
 * the point is to read lines as they land rather than to await the last one.
 *
 * It deliberately arms NO wall-clock timeout. `DEFAULT_TIMEOUT_MS` exists to
 * bound a request that should have answered by now; a stream is the opposite
 * case - it is expected to stay open for minutes, proves itself alive with
 * keep-alive lines, and reports a mid-run failure inside the body. Aborting it
 * on a clock would recreate exactly the 30 s cliff the streamed route was added
 * to remove. Cancellation is therefore the caller's: pass `init.signal` and
 * abort it on unmount.
 *
 * Dropping the wall clock does not mean dropping liveness. The reader that
 * drains the body owns an IDLE ceiling instead - see
 * `RESOLVE_CATEGORY_STREAM_IDLE_TIMEOUT_MS` in
 * `features/listings/api/listings.api.ts` - so a socket that opens and then goes
 * silent still fails with a retryable error rather than hanging forever.
 */
export type ApiStreamRequest = (
  path: string,
  init?: RequestInit,
) => Promise<ReadableStream<Uint8Array>>;

/**
 * Ceiling on time-to-first-byte for a streamed request. Generous, because the
 * server answers before its first marketplace call (it resolves the connection
 * first, precisely so the head is not held behind one), but finite: without it
 * `timeout: false` leaves a pre-header stall unbounded.
 */
export const STREAM_HEAD_TIMEOUT_MS = 20_000;

/**
 * Plugin-augmentable surface. Empty by default; each plugin extends it
 * via `declare module '../../app/api/api-client'` (see the allegro plugin
 * for the canonical pattern). The empty form is the documented TS shape
 * for declaration-merging seams. `@typescript-eslint/no-empty-interface`
 * is not enabled in the repo's eslint config (verified 2026-05-11), so no
 * inline disable is needed; if the rule is added later, this is the line
 * to exempt.
 */
export interface PluginApiNamespaces {}

export interface CoreApiClient {
  adapters: AdaptersApi;
  aiProviderSettings: AiProviderSettingsApi;
  analytics: AnalyticsApi &
    TopProductsApi &
    AnalyticsCoverageApi &
    AnalyticsRemediationApi &
    AnalyticsTaxCoverageApi &
    AnalyticsMatchingCoverageApi &
    MarginAnalyticsApi &
    AnalyticsExportApi;
  analyticsSettings: AnalyticsSettingsApi;
  giftReport: GiftReportApi;
  releaseState: ReleaseStateApi;
  analyticsTrust: AnalyticsTrustApi;
  auth: AuthApi;
  connections: ConnectionsApi;
  content: ContentApi;
  currencySettings: CurrencySettingsApi;
  cursors: CursorsApi;
  customers: CustomersApi;
  buyerBlocklist: BuyerBlocklistApi;
  fiscalization: FiscalizationApi;
  health: HealthApi;
  inventory: InventoryApi;
  invoicing: InvoicingApi;
  listings: ListingsApi;
  priceChanges: PriceChangesApi;
  pricingSync: PricingSyncApi;
  mailboxes: MailboxesApi;
  automations: AutomationsApi;
  buyerData: BuyerDataApi;
  buyerEmails: BuyerEmailsApi;
  buyerMessages: BuyerMessagesApi;
  mcpTokens: McpTokensApi;
  savedViews: SavedViewsApi;
  operationalSettings: OperationalSettingsApi;
  orders: OrdersApi;
  posthogSettings: PosthogSettingsApi;
  products: ProductsApi;
  bundles: BundlesApi;
  salesSpaces: SalesSpacesApi;
  gifts: GiftsApi;
  promotions: PromotionsApi;
  promptTemplates: PromptTemplatesApi;
  mappings: MappingsApi;
  request: ApiRequest;
  requestBlob: ApiBlobRequest;
  requestFile: ApiFileRequest;
  requestStream: ApiStreamRequest;
  returns: ReturnsApi;
  returnGifts: ReturnGiftsApi;
  returnReceive: ReturnReceiveApi;
  returnRefundPayment: ReturnRefundPaymentApi;
  salesDocumentList: SalesDocumentListApi;
  salesDocumentBatch: SalesDocumentBatchApi;
  salesDocumentRules: SalesDocumentRulesApi;
  deliveryOnDocuments: DeliveryOnDocumentsApi;
  giftDocuments: GiftDocumentsApi;
  sourcingRules: SourcingRulesApi;
  routingDryRun: RoutingDryRunApi;
  fulfillmentAuthority: FulfillmentAuthorityApi;
  fulfillment: FulfillmentApi;
  bench: BenchApi;
  shipments: ShipmentsApi;
  syncJobs: SyncJobsApi;
  streamDeadLetters: StreamDeadLettersApi;
  system: SystemApi;
  loginPageSettings: LoginPageSettingsApi;
  users: UsersApi;
  webhookDeliveries: WebhookDeliveriesApi;
}

export type ApiClient = CoreApiClient & PluginApiNamespaces;

function buildUrl(baseUrl: string, path: string): string {
  // Root-absolute paths intentionally resolve against the base ORIGIN, so the
  // `/v1` version segment (#1133) must live in the path, not the base URL.
  return new URL(withApiVersion(path), `${baseUrl.replace(/\/$/, '')}/`).toString();
}

async function readResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }

  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    return response.json() as Promise<unknown>;
  }

  return response.text();
}

export function createApiClient({
  baseUrl,
  fetchFn = fetch,
  requestTimeoutMs = DEFAULT_TIMEOUT_MS,
  sessionAdapter,
}: ApiClientConfig): ApiClient {
  function buildHeaders(init: RequestInit, accessToken: string | null): Headers {
    const headers = new Headers(init.headers);
    // Only the default - a streaming caller sets `Accept: application/x-ndjson`
    // and must not have it overwritten here.
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (
      init.body !== undefined &&
      !(init.body instanceof FormData) &&
      !headers.has('Content-Type')
    ) {
      headers.set('Content-Type', 'application/json');
    }
    if (accessToken !== null) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }
    // The API ignores it today; it lets server-side features (e-mails, PDFs)
    // follow the operator's language later without a frontend change.
    if (!headers.has('Accept-Language')) {
      headers.set('Accept-Language', getBcp47Locale(getLocale()));
    }
    return headers;
  }

  async function fetchWith(
    path: string,
    init: RequestInit,
    accessToken: string | null,
    signal: AbortSignal,
  ): Promise<Response> {
    return fetchFn(buildUrl(baseUrl, path), {
      ...init,
      credentials: 'include',
      headers: buildHeaders(init, accessToken),
      signal,
    });
  }

  /**
   * Shared transport: token fetch → fetch → timeout → single 401-refresh-retry
   * → error normalisation. Returns the raw OK `Response` for the caller to read
   * however it needs (JSON/text vs blob). `request` and `requestBlob` differ
   * ONLY in how they consume that body — all auth/refresh/timeout/error
   * machinery lives here so the two paths can't drift.
   */
  async function execute(
    path: string,
    init: RequestInit,
    options: { timeout: boolean } = { timeout: true },
  ): Promise<Response> {
    const accessToken = await sessionAdapter.getAccessToken();

    // `timeout: false` is the streaming opt-out (see `ApiStreamRequest`): a body
    // that is meant to stay open has no deadline to miss, so no timer is armed
    // and only `init.signal` can cancel the call.
    const controller = new AbortController();
    const timeoutId = options.timeout
      ? setTimeout(() => {
          controller.abort();
        }, requestTimeoutMs)
      : null;
    const clearRequestTimeout = (): void => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    };
    const signal = init.signal
      ? AbortSignal.any([controller.signal, init.signal])
      : controller.signal;

    try {
      let response = await fetchWith(path, init, accessToken, signal);

      // 401 → refresh (#710) → retry once. The refresh path itself uses
      // the cookie + CSRF header but no Authorization header, so it
      // can't trigger its own retry loop. Adapters without
      // `refresh()` (e.g. NoopSessionAdapter) skip the retry.
      if (response.status === 401 && sessionAdapter.refresh) {
        const fresh = await sessionAdapter.refresh();
        if (fresh) {
          response = await fetchWith(path, init, fresh, signal);
        }
      }

      clearRequestTimeout();

      if (!response.ok) {
        // Error bodies are JSON/text on every endpoint (even binary ones) —
        // normalise to the shared `ApiError` shape before the caller reads
        // the success body.
        const payload = await readResponseBody(response);
        throw ApiError.fromResponse(response, payload);
      }

      return response;
    } catch (error) {
      clearRequestTimeout();

      if (error instanceof ApiError) {
        throw error;
      }

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw ApiError.fromTimeout(path);
      }

      throw ApiError.fromNetworkFailure(error);
    }
  }

  const request: ApiRequest = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await execute(path, init);
    return (await readResponseBody(response)) as T;
  };

  const requestBlob: ApiBlobRequest = async (path: string, init: RequestInit = {}): Promise<Blob> => {
    const response = await execute(path, init);
    return response.blob();
  };

  const requestFile: ApiFileRequest = async (
    path: string,
    init: RequestInit = {},
  ): Promise<ApiFileResponse> => {
    const response = await execute(path, init);
    return {
      blob: await response.blob(),
      filename: parseContentDispositionFilename(response.headers.get('Content-Disposition')),
    };
  };

  const requestStream: ApiStreamRequest = async (
    path: string,
    init: RequestInit = {},
  ): Promise<ReadableStream<Uint8Array>> => {
    // Two different stalls need two different bounds. Once the body exists, the
    // reader's idle ceiling covers a socket that goes quiet (the backend sends a
    // keep-alive line, so silence is diagnosable). BEFORE that, there is no
    // reader yet and `timeout: false` has removed the ordinary deadline, so a
    // server that accepts the connection and never answers would hang the caller
    // with no error and nothing to retry. This bound covers only that window: it
    // is armed until the response head arrives and then dropped, so a legitimate
    // batch that streams for minutes is never cut off.
    const headTimeout = new AbortController();
    const headTimer = setTimeout(() => {
      headTimeout.abort();
    }, STREAM_HEAD_TIMEOUT_MS);
    const signal = init.signal
      ? AbortSignal.any([headTimeout.signal, init.signal])
      : headTimeout.signal;
    let response: Response;
    try {
      response = await execute(path, { ...init, signal }, { timeout: false });
    } catch (error) {
      if (headTimeout.signal.aborted) {
        // Surfaced as a timeout on the shared error type so the caller's existing
        // retry branch handles it, rather than as a bare abort the caller would
        // mistake for its own cancellation.
        throw ApiError.fromTimeout(path);
      }
      throw error;
    } finally {
      clearTimeout(headTimer);
    }
    if (response.body === null) {
      // A 2xx with no body is not a stream the caller can read; surfacing it as
      // an `ApiError` keeps every failure on the one type callers already
      // branch on rather than adding a second null-shaped outcome.
      throw new ApiError(getMessages('ui').apiError.noReadableBody, response.status, { path });
    }
    return response.body;
  };

  const core: CoreApiClient = {
    adapters: createAdaptersApi(request),
    aiProviderSettings: createAiProviderSettingsApi(request),
    analytics: {
      ...createAnalyticsApi(request),
      ...createTopProductsApi(request),
      ...createAnalyticsCoverageApi(request),
      ...createAnalyticsRemediationApi(request),
      ...createAnalyticsTaxCoverageApi(request),
      ...createAnalyticsMatchingCoverageApi(request),
      ...createMarginAnalyticsApi(request),
      ...createAnalyticsExportApi(requestFile),
    },
    analyticsSettings: createAnalyticsSettingsApi(request),
    giftReport: createGiftReportApi(request),
    releaseState: createReleaseStateApi(request),
    analyticsTrust: createAnalyticsTrustApi(request),
    auth: createAuthApi(request),
    connections: createConnectionsApi(request),
    content: createContentApi(request),
    currencySettings: createCurrencySettingsApi(request),
    cursors: createCursorsApi(request),
    customers: createCustomersApi(request),
    buyerBlocklist: createBuyerBlocklistApi(request),
    fiscalization: createFiscalizationApi(request),
    health: createHealthApi(request),
    inventory: createInventoryApi(request),
    invoicing: createInvoicingApi(request, requestBlob),
    listings: createListingsApi(request, requestStream),
    priceChanges: createPriceChangesApi(request),
    pricingSync: createPricingSyncApi(request),
    mailboxes: createMailboxesApi(request),
    mcpTokens: createMcpTokensApi(request),
    savedViews: createSavedViewsApi(request),
    mappings: createMappingsApi(request),
    operationalSettings: createOperationalSettingsApi(request),
    orders: createOrdersApi(request, requestBlob),
    posthogSettings: createPosthogSettingsApi(request),
    products: createProductsApi(request),
    bundles: createBundlesApi(request),
    salesSpaces: createSalesSpacesApi(request),
    gifts: createGiftsApi(request),
    promotions: createPromotionsApi(request),
    promptTemplates: createPromptTemplatesApi(request),
    request,
    requestBlob,
    requestFile,
    requestStream,
    salesDocumentList: createSalesDocumentListApi(request),
    salesDocumentBatch: createSalesDocumentBatchApi(request),
    salesDocumentRules: createSalesDocumentRulesApi(request),
    deliveryOnDocuments: createDeliveryOnDocumentsApi(request),
    giftDocuments: createGiftDocumentsApi(request),
    sourcingRules: createSourcingRulesApi(request),
    routingDryRun: createRoutingDryRunApi(request),
    automations: createAutomationsApi(request),
    buyerData: createBuyerDataApi(request),
    buyerEmails: createBuyerEmailsApi(request),
    buyerMessages: createBuyerMessagesApi(request),
    fulfillmentAuthority: createFulfillmentAuthorityApi(request),
    fulfillment: createFulfillmentApi(request),
    bench: createBenchApi(request, requestBlob),
    returns: createReturnsApi(request),
    returnGifts: createReturnGiftsApi(request),
    returnReceive: createReturnReceiveApi(request),
    returnRefundPayment: createReturnRefundPaymentApi(request),
    shipments: createShipmentsApi(request, requestBlob),
    syncJobs: createSyncJobsApi(request),
    streamDeadLetters: createStreamDeadLettersApi(request),
    system: createSystemApi(request),
    loginPageSettings: createLoginPageSettingsApi(request),
    users: createUsersApi(request),
    webhookDeliveries: createWebhookDeliveriesApi(request),
  };

  const pluginNamespaces: Partial<PluginApiNamespaces> = {};
  for (const plugin of plugins) {
    if (plugin.build?.apiNamespaces) {
      Object.assign(pluginNamespaces, plugin.build.apiNamespaces(request));
    }
  }

  // Single boundary cast. The structural shape is guaranteed by the union of
  // CoreApiClient (built above) and PluginApiNamespaces (augmented at compile
  // time). Caveat the cast hides: declaration merging makes TS believe every
  // augmented key is present, but the runtime presence depends on each plugin
  // returning the right shape from `apiNamespaces`. A plugin that declares
  // `allegro: AllegroApi` but forgets to return `{ allegro: … }` produces a
  // type-checking `client.allegro` that is actually `undefined` at runtime —
  // surfaces only at the call site.
  return { ...core, ...pluginNamespaces } as ApiClient;
}
