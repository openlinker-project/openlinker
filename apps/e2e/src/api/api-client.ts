/**
 * Node API client
 *
 * A typed, framework-free HTTP client for the OpenLinker REST API, used by E2E
 * setup / verification / job-triggering code (the "node" auth path). Unlike the
 * browser (which uses a memory access token + HttpOnly refresh cookie + CSRF),
 * this client authenticates once via `POST /auth/login` and sends the returned
 * bearer token on every subsequent request — no cookie/CSRF dance.
 *
 * All paths are version-neutral at the call site; the client prepends the `/v1`
 * segment (mirroring the FE `withApiVersion` helper) so callers pass `/orders`,
 * not `/v1/orders`.
 *
 * @module api
 */
import { ApiError } from './api-error';
import type {
  SourceFulfillmentView,
  FulfillmentWorkPage,
  AutomationRuleView,
  AutomationRuleWriteInput,
  BuyerEmailDeliveryView,
  MailboxListView,
  MailboxView,
  MailboxWriteInput,
  DocumentEmailDeliveryView,
  AnalyticsCoverageView,
  AnalyticsRangeQuery,
  AnalyticsRemediationRun,
  AnalyticsSettingsView,
  CurrencyMismatchOrder,
  CurrencySettingsView,
  ProductMatchingOrder,
  TaxCoverageOrder,
  TaxRerunBackfillResult,
  UpdateAnalyticsSettingsInput,
  ProductContentState,
  ApproveUserInput,
  UserSummary,
  BulkBatchSummary,
  ProductOfferStatus,
  DescriptionFormatView,
  BulkIssueInvoicesInput,
  BulkIssueInvoicesResult,
  CancelShipmentResult,
  CategoryMappingInput,
  CategoryParameter,
  CategoryParametersResponse,
  Connection,
  ConnectionFilters,
  ConnectionPricingSync,
  CreateConnectionInput,
  ShippingServiceOption,
  ConnectionSyncStatus,
  UpdateConnectionInput,
  InstallWebhooksResult,
  DispatchResult,
  EnqueueSyncJobInput,
  EnqueueSyncJobResponse,
  GenerateLabelInput,
  InboundWebhookResult,
  ListWebhookDeliveriesQuery,
  InternalHealthResponse,
  InventoryAvailability,
  InventoryAvailabilityResponse,
  InvoiceRecord,
  InvoicingBankAccount,
  IssueCorrectionInput,
  IssueInvoiceInput,
  IssuedDocumentContent,
  ListInvoicesQuery,
  ListListingsQuery,
  ListOrdersQuery,
  ListProductsQuery,
  ListStockMovementsQuery,
  ListUsersQuery,
  LoginResponse,
  MarkInvoicePaidInput,
  MarketplaceOffer,
  MeResponse,
  OfferCreationStatus,
  OfferMapping,
  OrderHealthSummary,
  StockCorrectionInput,
  StockCorrectionOutcome,
  StockCorrectionResult,
  StockCorrectionConflict,
  StockCorrectionTarget,
  StockMovement,
  OrderRecord,
  Paginated,
  PickupPoint,
  PickupPointSearchQuery,
  Product,
  ProductVariant,
  RawResponse,
  RawTextResponse,
  ConnectionTestResult,
  ListShipmentsQuery,
  RegisterInput,
  RotateWebhookSecretResponse,
  RoutingRule,
  RoutingRuleInput,
  SalesDocumentCountryAcknowledgment,
  SalesDocumentCountryDefault,
  SalesDocumentMarketsResponse,
  SalesDocumentRule,
  AcceptedFiscalRegistration,
  FiscalRegistrationProgressView,
  FiscalRegistrationRecordSummary,
  SendInvoiceEmailInput,
  SendInvoiceEmailResult,
  Shipment,
  SyncJob,
  SyncJobListQuery,
  SyncJobListResponse,
  SystemConfig,
  UserListResponse,
  WebhookDeliverySummary,
  SalesDocumentBatchOverview,
  SalesDocumentBatchRun,
  SalesDocumentBatchRunDetail,
  OrderSyncStartInput,
  CourierHandover,
  CourierHandoverResult,
  CourierPickup,
  PickupCapabilities,
  PickupWindow,
  PickupWindowsAnswer,
} from './api.types';

const API_VERSION_PREFIX = '/v1';

export interface ApiClientOptions {
  /** REST API base ORIGIN, e.g. `http://localhost:3000` (no `/v1`). */
  baseUrl: string;
  /** Per-request timeout in ms. */
  requestTimeoutMs?: number;
}

function withApiVersion(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (normalized === API_VERSION_PREFIX || normalized.startsWith(`${API_VERSION_PREFIX}/`)) {
    return normalized;
  }
  return `${API_VERSION_PREFIX}${normalized}`;
}

function buildQuery(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  return query.length > 0 ? `?${query}` : '';
}

const DEFAULT_TIMEOUT_MS = 30_000;

export class ApiClient {
  private accessToken: string | null = null;

  private credentials: { username: string; password: string } | null = null;

  private reloginPromise: Promise<void> | null = null;

  private readonly baseUrl: string;

  private readonly requestTimeoutMs: number;

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** Whether a bearer token has been acquired. */
  get isAuthenticated(): boolean {
    return this.accessToken !== null;
  }

