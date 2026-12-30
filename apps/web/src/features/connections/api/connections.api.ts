import type {
  BankAccount,
  CatalogTrust,
  CatalogueStreamAttention,
  CatalogueStreamOverview,
  ShopProductLinkApproval,
  ShopProductLinkAttention,
  ShopProductLinkOverview,
  ShopProductLinkPageInput,
  ShopProductLinkRow,
  PaymentMethodMapSupport,
  AllObservedPaymentMethods,
  SetPaymentMethodMapEntryInput,
  PaymentMethodMapEntryResult,
  ConnectionSyncStatus,
  Connection,
  ConnectionDiagnostics,
  ConnectionJobHistory,
  ConnectionJobHistoryParams,
  ConnectionFilters,
  ConnectionTestResult,
  CreateConnectionInput,
  InstallWebhooksResult,
  OrderImportRequest,
  OrderImportStarted,
  OrderSyncStart,
  RestartOrderSyncResult,
  RateLimitStatus,
  RotateWebhookSecretResult,
  SubiektBankAccount,
  SubiektCashRegister,
  UpdateConnectionInput,
  WebhookStatus,
} from './connections.types';

export interface ConnectionsApi {
  create: (input: CreateConnectionInput) => Promise<Connection>;
  disable: (connectionId: string) => Promise<Connection>;
  archive: (connectionId: string) => Promise<Connection>;
  restore: (connectionId: string) => Promise<Connection>;
  getBankAccounts: (connectionId: string) => Promise<BankAccount[]>;
  getSubiektBankAccounts: (connectionId: string) => Promise<SubiektBankAccount[]>;
  getSubiektCashRegisters: (connectionId: string) => Promise<SubiektCashRegister[]>;
  getDiagnostics: (connectionId: string) => Promise<ConnectionDiagnostics>;
  getJobHistory: (
    connectionId: string,
    params: ConnectionJobHistoryParams,
  ) => Promise<ConnectionJobHistory>;
  getById: (connectionId: string) => Promise<Connection>;
  installWebhooks: (connectionId: string) => Promise<InstallWebhooksResult>;
  restartOrderSync: (
    connectionId: string,
    start: OrderSyncStart,
  ) => Promise<RestartOrderSyncResult>;
  importOrders: (connectionId: string, input: OrderImportRequest) => Promise<OrderImportStarted>;
  rotateWebhookSecret: (connectionId: string) => Promise<RotateWebhookSecretResult>;
  setWebhookSecret: (connectionId: string, secret: string) => Promise<void>;
  getWebhookStatus: (connectionId: string) => Promise<WebhookStatus>;
  getRateLimitStatus: (connectionId: string) => Promise<RateLimitStatus>;
  getCatalogTrust: (connectionId: string) => Promise<CatalogTrust>;
  getCatalogueStream: (connectionId: string) => Promise<CatalogueStreamOverview>;
  listCatalogueStreamAttention: () => Promise<CatalogueStreamAttention[]>;
  resendRefusedCatalogueProducts: (connectionId: string) => Promise<{ marked: number }>;
  getShopProductLinks: (connectionId: string) => Promise<ShopProductLinkOverview>;
  listShopProductLinks: (
    connectionId: string,
    page: ShopProductLinkPageInput,
  ) => Promise<ShopProductLinkRow[]>;
  listShopProductLinksAttention: () => Promise<ShopProductLinkAttention[]>;
  startShopProductCheck: (connectionId: string, input: { resume: boolean }) => Promise<void>;
  approveShopProductLinks: (
    connectionId: string,
    links: ShopProductLinkApproval[],
  ) => Promise<{ linked: number; refused: number }>;
  approveAllShopProductLinks: (connectionId: string) => Promise<void>;
  removeShopProductLink: (connectionId: string, linkId: string) => Promise<void>;
  getPaymentMapSupport: (connectionId: string) => Promise<{ mapSupport: PaymentMethodMapSupport }>;
  getAllObservedPaymentMethods: () => Promise<AllObservedPaymentMethods>;
  setPaymentMethodMapEntry: (
    connectionId: string,
    input: SetPaymentMethodMapEntryInput,
  ) => Promise<PaymentMethodMapEntryResult>;
  getSyncStatus: (connectionId: string) => Promise<ConnectionSyncStatus>;
  list: (filters?: ConnectionFilters) => Promise<Connection[]>;
  setDefaultBankAccount: (connectionId: string, accountId: string) => Promise<void>;
  /** `recordLogin`: also save whether the platform accepted the login. */
  test: (
    connectionId: string,
    options?: { recordLogin?: boolean }
  ) => Promise<ConnectionTestResult>;
  update: (connectionId: string, input: UpdateConnectionInput) => Promise<Connection>;
  updateCredentials: (
    connectionId: string,
    credentials: Record<string, unknown>,
  ) => Promise<void>;
}

