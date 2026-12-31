import type { ConnectionFilters, ShopProductLinkPageInput } from './connections.types';

export const connectionsQueryKeys = {
  all: ['connections'] as const,
  list: (filters?: ConnectionFilters) =>
    ['connections', 'list', filters?.platformType ?? 'all', filters?.status ?? 'all'] as const,
  detail: (connectionId: string) => ['connections', 'detail', connectionId] as const,
  diagnostics: (connectionId: string) => ['connections', 'diagnostics', connectionId] as const,
  jobHistory: (connectionId: string, result: string, jobType: string) =>
    ['connections', 'diagnostics', connectionId, 'job-history', result, jobType] as const,
  bankAccounts: (connectionId: string) => ['connections', 'bank-accounts', connectionId] as const,
  webhookStatus: (connectionId: string) =>
    ['connections', 'webhook-status', connectionId] as const,
  rateLimitStatus: (connectionId: string) =>
    ['connections', 'rate-limit-status', connectionId] as const,
  catalogTrust: (connectionId: string) => ['connections', 'catalog-trust', connectionId] as const,
  catalogueStream: (connectionId: string) =>
    ['connections', 'catalogue-stream', connectionId] as const,
  shopProductLinks: (connectionId: string) =>
    ['connections', 'shop-product-links', connectionId] as const,
  shopProductLinksPage: (connectionId: string, page: ShopProductLinkPageInput, version: string) =>
    [
      'connections',
      'shop-product-links',
      connectionId,
      page.status,
      page.limit,
      page.offset,
      version,
    ] as const,
  shopProductLinksAttention: () => ['connections', 'shop-product-links-attention'] as const,
  catalogueStreamAttention: () => ['connections', 'catalogue-stream-attention'] as const,
  paymentMapSupport: (connectionId: string) =>
    ['connections', 'payment-map-support', connectionId] as const,
  allObservedPaymentMethods: () => ['connections', 'payment-methods-observed', 'all'] as const,
  syncStatus: (connectionId: string) => ['connections', 'sync-status', connectionId] as const,
  subiektBankAccounts: (connectionId: string) =>
    ['connections', 'subiekt-bank-accounts', connectionId] as const,
  subiektCashRegisters: (connectionId: string) =>
    ['connections', 'subiekt-cash-registers', connectionId] as const,
};