  /** Authenticate and cache the bearer token for subsequent requests. */
  async login(username: string, password: string): Promise<void> {
    const result = await this.request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      skipAuth: true,
    });
    this.accessToken = result.access_token;
    this.credentials = { username, password };
  }

  /**
   * Re-acquire the bearer token after a 401 (single-flight: concurrent 401s
   * share one login call). OL access tokens expire after ~15 minutes, which is
   * shorter than the attended run's purchase pause — without this, every
   * post-pause call would 401 and pollers would mask it as a timeout.
   */
  private relogin(): Promise<void> {
    if (!this.credentials) {
      return Promise.reject(new Error('Cannot re-login: no credentials captured (call login first)'));
    }
    this.reloginPromise ??= this.login(this.credentials.username, this.credentials.password).finally(
      () => {
        this.reloginPromise = null;
      },
    );
    return this.reloginPromise;
  }

  /**
   * `fetch()` with the client's per-request timeout applied via an
   * `AbortController` (aborts + always clears the timer). The single place the
   * timeout plumbing lives — every request path funnels through here so the
   * `setTimeout`/`finally clearTimeout` dance can't drift between methods.
   */
  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Headers with the bearer `Authorization` set when a token has been acquired. */
  private authHeaders(extra?: HeadersInit): Headers {
    const headers = new Headers(extra);
    if (this.accessToken !== null) {
      headers.set('Authorization', `Bearer ${this.accessToken}`);
    }
    return headers;
  }

  /**
   * Raw fetch that re-logins once on a 401 (shared by the binary/text paths
   * that don't parse JSON or throw `ApiError`). `drain` frees the socket by
   * reading the 401 body in the kind the caller will read (text vs arrayBuffer)
   * before the retry, which re-issues the request with a freshly-minted token.
   * Retries at most once — a 401 on the retried request is returned as-is.
   */
  private async fetchRawWithRelogin(
    url: string,
    init: RequestInit,
    drain: (response: Response) => Promise<unknown>,
  ): Promise<Response> {
    const response = await this.fetchWithTimeout(url, { ...init, headers: this.authHeaders(init.headers) });
    if (response.status === 401 && this.credentials) {
      await drain(response);
      await this.relogin();
      return this.fetchWithTimeout(url, { ...init, headers: this.authHeaders(init.headers) });
    }
    return response;
  }

  private async request<T>(
    path: string,
    init: RequestInit & { skipAuth?: boolean } = {},
    isRetryAfterRelogin = false,
  ): Promise<T> {
    const { skipAuth, ...requestInit } = init;
    const method = requestInit.method ?? 'GET';
    const headers = skipAuth ? new Headers(requestInit.headers) : this.authHeaders(requestInit.headers);
    headers.set('Accept', 'application/json');
    if (requestInit.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await this.fetchWithTimeout(`${this.baseUrl}${withApiVersion(path)}`, {
      ...requestInit,
      headers,
    });

    const raw = await response.text();
    const body: unknown = raw.length > 0 ? this.tryParseJson(raw) : undefined;

    if (!response.ok) {
      // Expired access token: re-login once with the captured credentials and
      // retry the request. Never loops — a 401 on the retried request throws.
      if (response.status === 401 && !skipAuth && !isRetryAfterRelogin && this.credentials) {
        await this.relogin();
        return this.request<T>(path, init, true);
      }
      throw new ApiError(response.status, method, path, body);
    }

    return body as T;
  }

  private tryParseJson(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }

  /**
   * Fetch a binary endpoint and retain the decoded text body alongside the
   * usual metadata — used where an assertion needs to inspect the actual
   * bytes (e.g. grepping the FA(3) source XML for specific elements), unlike
   * `requestRaw` which drains and discards the body.
   */
  private async requestRawText(path: string): Promise<RawTextResponse> {
    const response = await this.fetchRawWithRelogin(
      `${this.baseUrl}${withApiVersion(path)}`,
      {},
      (r) => r.text(),
    );
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type'),
      byteLength: Buffer.byteLength(text, 'utf-8'),
      text,
    };
  }

  /**
   * Fetch a binary endpoint (label PDF, UPO/XML) and report metadata only. The
   * body is drained but not returned — the E2E assertions care that bytes exist
   * and the content-type is right, not the document contents.
   */
  private async requestRaw(path: string): Promise<RawResponse> {
    const response = await this.fetchRawWithRelogin(
      `${this.baseUrl}${withApiVersion(path)}`,
      {},
      (r) => r.arrayBuffer(),
    );
    const buffer = await response.arrayBuffer();
    return {
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type'),
      byteLength: buffer.byteLength,
    };
  }

  /**
   * POST variant of `requestRaw` for binary command endpoints (the handover
   * protocol) — same metadata-only contract (bytes exist + content-type), just
   * with a JSON request body. Kept separate from the JSON `request<T>` path
   * because the response here is never JSON.
   */
  private async requestRawPost(path: string, body: unknown): Promise<RawResponse> {
    const response = await this.fetchRawWithRelogin(
      `${this.baseUrl}${withApiVersion(path)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      (r) => r.arrayBuffer(),
    );
    const buffer = await response.arrayBuffer();
    return {
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type'),
      byteLength: buffer.byteLength,
    };
  }

  /**
   * The authenticated user's role + derived permissions (GET /auth/me).
   * Throws `ApiError` with status 401 when the client is not authenticated.
   */
  me(): Promise<MeResponse> {
    return this.request<MeResponse>('/auth/me');
  }

  // ── Health ──────────────────────────────────────────────────────────────
  health = {
    liveness: (): Promise<InternalHealthResponse> =>
      this.request<InternalHealthResponse>('/health'),
    devStack: (): Promise<unknown> => this.request<unknown>('/health/dev-stack'),
  };

  // ── System (public) ───────────────────────────────────────────────────────
  system = {
    /** Public runtime flags (demoMode, …). No auth header sent. */
    config: (): Promise<SystemConfig> =>
      this.request<SystemConfig>('/system/config', { skipAuth: true }),
  };

  // ── Webhooks ──────────────────────────────────────────────────────────────
  webhooks = {
    /**
     * Fire a raw inbound webhook at the version-NEUTRAL ingress
     * `/webhooks/:provider/:connectionId` (no `/v1` prefix, no auth header) —
     * exactly the URL an external platform posts to. The raw body string and
     * signature headers are supplied by the caller (see `support/webhooks.ts`),
     * so the request is byte-identical to a real platform delivery. Never throws
     * on non-2xx — returns the status so the spec can assert 202 / 401 itself.
     */
    sendInbound: async (
      provider: string,
      connectionId: string,
      rawBody: string,
      headers: Record<string, string>,
    ): Promise<InboundWebhookResult> => {
      const response = await this.fetchWithTimeout(
        `${this.baseUrl}/webhooks/${provider}/${connectionId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: rawBody,
        },
      );
      const raw = await response.text();
      return {
        status: response.status,
        ok: response.ok,
        body: raw.length > 0 ? this.tryParseJson(raw) : undefined,
      };
    },

    /** List recorded webhook deliveries (admin). Summary rows, no payload. */
    listDeliveries: (query?: ListWebhookDeliveriesQuery): Promise<Paginated<WebhookDeliverySummary>> =>
      this.request<Paginated<WebhookDeliverySummary>>(
        `/webhook-deliveries${buildQuery({
          provider: query?.provider,
          connectionId: query?.connectionId,
          eventType: query?.eventType,
          status: query?.status,
          since: query?.since,
          until: query?.until,
          limit: query?.limit,
          offset: query?.offset,
        })}`,
      ),
  };

  // ── Auth (registration) ───────────────────────────────────────────────────
  auth = {
    /**
     * Self-service registration (public). Resolves on 201; throws `ApiError`
     * on 403 (disabled), 409 (duplicate), or 429 (demo per-IP rate limit).
     */
    register: (input: RegisterInput): Promise<void> =>
      this.request<void>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
        skipAuth: true,
      }),
    /**
     * `GET /auth/me` — the currently authenticated user, resolved server-side
     * from THIS client's own bearer token. The one honest way to prove a
     * provisioned account's `id` (read back from the admin's user list) is
     * the same principal a login actually authenticates as, rather than two
     * independently-derived values that merely happen to both be non-null
     * (#3385 review).
     */
    me: (): Promise<UserSummary> => this.request<UserSummary>('/auth/me'),
  };

  // ── Users (admin only) ────────────────────────────────────────────────────
  users = {
    list: (query?: ListUsersQuery): Promise<UserListResponse> =>
      this.request<UserListResponse>(
        `/users${buildQuery({ status: query?.status, page: query?.page, pageSize: query?.pageSize })}`,
      ),
    /** Approve a pending registration with a role. Returns 204 (no body). */
    approve: (userId: string, roleBody: ApproveUserInput): Promise<void> =>
      this.request<void>(`/users/${userId}/approve`, {
        method: 'POST',
        body: JSON.stringify(roleBody),
      }),
    /**
     * Permanently delete a user (`DELETE /users/:id`, admin only, 204).
     *
     * Wired for the account sweep in `support/access-control.ts`: without it
     * every run left its `e2e-viewer-*` / `e2e-register-*` accounts behind on a
     * shared - possibly internet-reachable - demo stack, at least one of them an
     * ACTIVE `viewer`. Works on any non-admin account directly (no deactivate
     * step); 403 guards only self-deletion and the last admin.
     */
    delete: (userId: string): Promise<void> =>
      this.request<void>(`/users/${userId}`, { method: 'DELETE' }),
  };

  // ── Pack bench (#3342/#3343) ────────────────────────────────────────────
  bench = {
    /**
     * `GET /bench/work` — the install-WIDE worklist (unscoped by packer
     * identity, spec D2), used by the pack-bench mockup-parity spec to check
     * whether the worklist is genuinely empty before asserting the
     * not-routed empty state, since another connection's accepted work is
     * outside any one seed's control on a shared stack.
     */
    listWork: (): Promise<{ works: unknown[] }> =>
      this.request<{ works: unknown[] }>('/bench/work'),
  };

  // ── Fulfilment works (#3458) ────────────────────────────────────────────
  fulfillment = {
    /** `GET /fulfillment/works?orderId=` - the work objects routing made for one order. */
    listWorksForOrder: (orderId: string): Promise<FulfillmentWorkPage> =>
      this.request<FulfillmentWorkPage>(`/fulfillment/works${buildQuery({ orderId, limit: 50 })}`),
  };

  // ── Automations + buyer emails (#3554) ──────────────────────────────────
  automations = {
    /** `GET /automations?trigger=` — the rules on one trigger. */
    listByTrigger: (trigger: string): Promise<AutomationRuleView[]> =>
      this.request<AutomationRuleView[]>(`/automations?trigger=${encodeURIComponent(trigger)}`),
    /** `GET /automations/:id` — one rule, its full definition included. */
    getById: (ruleId: string): Promise<AutomationRuleView> =>
      this.request<AutomationRuleView>(`/automations/${ruleId}`),
    /** `POST /automations` - a new rule (#4472 e2e). */
    create: (body: AutomationRuleWriteInput & { moneyAcknowledged?: boolean }): Promise<AutomationRuleView> =>
      this.request<AutomationRuleView>('/automations', { method: 'POST', body: JSON.stringify(body) }),
    /** `DELETE /automations/:id`. */
    remove: (ruleId: string): Promise<void> =>
      this.request<void>(`/automations/${ruleId}`, { method: 'DELETE' }),
    /** `GET /automations/:id/runs` - the rule's recent firings, each with its step results. */
    runs: (ruleId: string): Promise<{ runs: Array<{ id: string; outcome: string; subjectId: string; steps: Array<Record<string, unknown>> }> }> =>
      this.request(`/automations/${ruleId}/runs`),
    /** `PUT /automations/:id` — a full replace; used to arm or disarm a rule. */
    replace: (ruleId: string, body: AutomationRuleWriteInput): Promise<AutomationRuleView> =>
      this.request<AutomationRuleView>(`/automations/${ruleId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
  };

  // ── Mailboxes (#4472) ─────────────────────────────────────────────────
  mailboxes = {
    /** `GET /mailer/mailboxes` — every mailbox, what uses it, and the account-email pick. */
    list: (): Promise<MailboxListView> => this.request<MailboxListView>('/mailer/mailboxes'),
    /** `POST /mailer/mailboxes` — add one; the password is stored encrypted. */
    create: (input: MailboxWriteInput): Promise<MailboxView> =>
      this.request<MailboxView>('/mailer/mailboxes', { method: 'POST', body: JSON.stringify(input) }),
    /** `DELETE /mailer/mailboxes/:id` — refused with 409 while anything sends from it. */
    remove: (mailboxId: string): Promise<void> =>
      this.request<void>(`/mailer/mailboxes/${mailboxId}`, { method: 'DELETE' }),
    /** `PUT /mailer/account-mailbox` — the mailbox for OpenLinker account emails. */
    setAccount: (mailboxId: string | null): Promise<{ accountMailboxId: string | null }> =>
      this.request<{ accountMailboxId: string | null }>('/mailer/account-mailbox', {
        method: 'PUT',
        body: JSON.stringify({ mailboxId }),
      }),
  };

  buyerEmails = {
    /** `GET /orders/:id/document-emails` — the order's manual sales-document emails (#3550). */
    documentEmailsForOrder: (internalOrderId: string): Promise<DocumentEmailDeliveryView[]> =>
      this.request<DocumentEmailDeliveryView[]>(`/orders/${internalOrderId}/document-emails`),
    /** `GET /invoices/:id/attachment` — what can be attached for the document (#3548). */
    invoiceAttachment: (invoiceId: string): Promise<{ state: string }> =>
      this.request<{ state: string }>(`/invoices/${invoiceId}/attachment`),
    /** `GET /orders/:id/buyer-emails` — the order's automatic buyer emails, newest first. */
    forOrder: (internalOrderId: string): Promise<BuyerEmailDeliveryView[]> =>
      this.request<BuyerEmailDeliveryView[]>(`/orders/${internalOrderId}/buyer-emails`),
  };

  // ── AI provider settings (admin only) ─────────────────────────────────────
  aiProviderSettings = {
    /** Admin-only read; the E2E specs assert only on the resolved/failed status. */
    get: (): Promise<unknown> => this.request<unknown>('/ai-provider-settings'),
  };

  // ── Connections ─────────────────────────────────────────────────────────
  connections = {
    list: (filters?: ConnectionFilters): Promise<Connection[]> =>
      this.request<Connection[]>(
        `/connections${buildQuery({ platformType: filters?.platformType, status: filters?.status })}`,
      ),
    getById: (connectionId: string): Promise<Connection> =>
      this.request<Connection>(`/connections/${connectionId}`),
    /** A channel's price rules (`GET`/`PATCH /connections/:id/pricing-sync`). */
    pricingSync: (connectionId: string): Promise<ConnectionPricingSync> =>
      this.request<ConnectionPricingSync>(`/connections/${connectionId}/pricing-sync`),
    updatePricingSync: (
      connectionId: string,
      input: Pick<ConnectionPricingSync, 'default'> & { sourceOverrides: Record<string, unknown> },
    ): Promise<ConnectionPricingSync> =>
      this.request<ConnectionPricingSync>(`/connections/${connectionId}/pricing-sync`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    /** Probe the connection (`POST /connections/:id/test`); a failed probe is a 200 with `success: false`. */
    test: (connectionId: string): Promise<ConnectionTestResult> =>
      this.request<ConnectionTestResult>(`/connections/${connectionId}/test`, { method: 'POST' }),
    /** Disable a connection (`PATCH /connections/:id/disable`); `archive` requires it first. */
    disable: (connectionId: string): Promise<Connection> =>
      this.request<Connection>(`/connections/${connectionId}/disable`, { method: 'PATCH' }),
    /** Create a connection (admin). Throws `ApiError` (400) on an invalid config/capability set. */
    create: (input: CreateConnectionInput): Promise<Connection> =>
      this.request<Connection>('/connections', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** Patch a connection (admin) — config, status, adapterKey, enabledCapabilities. */
    update: (connectionId: string, input: UpdateConnectionInput): Promise<Connection> =>
      this.request<Connection>(`/connections/${connectionId}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    /** `GET /connections/:id/sync-status` - queue health plus `orderSyncStartedAt` (#4228). */
    getSyncStatus: (connectionId: string): Promise<ConnectionSyncStatus> =>
      this.request<ConnectionSyncStatus>(`/connections/${connectionId}/sync-status`),
    /** `POST /connections/:id/order-sync/restart` - restart the order sync from a new start (#4228). */
    restartOrderSync: (connectionId: string, start: OrderSyncStartInput): Promise<unknown> =>
      this.request<unknown>(`/connections/${connectionId}/order-sync/restart`, {
        method: 'POST',
        body: JSON.stringify(start),
      }),
    /** Soft-delete a DISABLED connection (`PATCH /connections/:id/archive`); idempotent. */
    archive: (connectionId: string): Promise<unknown> =>
      this.request<unknown>(`/connections/${connectionId}/archive`, { method: 'PATCH' }),
    /**
     * Rotate the connection's webhook secret (admin). Returns the new plaintext
     * secret ONCE — the E2E webhook spec uses it to compute the OL-HMAC
     * signature an external platform would send.
     */
    rotateWebhookSecret: (connectionId: string): Promise<RotateWebhookSecretResponse> =>
      this.request<RotateWebhookSecretResponse>(
        `/connections/${connectionId}/webhooks/secret/rotate`,
        { method: 'POST' },
      ),
    /** Auto-provision webhook config on the external platform for this connection (#168, #583). */
    installWebhooks: (connectionId: string): Promise<InstallWebhooksResult> =>
      this.request<InstallWebhooksResult>(`/connections/${connectionId}/webhooks/install`, {
        method: 'POST',
      }),
  };

  // ── Products ────────────────────────────────────────────────────────────
  products = {
    list: (query?: ListProductsQuery): Promise<Paginated<Product>> =>
      this.request<Paginated<Product>>(
        `/products${buildQuery({ search: query?.search, limit: query?.limit, offset: query?.offset, connectionId: query?.connectionId })}`,
      ),
    getById: (productId: string): Promise<Product> =>
      this.request<Product>(`/products/${productId}`),
    listVariants: (productId: string): Promise<Paginated<ProductVariant>> =>
      this.request<Paginated<ProductVariant>>(`/products/${productId}/variants`),
  };

  // ── Bundle definitions (#4559) ───────────────────────────────────────────
  bundleDefinitions = {
    /** Make `variantId` a bundle of `components` (`POST /bundle-definitions`). */
    create: (variantId: string, components: { variantId: string; quantity: number }[]): Promise<unknown> =>
      this.request<unknown>('/bundle-definitions', {
        method: 'POST',
        body: JSON.stringify({ variantId, components }),
      }),
    /** Retire the bundle definition of `variantId`; the variant is a plain product again. */
    remove: (variantId: string): Promise<void> =>
      this.request<void>(`/bundle-definitions/${variantId}`, { method: 'DELETE' }),
  };

  // ── Content (per-product, per-channel descriptions) ─────────────────────
  content = {
    /**
     * Master + per-channel description state for a product (#2201).
     *
     * `channels` is what makes the Content tab's channel tabs exist - a channel
     * appears only when an active connection with `OfferFieldUpdater` has at
     * least one linked offer for the product. A spec that needs a channel editor
     * uses this to FIND such a product rather than assuming one exists, so it
     * skips cleanly on a stack where none does.
     */
    forProduct: (productId: string): Promise<ProductContentState> =>
      // `products/:id/content`, not `content/products/:id` - the controller is
      // mounted under the product resource (`content.controller.ts`).
      this.request<ProductContentState>(`/products/${productId}/content`),
  };

  // ── Inventory ───────────────────────────────────────────────────────────
  inventory = {
    availability: (variantIds: string[]): Promise<InventoryAvailability[]> =>
      this.request<InventoryAvailabilityResponse>(
        `/inventory/availability${buildQuery({ productVariantIds: variantIds.join(',') })}`,
      ).then((response) => response.items),
    correctionTarget: (variantId: string): Promise<StockCorrectionTarget> =>
      this.request<StockCorrectionTarget>(`/inventory/${variantId}/correction-target`),
    /**
     * Correct one variant's stock in its product master. A refusal decided
     * BEFORE the master (409: insufficient-stock, confirmation-required, ...)
     * is returned as a `conflict` rather than thrown, because specs assert on
     * those bodies; every other failure still throws `ApiError`.
     */
    correct: async (
      variantId: string,
      input: StockCorrectionInput,
    ): Promise<StockCorrectionOutcome> => {
      try {
        const result = await this.request<StockCorrectionResult>(
          `/inventory/${variantId}/adjust`,
          { method: 'POST', body: JSON.stringify(input) },
        );
        return { kind: 'result', result };
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          return { kind: 'conflict', conflict: error.body as StockCorrectionConflict };
        }
        throw error;
      }
    },
    movements: (query?: ListStockMovementsQuery): Promise<Paginated<StockMovement>> =>
      this.request<Paginated<StockMovement>>(
        `/inventory/movements${buildQuery({
          productVariantId: query?.productVariantId,
          kind: query?.kind,
          limit: query?.limit,
        })}`,
      ),
  };

  // ── Listings (offers) ───────────────────────────────────────────────────
  listings = {
    /**
     * Force a live read of one offer's status from the channel, which also
     * refreshes its commercial snapshot (#1760/#2024).
     *
     * Without this a caller reads whatever the hourly rolling scan last wrote,
     * so a freshly propagated quantity would not be visible for up to an hour.
     */
    refreshOfferStatus: (
      connectionId: string,
      externalOfferId: string,
      internalVariantId: string,
    ): Promise<{ publicationStatus: string | null }> =>
      this.request<{ publicationStatus: string | null }>(
        `/listings/connections/${connectionId}/offers/${encodeURIComponent(
          externalOfferId,
        )}/refresh-status`,
        { method: 'POST', body: JSON.stringify({ internalVariantId }) },
      ),

    /**
     * The persisted live status of every offer mapped to a product's variants,
     * with the refusals the channel reported (#1760/#2231). Read after
     * `refreshOfferStatus` to see what the channel said, not only its status.
     */
    productOfferStatus: (
      productId: string,
      connectionId: string,
    ): Promise<ProductOfferStatus[]> =>
      this.request<ProductOfferStatus[]>(
        `/listings/products/${encodeURIComponent(productId)}/offer-status?connectionId=${connectionId}`,
      ),

    /**
     * A bulk offer-creation batch and its per-record failure reasons.
     *
     * A batch whose every job is rejected still exists and reports its reason
     * here; callers waiting only on the downstream effect (offer mappings)
     * would otherwise see nothing but a timeout.
     */
    bulkBatch: (batchId: string): Promise<BulkBatchSummary> =>
      this.request<BulkBatchSummary>(`/listings/bulk-create/${batchId}`),
    /**
     * The destination's category projection, one level from the root (#1979).
     *
     * Used as a precondition, not as data: the wizard's row editor cannot resolve
     * a category when this is empty, so a spec that must open that editor skips
     * with a reason naming the empty projection instead of failing deep inside a
     * category browser. `null` when the API predates the route.
     */
    taxonomyCategories: async (connectionId: string): Promise<unknown[] | null> => {
      try {
        return await this.request<unknown[]>(
          `/listings/connections/${connectionId}/taxonomy/categories`,
        );
      } catch (error) {
        // ONLY a 404 means "this API does not have the route". Swallowing every
        // status would turn a 500 or an expired token into "old stack", and the
        // caller would skip with a reason that is not true. A 404 is also what an
        // unknown connection returns, which is why callers pass a world-resolved
        // id rather than a literal.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    /**
     * The destination's declared description format (ADR-046), or `null` ONLY when
     * the API has no such route.
     *
     * The `null` is a capability probe, not an error channel: a stack whose API is
     * older than the contract builds its publish payload with the PREVIOUS
     * builder, so an assertion there would pass or fail for reasons unrelated to
     * the format. Every other failure propagates.
     */
    descriptionFormat: async (connectionId: string): Promise<DescriptionFormatView | null> => {
      try {
        return await this.request<DescriptionFormatView>(
          `/listings/connections/${connectionId}/description-format`,
        );
      } catch (error) {
        // Same rule as above, and it matters more here: this endpoint is what the
        // ADR-046 assertions gate on, so reclassifying a 500 as "predates the
        // endpoint" would let the whole suite go green against a broken contract.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    list: (query?: ListListingsQuery): Promise<Paginated<OfferMapping>> =>
      this.request<Paginated<OfferMapping>>(
        `/listings${buildQuery({
          connectionId: query?.connectionId,
          platformType: query?.platformType,
          internalId: query?.internalId,
          search: query?.search,
          limit: query?.limit,
          offset: query?.offset,
        })}`,
      ),
    getById: (id: string): Promise<OfferMapping> =>
      this.request<OfferMapping>(`/listings/${id}`),
    /** Adapter-fetched live offer (category id + price + qty + status). */
    getOffer: (id: string): Promise<MarketplaceOffer> =>
      this.request<MarketplaceOffer>(`/listings/${id}/offer`),
    /** Category parameter directory (offer- + product-section) for a connection. */
    categoryParameters: (connectionId: string, categoryId: string): Promise<CategoryParameter[]> =>
      this.request<CategoryParametersResponse>(
        `/listings/connections/${connectionId}/categories/${categoryId}/parameters`,
      ).then((response) => response.parameters),
    /** Bulk offer-creation batch progress: per-variant creation records. */
    getBulkBatch: (batchId: string): Promise<BulkBatchSummary> =>
      this.request<BulkBatchSummary>(`/listings/bulk-create/${batchId}`),
    /**
     * Offer-creation record detail, incl. the persisted request snapshot
     * (`request.overrides.parameters` = submitted category-parameter values).
     */
    getOfferCreationRecord: (
      connectionId: string,
      offerCreationRecordId: string,
    ): Promise<OfferCreationStatus> =>
      this.request<OfferCreationStatus>(
        `/listings/connections/${connectionId}/offers/creation/${offerCreationRecordId}`,
      ),
    /**
     * Destination-aware duplicate guard (#1837): reports which of the given
     * variant ids already have a listing on `connectionId` — an `Offer`
     * mapping for a marketplace, a `ShopProduct` mapping for a shop. This is
     * the ONLY API surface that reflects a shop publish: `GET /listings`
     * lists `Offer` (marketplace) mappings exclusively, and `GET /products`
     * never surfaces `ShopProduct` rows (a distinct identifier-mapping
     * entityType, keyed by variant id, not product id) — a shop-publish
     * result is otherwise invisible to this API client.
     */
    publishedVariants: (connectionId: string, variantIds: string[]): Promise<string[]> =>
      this.request<{ publishedVariantIds: string[] }>('/listings/published-variants', {
        method: 'POST',
        body: JSON.stringify({ connectionId, variantIds }),
      }).then((response) => response.publishedVariantIds),

    /**
     * Publish one variant to a shop connection
     * (`POST /listings/connections/:id/shop-publish`).
     *
     * Enqueues and returns immediately (202) - the `ShopProduct` mapping the
     * publish writes appears only once the job has run, so a caller waits by
     * polling `publishedVariants` above rather than by reading this result.
     */
    shopPublish: (
      connectionId: string,
      body: {
        internalVariantId: string;
        status: string;
        stock: number;
        /**
         * A money OBJECT, not a number: `PublishPriceDto` is
         * `{amount, currency}` and a bare number is rejected with
         * "nested property price must be either object or array".
         */
        price?: { amount: number; currency: string };
      },
    ): Promise<{ jobId: string; listingCreationRecordId: string }> =>
      this.request<{ jobId: string; listingCreationRecordId: string }>(
        `/listings/connections/${encodeURIComponent(connectionId)}/shop-publish`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
  };

  // ── Orders ──────────────────────────────────────────────────────────────
  orders = {
    /**
     * Ask the SOURCE marketplace what it says about the order (#3365).
     *
     * The only read in this client that reaches an external system's own view
     * of an order. Every other order assertion in the suite reads an
     * OpenLinker row.
     */
    sourceFulfillment: (internalOrderId: string): Promise<SourceFulfillmentView> =>
      this.request<SourceFulfillmentView>(`/orders/${internalOrderId}/source-fulfillment`),
    list: (query?: ListOrdersQuery): Promise<Paginated<OrderRecord>> =>
      this.request<Paginated<OrderRecord>>(
        `/orders${buildQuery({
          sourceConnectionId: query?.sourceConnectionId,
          syncStatus: query?.syncStatus,
          limit: query?.limit,
          offset: query?.offset,
          salesDocumentBlocked: query?.salesDocumentBlocked,
        })}`,
      ),
    getById: (internalOrderId: string): Promise<OrderRecord> =>
      this.request<OrderRecord>(`/orders/${internalOrderId}`),
    /** `POST /orders/:id/holds` - put the order on hold as the signed-in user (#4472 e2e). */
    placeHold: (internalOrderId: string, reason: string, note?: string): Promise<{ hold: { id: string } }> =>
      this.request<{ hold: { id: string } }>(`/orders/${internalOrderId}/holds`, {
        method: 'POST',
        body: JSON.stringify({ reason, ...(note ? { note } : {}) }),
      }),
    /** `POST /orders/:id/holds/:holdId/release` - lift it again. */
    releaseHold: (internalOrderId: string, holdId: string, note?: string): Promise<unknown> =>
      this.request<unknown>(`/orders/${internalOrderId}/holds/${holdId}/release`, {
        method: 'POST',
        body: JSON.stringify(note ? { note } : {}),
      }),
    /** Record a refund against an order (#2036); used to drive the DEF-26 gate. */
    recordRefund: (
      internalOrderId: string,
      input: { amount: string; currency: string; reason: string; note?: string; idempotencyKey?: string },
    ): Promise<{ id: string }> =>
      this.request<{ id: string }>(`/orders/${internalOrderId}/refunds`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /**
     * Per-health-bucket counts plus the orthogonal sales-document block count
     * (#929/#2100). Deliberately un-scoped here: the endpoint is not
     * self-filterable, so there is nothing to pass.
     */
    statusSummary: (): Promise<OrderHealthSummary> =>
      this.request<OrderHealthSummary>('/orders/status-summary'),
  };

  // ── Sales-document markets + routing (#2563 M10, ADR-066) ────────────────
  salesDocuments = {
    /** GET /sales-documents/markets — configured + detected markets, merged. */
    markets: (): Promise<SalesDocumentMarketsResponse> =>
      this.request<SalesDocumentMarketsResponse>('/sales-documents/markets'),
    /** PUT /sales-documents/country-defaults — insert-or-replace, keyed on (country, documentKind). */
    upsertCountryDefault: (input: {
      country: string;
      documentKind: string;
      connectionId: string;
    }): Promise<SalesDocumentCountryDefault> =>
      this.request<SalesDocumentCountryDefault>('/sales-documents/country-defaults', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    deleteCountryDefault: (id: string): Promise<void> =>
      this.request<void>(`/sales-documents/country-defaults/${id}`, { method: 'DELETE' }),
    acknowledgeNoDocument: (country: string): Promise<SalesDocumentCountryAcknowledgment> =>
      this.request<SalesDocumentCountryAcknowledgment>(
        `/sales-documents/countries/${country}/acknowledgment`,
        { method: 'PUT' },
      ),
    clearAcknowledgment: (country: string): Promise<void> =>
      this.request<void>(`/sales-documents/countries/${country}/acknowledgment`, {
        method: 'DELETE',
      }),
    /**
     * GET /sales-documents/rules?country= — the rules the ENGINE will read.
     * Used to read back a rule the composer saved through the browser, which is
     * the only evidence that a UI save reached persistence rather than a cache.
     */
    rules: (country: string): Promise<SalesDocumentRule[]> =>
      this.request<SalesDocumentRule[]>(`/sales-documents/rules${buildQuery({ country })}`),
    deleteRule: (ruleId: string): Promise<void> =>
      this.request<void>(`/sales-documents/rules/${ruleId}`, { method: 'DELETE' }),
    /** POST /sales-documents/rules - create a routing rule (#3585 golden path). */
    createRule: (input: {
      country: string;
      conditions: unknown[];
      documentKind: string;
      connectionId: string;
      effectiveFrom: string;
    }): Promise<SalesDocumentRule> =>
      this.request<SalesDocumentRule>('/sales-documents/rules', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  };

  // ── Batched sales-document issuing (#3583/#3585) ─────────────────────────
  salesDocumentBatches = {
    /** GET /sales-documents/batches/:connectionId - schedules, queue counts, running run. */
    overview: (connectionId: string): Promise<SalesDocumentBatchOverview> =>
      this.request<SalesDocumentBatchOverview>(`/sales-documents/batches/${connectionId}`),
    /** GET .../runs - newest first. */
    runs: (connectionId: string): Promise<{ runs: SalesDocumentBatchRun[]; total: number }> =>
      this.request<{ runs: SalesDocumentBatchRun[]; total: number }>(
        `/sales-documents/batches/${connectionId}/runs`,
      ),
    /** GET .../runs/:runId - each order's result and outcome. */
    run: (connectionId: string, runId: string): Promise<SalesDocumentBatchRunDetail> =>
      this.request<SalesDocumentBatchRunDetail>(
        `/sales-documents/batches/${connectionId}/runs/${runId}`,
      ),
  };

  // ── Fiscal registrations (#1908, ADR-042) ────────────────────────────────
  fiscalRegistrations = {
    /**
     * POST /fiscal-registrations — **202**, and the 202 is the whole contract:
     * the request is recorded and a `fiscalization.register` job enqueued, so a
     * success here never means the sale was registered. The cross-kind 409
     * (#2157/#3184) is raised HERE rather than by a job failing out of sight,
     * which is what makes it assertable from a spec.
     */
    register: (input: {
      connectionId: string;
      orderId: string;
    }): Promise<AcceptedFiscalRegistration> =>
      this.request<AcceptedFiscalRegistration>('/fiscal-registrations', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /**
     * GET /orders/:orderId/fiscal-registration - the poll target for a registration
     * that outlives the request that asked for it. A pure read: `progress` is
     * `registered` only once the provider accepted the sale, and `record` is null
     * while the job is still queued.
     */
    progress: (orderId: string, connectionId: string): Promise<FiscalRegistrationProgressView> =>
      this.request<FiscalRegistrationProgressView>(
        `/orders/${orderId}/fiscal-registration${buildQuery({ connectionId })}`,
      ),
    /** Every fiscal-registration record an order holds, newest first, across connections. */
    listForOrder: (orderId: string): Promise<FiscalRegistrationRecordSummary[]> =>
      this.request<FiscalRegistrationRecordSummary[]>(
        `/fiscal-registrations${buildQuery({ orderId })}`,
      ),
  };

  // ── Invoices ────────────────────────────────────────────────────────────
  invoices = {
    list: (query?: ListInvoicesQuery): Promise<Paginated<InvoiceRecord>> =>
      this.request<Paginated<InvoiceRecord>>(
        `/invoices${buildQuery({
          status: query?.status,
          connectionId: query?.connectionId,
          regulatoryStatus: query?.regulatoryStatus,
          limit: query?.limit,
          offset: query?.offset,
        })}`,
      ),
    getById: (invoiceId: string): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>(`/invoices/${invoiceId}`),
    getForOrder: (orderId: string, connectionId: string): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>(
        `/orders/${orderId}/invoice${buildQuery({ connectionId })}`,
      ),
    /**
     * Issue a fiscal document for an order (POST /invoices). The server
     * assembles lines/buyer from the order — the correct seam for the E2E flow
     * (the `invoicing.issue` job requires a fully pre-assembled payload).
     */
    issue: (input: IssueInvoiceInput): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>('/invoices', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** Amount/tax surface of an issued document (per-line net/VAT/gross, totals, buyer tax id). */
    getContent: (invoiceId: string): Promise<IssuedDocumentContent> =>
      this.request<IssuedDocumentContent>(`/invoices/${invoiceId}/content`),
    /** UPO / clearance confirmation document — bytes-only check. */
    getUpo: (invoiceId: string): Promise<RawResponse> =>
      this.requestRaw(`/invoices/${invoiceId}/upo`),
    /** Source FA(3) XML document — bytes-only check. */
    getSourceDocument: (invoiceId: string): Promise<RawResponse> =>
      this.requestRaw(`/invoices/${invoiceId}/document${buildQuery({ kind: 'source' })}`),
    /**
     * Source FA(3) XML document with its decoded text retained — used to grep
     * for specific elements (P_6 / P_8A / P_9A, #1529) rather than just the
     * byte-length proof `getSourceDocument` gives.
     */
    getSourceDocumentText: (invoiceId: string): Promise<RawTextResponse> =>
      this.requestRawText(`/invoices/${invoiceId}/document${buildQuery({ kind: 'source' })}`),
    /**
     * Bulk-issue invoices for a set of orders on one connection (#1355). Fans
     * out over the same single-order issue primitive `issue()` composes.
     */
    bulkIssue: (input: BulkIssueInvoicesInput): Promise<BulkIssueInvoicesResult> =>
      this.request<BulkIssueInvoicesResult>('/invoices/bulk-issue', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** Issue a correction (KOR) of an already-issued document (#1241). */
    correct: (invoiceId: string, input: IssueCorrectionInput): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>(`/invoices/${invoiceId}/correct`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** The authority's public verification link (KSeF KOD I), built server-side (DEF-02/03). */
    verificationLink: (invoiceId: string): Promise<{ url: string | null }> =>
      this.request<{ url: string | null }>(`/invoices/${invoiceId}/verification-link`),
    /** Re-send a rejected document to the tax authority (#1121). */
    resendToKsef: (invoiceId: string): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>(`/invoices/${invoiceId}/resend-to-ksef`, { method: 'POST' }),
    /** Trigger the provider to email the issued document to the buyer (#1353). */
    sendEmail: (invoiceId: string, input: SendInvoiceEmailInput = {}): Promise<SendInvoiceEmailResult> =>
      this.request<SendInvoiceEmailResult>(`/invoices/${invoiceId}/send-email`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** Push an authoritative "paid" state to the provider (#1362). */
    markPaid: (invoiceId: string, input: MarkInvoicePaidInput = {}): Promise<InvoiceRecord> =>
      this.request<InvoiceRecord>(`/invoices/${invoiceId}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  };

  // ── Invoicing: bank accounts (#1303 follow-up) ─────────────────────────────
  bankAccounts = {
    /** List the connection's provider bank accounts (Transfer invoices). */
    list: (connectionId: string): Promise<InvoicingBankAccount[]> =>
      this.request<InvoicingBankAccount[]>(`/connections/${connectionId}/bank-accounts`),
    /** Mark an account as the provider's own default. Returns 204 (no body). */
    setDefault: (connectionId: string, accountId: string): Promise<void> =>
      this.request<void>(`/connections/${connectionId}/bank-accounts/${accountId}/default`, {
        method: 'POST',
      }),
  };

  // ── Shipments ───────────────────────────────────────────────────────────
  shipments = {
    /**
     * The active shipment for an order, or `null` when it has none.
     *
     * The endpoint answers "no active shipment" with a 404, which `request`
     * turns into a throw — so the declared `| null` was unreachable and every
     * caller's absence-handling branch was dead. Only the 404 is swallowed;
     * any other failure still propagates.
     */
    active: async (orderId: string): Promise<Shipment | null> => {
      try {
        return await this.request<Shipment>(`/shipments/active${buildQuery({ orderId })}`);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    getById: (id: string): Promise<Shipment> => this.request<Shipment>(`/shipments/${id}`),
    list: (query: ListShipmentsQuery = {}): Promise<Paginated<Shipment>> =>
      this.request<Paginated<Shipment>>(
        `/shipments${buildQuery({
          orderId: query.orderId,
          connectionId: query.connectionId,
          status: query.status,
          limit: query.limit,
          offset: query.offset,
        })}`,
      ),
    /** The label as text, for formats whose bytes are text (ZPL). */
    getLabelText: (id: string): Promise<RawTextResponse> =>
      this.requestRawText(`/shipments/${id}/label`),
    /** Every shipment of an order, newest first (cancelled and delivered ones too). */
    listForOrder: async (orderId: string): Promise<Shipment[]> =>
      (await this.request<{ items: Shipment[] }>(`/shipments${buildQuery({ orderId, limit: '50' })}`)).items,
    /** Retrieve the generated label bytes (PDF/ZPL/PNG). */
    getLabel: (id: string): Promise<RawResponse> => this.requestRaw(`/shipments/${id}/label`),
    /** Generate a carrier label for an order (mutating — attended run only). */
    generateLabel: (input: GenerateLabelInput): Promise<DispatchResult> =>
      this.request<DispatchResult>('/shipments/generate-label', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    /** Mark a shipment dispatched (mutating — attended run only). */
    notifyDispatched: (id: string): Promise<Shipment> =>
      this.request<Shipment>(`/shipments/${id}/notify-dispatched`, { method: 'POST' }),
    /**
     * Cancel a shipment (mutating — attended run only). Returns the cancelled
     * row plus `cancelledAfterDispatch` (#3365) - NOT a bare `Shipment`; see
     * `CancelShipmentResult`.
     */
    cancel: (id: string): Promise<CancelShipmentResult> =>
      this.request<CancelShipmentResult>(`/shipments/${id}/cancel`, { method: 'POST' }),
    /**
     * Download the carrier handover protocol over a set of dispatched shipments
     * (POST /shipments/bulk/protocol) — binary response, metadata-only like
     * `getLabel`. The service derives the carrier connection from the shipment
     * rows themselves, so the caller only supplies OL shipment ids.
     */
    generateProtocol: (shipmentIds: string[]): Promise<RawResponse> =>
      this.requestRawPost('/shipments/bulk/protocol', { shipmentIds }),
  };

  // ── Courier pickup + handover (#831) ───────────────────────────────────
  courierPickups = {
    capabilities: (connectionId: string, carrier?: string): Promise<PickupCapabilities> =>
      this.request<PickupCapabilities>(`/courier-pickups/capabilities${buildQuery({ connectionId, carrier })}`),
    windows: (input: { connectionId: string; shipmentIds: string[]; readyDate?: string }): Promise<PickupWindowsAnswer> =>
      this.request<PickupWindowsAnswer>('/courier-pickups/windows', { method: 'POST', body: JSON.stringify(input) }),
    /** Books a REAL courier visit at the carrier (mutating). */
    book: (input: {
      connectionId: string;
      shipmentIds: string[];
      readyDate?: string;
      window?: PickupWindow;
    }): Promise<CourierPickup> =>
      this.request<CourierPickup>('/courier-pickups', { method: 'POST', body: JSON.stringify(input) }),
    list: (connectionId: string, since?: string): Promise<CourierPickup[]> =>
      this.request<CourierPickup[]>(`/courier-pickups${buildQuery({ connectionId, since })}`),
    refresh: (id: string): Promise<CourierPickup> =>
      this.request<CourierPickup>(`/courier-pickups/${id}/refresh`, { method: 'POST' }),
    cancel: (id: string): Promise<CourierPickup> =>
      this.request<CourierPickup>(`/courier-pickups/${id}/cancel`, { method: 'POST' }),
    missed: (id: string): Promise<CourierPickup> =>
      this.request<CourierPickup>(`/courier-pickups/${id}/missed`, { method: 'POST' }),
  };

  courierHandovers = {
    /** Claims the parcels, stores the carrier protocol, relays "sent" (mutating). */
    create: (connectionId: string, shipmentIds: string[]): Promise<CourierHandoverResult> =>
      this.request<CourierHandoverResult>('/courier-handovers', {
        method: 'POST',
        body: JSON.stringify({ connectionId, shipmentIds }),
      }),
    list: (connectionId: string, since?: string): Promise<CourierHandover[]> =>
      this.request<CourierHandover[]>(`/courier-handovers${buildQuery({ connectionId, since })}`),
    protocol: (id: string): Promise<RawResponse> => this.requestRaw(`/courier-handovers/${id}/protocol`),
  };

  // ── Pickup points ───────────────────────────────────────────────────────
  pickupPoints = {
    /** `GET /pickup-points` - a carrier connection's points near a postcode or city. */
    search: (query: PickupPointSearchQuery): Promise<PickupPoint[]> =>
      this.request<PickupPoint[]>(
        `/pickup-points${buildQuery({
          connectionId: query.connectionId,
          postalCode: query.postalCode,
          city: query.city,
          searchText: query.searchText,
          limit: query.limit,
        })}`,
      ),
  };

  // ── Sync jobs ───────────────────────────────────────────────────────────
  syncJobs = {
    enqueue: (input: EnqueueSyncJobInput): Promise<EnqueueSyncJobResponse> =>
      this.request<EnqueueSyncJobResponse>('/sync/jobs', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    getById: (id: string): Promise<SyncJob> => this.request<SyncJob>(`/sync/jobs/${id}`),
    list: (query: SyncJobListQuery = {}): Promise<SyncJobListResponse> => {
      const params = new URLSearchParams();
      if (query.connectionId) params.set('connectionId', query.connectionId);
      if (query.jobType) params.set('jobType', query.jobType);
      if (query.status) params.set('status', query.status);
      if (query.limit !== undefined) params.set('limit', String(query.limit));
      if (query.offset !== undefined) params.set('offset', String(query.offset));
      const qs = params.toString();
      return this.request<SyncJobListResponse>(`/sync/jobs${qs ? `?${qs}` : ''}`);
    },
  };

  // ── Mappings ────────────────────────────────────────────────────────────
  mappings = {
    /**
     * Upsert a source→destination category mapping (the operator's PS→Allegro
     * category-mapping step). `connectionId` is the DESTINATION (Allegro)
     * connection; `sourceCategoryId` is the source (PrestaShop) category id.
     */
    upsertCategoryMapping: (
      connectionId: string,
      sourceCategoryId: string,
      body: CategoryMappingInput,
    ): Promise<unknown> =>
      this.request<unknown>(
        `/connections/${connectionId}/mappings/categories/${sourceCategoryId}`,
        { method: 'PUT', body: JSON.stringify(body) },
      ),
  };

  // ── Mapping options (#472 / #1551) ─────────────────────────────────────
  mappingOptions = {
    /**
     * Destination-platform order-status vocabulary for the connection-mappings
     * UI.
     *
     * `MappingOptionsController` USED to hardcode the Allegro<->PrestaShop pair
     * and answer 400 for every other `platformType`, WooCommerce included.
     * #1738 replaced that platform switch with pairing-first, capability-checked
     * resolution keyed on `config.masterCatalogConnectionId`, so a WooCommerce
     * connection now resolves its PAIRED MASTER's option list. The
     * WooCommerce-parity suite asserts that SUCCESS path
     * (`fulfillment-and-mapping-options.spec.ts`), not the closed gap - this
     * comment still described the gap after the spec was rewritten.
     */
    getDestinationOrderStatuses: (connectionId: string): Promise<unknown[]> =>
      this.request<unknown[]>(`/connections/${connectionId}/mappings/options/destination/order-statuses`),
  };

  // ── Broker carrier services (#4497) ─────────────────────────────────────
  shippingServices = {
    list: (connectionId: string): Promise<{ services: ShippingServiceOption[] }> =>
      this.request<{ services: ShippingServiceOption[] }>(`/connections/${connectionId}/shipping-services`),
  };

  // ── Routing rules ───────────────────────────────────────────────────────
  routingRules = {
    list: (connectionId: string): Promise<RoutingRule[]> =>
      this.request<RoutingRule[]>(`/connections/${connectionId}/routing-rules`),
    replace: (connectionId: string, items: RoutingRuleInput[]): Promise<RoutingRule[]> =>
      this.request<RoutingRule[]>(`/connections/${connectionId}/routing-rules`, {
        method: 'PUT',
        body: JSON.stringify({ items }),
      }),
  };

  // ── Analytics (#2482) ────────────────────────────────────────────────────
  analytics = {
    getSettings: (): Promise<AnalyticsSettingsView> =>
      this.request<AnalyticsSettingsView>('/analytics/settings'),
    updateSettings: (input: UpdateAnalyticsSettingsInput): Promise<void> =>
      this.request<void>('/analytics/settings', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    getCoverage: (query: AnalyticsRangeQuery): Promise<AnalyticsCoverageView> =>
      this.request<AnalyticsCoverageView>(
        `/analytics/coverage${buildQuery({
          from: query.from,
          to: query.to,
          sourceConnectionId: query.sourceConnectionId,
        })}`,
      ),
    /** POST /analytics/coverage/currency/recalculate — opens a remediation run. */
    recalculateCurrency: (query: AnalyticsRangeQuery): Promise<AnalyticsRemediationRun> =>
      this.request<AnalyticsRemediationRun>('/analytics/coverage/currency/recalculate', {
        method: 'POST',
        body: JSON.stringify(query),
      }),
    /** POST /analytics/coverage/currency/cancel — recovers a run stranded at `in-progress`. */
    cancelCurrencyRun: (): Promise<AnalyticsRemediationRun> =>
      this.request<AnalyticsRemediationRun>('/analytics/coverage/currency/cancel', { method: 'POST' }),
    getCurrencyRunStatus: (runId: string): Promise<AnalyticsRemediationRun> =>
      this.request<AnalyticsRemediationRun>(`/analytics/coverage/currency/status/${runId}`),
    /** GET /analytics/coverage/currency/orders — the detail-currency modal's paginated list. */
    getCurrencyMismatchOrders: (
      query: AnalyticsRangeQuery & { limit?: number; offset?: number },
    ): Promise<Paginated<CurrencyMismatchOrder>> =>
      this.request<Paginated<CurrencyMismatchOrder>>(
        `/analytics/coverage/currency/orders${buildQuery({
          from: query.from,
          to: query.to,
          sourceConnectionId: query.sourceConnectionId,
          limit: query.limit,
          offset: query.offset,
        })}`,
      ),
    /** GET /analytics/coverage/tax/orders — backs detail-tax / detail-novat / detail-postrollout. */
    getTaxCoverageOrders: (
      query: AnalyticsRangeQuery & {
        category: 'tax-a' | 'tax-b' | 'tax-c';
        limit?: number;
        offset?: number;
      },
    ): Promise<Paginated<TaxCoverageOrder>> =>
      this.request<Paginated<TaxCoverageOrder>>(
        `/analytics/coverage/tax/orders${buildQuery({
          category: query.category,
          from: query.from,
          to: query.to,
          sourceConnectionId: query.sourceConnectionId,
          limit: query.limit,
          offset: query.offset,
        })}`,
      ),
    /** POST /analytics/coverage/tax/rerun-backfill — category-C "sync the catalog now". */
    rerunTaxBackfill: (internalOrderIds: string[]): Promise<TaxRerunBackfillResult> =>
      this.request<TaxRerunBackfillResult>('/analytics/coverage/tax/rerun-backfill', {
        method: 'POST',
        body: JSON.stringify({ internalOrderIds }),
      }),
    /** GET /analytics/coverage/matching/orders — the detail-mapping modal's paginated list. */
    getMatchingCoverageOrders: (
      query: AnalyticsRangeQuery & { limit?: number; offset?: number },
    ): Promise<Paginated<ProductMatchingOrder>> =>
      this.request<Paginated<ProductMatchingOrder>>(
        `/analytics/coverage/matching/orders${buildQuery({
          from: query.from,
          to: query.to,
          sourceConnectionId: query.sourceConnectionId,
          limit: query.limit,
          offset: query.offset,
        })}`,
      ),
  };

  // ── Currency settings (#2482 — currency-mismatch fixture) ────────────────
  currencySettings = {
    get: (): Promise<CurrencySettingsView> => this.request<CurrencySettingsView>('/currency-settings'),
    setReportingCurrency: (reportingCurrency: string): Promise<CurrencySettingsView> =>
      this.request<CurrencySettingsView>('/currency-settings/reporting-currency', {
        method: 'PUT',
        body: JSON.stringify({ reportingCurrency }),
      }),
  };
}