interface ApiRequest {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

function buildQuery(filters?: ConnectionFilters): string {
  const params = new URLSearchParams();

  if (filters?.platformType) {
    params.set('platformType', filters.platformType);
  }

  if (filters?.status) {
    params.set('status', filters.status);
  }

  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

export function createConnectionsApi(request: ApiRequest): ConnectionsApi {
  return {
    create(input): Promise<Connection> {
      return request<Connection>('/connections', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    disable(connectionId): Promise<Connection> {
      return request<Connection>(`/connections/${connectionId}/disable`, {
        method: 'PATCH',
      });
    },
    archive(connectionId): Promise<Connection> {
      return request<Connection>(`/connections/${connectionId}/archive`, {
        method: 'PATCH',
      });
    },
    restore(connectionId): Promise<Connection> {
      return request<Connection>(`/connections/${connectionId}/restore`, {
        method: 'PATCH',
      });
    },
    getBankAccounts(connectionId): Promise<BankAccount[]> {
      return request<BankAccount[]>(`/connections/${connectionId}/bank-accounts`);
    },
    getSubiektBankAccounts(connectionId): Promise<SubiektBankAccount[]> {
      return request<SubiektBankAccount[]>(
        `/integrations/subiekt/connections/${connectionId}/bank-accounts`,
      );
    },
    getSubiektCashRegisters(connectionId): Promise<SubiektCashRegister[]> {
      return request<SubiektCashRegister[]>(
        `/integrations/subiekt/connections/${connectionId}/cash-registers`,
      );
    },
    setDefaultBankAccount(connectionId, accountId): Promise<void> {
      return request<void>(`/connections/${connectionId}/bank-accounts/${accountId}/default`, {
        method: 'POST',
      });
    },
    getDiagnostics(connectionId): Promise<ConnectionDiagnostics> {
      return request<ConnectionDiagnostics>(`/connections/${connectionId}/diagnostics`);
    },
    getJobHistory(connectionId, params): Promise<ConnectionJobHistory> {
      const query = new URLSearchParams({
        result: params.result,
        limit: String(params.limit),
        offset: String(params.offset),
      });
      if (params.jobType) query.set('jobType', params.jobType);
      return request<ConnectionJobHistory>(
        `/connections/${connectionId}/diagnostics/job-history?${query.toString()}`,
      );
    },
    getById(connectionId): Promise<Connection> {
      return request<Connection>(`/connections/${connectionId}`);
    },
    restartOrderSync(connectionId, start): Promise<RestartOrderSyncResult> {
      return request<RestartOrderSyncResult>(`/connections/${connectionId}/order-sync/restart`, {
        method: 'POST',
        body: JSON.stringify(start),
      });
    },
    importOrders(connectionId, input): Promise<OrderImportStarted> {
      return request<OrderImportStarted>(`/connections/${connectionId}/order-import`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    installWebhooks(connectionId): Promise<InstallWebhooksResult> {
      return request<InstallWebhooksResult>(`/connections/${connectionId}/webhooks/install`, {
        method: 'POST',
      });
    },
    rotateWebhookSecret(connectionId): Promise<RotateWebhookSecretResult> {
      return request<RotateWebhookSecretResult>(
        `/connections/${connectionId}/webhooks/secret/rotate`,
        { method: 'POST' },
      );
    },
    setWebhookSecret(connectionId, secret): Promise<void> {
      return request<void>(`/connections/${connectionId}/webhooks/secret`, {
        method: 'PUT',
        body: JSON.stringify({ secret }),
      });
    },
    getWebhookStatus(connectionId): Promise<WebhookStatus> {
      return request<WebhookStatus>(`/connections/${connectionId}/webhooks/status`);
    },
    getRateLimitStatus(connectionId): Promise<RateLimitStatus> {
      return request<RateLimitStatus>(`/connections/${connectionId}/rate-limit-status`);
    },
    getPaymentMapSupport(connectionId): Promise<{ mapSupport: PaymentMethodMapSupport }> {
      return request<{ mapSupport: PaymentMethodMapSupport }>(
        `/connections/${connectionId}/payment-methods/map-support`,
      );
    },
    getAllObservedPaymentMethods(): Promise<AllObservedPaymentMethods> {
      return request<AllObservedPaymentMethods>('/payment-methods/observed');
    },
    setPaymentMethodMapEntry(connectionId, input): Promise<PaymentMethodMapEntryResult> {
      return request<PaymentMethodMapEntryResult>(`/connections/${connectionId}/payment-methods/map`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },
    getCatalogTrust(connectionId): Promise<CatalogTrust> {
      return request<CatalogTrust>(`/connections/${connectionId}/catalog-trust`);
    },
    getCatalogueStream(connectionId): Promise<CatalogueStreamOverview> {
      return request<CatalogueStreamOverview>(`/catalogue-stream/connections/${connectionId}`);
    },
    listCatalogueStreamAttention(): Promise<CatalogueStreamAttention[]> {
      return request<CatalogueStreamAttention[]>('/catalogue-stream/attention');
    },
    resendRefusedCatalogueProducts(connectionId): Promise<{ marked: number }> {
      return request<{ marked: number }>(
        `/catalogue-stream/connections/${connectionId}/resend-refused`,
        { method: 'POST' },
      );
    },
    getShopProductLinks(connectionId): Promise<ShopProductLinkOverview> {
      return request<ShopProductLinkOverview>(`/shop-product-links/connections/${connectionId}`);
    },
    listShopProductLinks(connectionId, { status, limit, offset }): Promise<ShopProductLinkRow[]> {
      const query = new URLSearchParams({
        status,
        limit: String(limit),
        offset: String(offset),
      });
      return request<ShopProductLinkRow[]>(
        `/shop-product-links/connections/${connectionId}/links?${query.toString()}`,
      );
    },
    listShopProductLinksAttention(): Promise<ShopProductLinkAttention[]> {
      return request<ShopProductLinkAttention[]>('/shop-product-links/attention');
    },
    startShopProductCheck(connectionId, input): Promise<void> {
      return request<void>(`/shop-product-links/connections/${connectionId}/check`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    approveShopProductLinks(connectionId, links): Promise<{ linked: number; refused: number }> {
      return request<{ linked: number; refused: number }>(
        `/shop-product-links/connections/${connectionId}/approve`,
        { method: 'POST', body: JSON.stringify({ links }) },
      );
    },
    approveAllShopProductLinks(connectionId): Promise<void> {
      return request<void>(`/shop-product-links/connections/${connectionId}/approve-all`, {
        method: 'POST',
      });
    },
    removeShopProductLink(connectionId, linkId): Promise<void> {
      return request<void>(`/shop-product-links/connections/${connectionId}/links/${linkId}`, {
        method: 'DELETE',
      });
    },
    getSyncStatus(connectionId): Promise<ConnectionSyncStatus> {
      return request<ConnectionSyncStatus>(`/connections/${connectionId}/sync-status`);
    },
    list(filters): Promise<Connection[]> {
      return request<Connection[]>(`/connections${buildQuery(filters)}`);
    },
    test(connectionId, options): Promise<ConnectionTestResult> {
      const query = options?.recordLogin ? '?recordLogin=true' : '';
      return request<ConnectionTestResult>(`/connections/${connectionId}/test${query}`, {
        method: 'POST',
      });
    },
    update(connectionId, input): Promise<Connection> {
      return request<Connection>(`/connections/${connectionId}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },
    updateCredentials(connectionId, credentials): Promise<void> {
      return request<void>(`/connections/${connectionId}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({ credentials }),
      });
    },
  };
}
