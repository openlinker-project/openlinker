import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, type RenderOptions, type RenderResult } from '@testing-library/react';
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { ApiClient, CoreApiClient, PluginApiNamespaces } from '../app/api/api-client';
import { ApiClientProvider } from '../app/api/api-client-provider';
import { ApiError } from '../shared/api/api-error';
import type { BenchApi } from '../features/bench/api/bench-work.api';
import type { Connection } from '../features/connections/api/connections.types';
import { resolveTriggerModelForKind } from '../features/connections/lib/resolve-trigger-model-for-kind';
import type {
  SalesDocumentIssueModesResponse,
  SalesDocumentKindIssueModeView,
} from '../features/sales-documents/api/sales-document-channel.types';
import type { EanCategoryMatchStreamEvent } from '../features/listings/api/listings.types';
import { createNoopSessionAdapter } from '../shared/auth/noop-session-adapter';
import type { SessionAdapter } from '../shared/auth/session-adapter';
import { SessionProvider } from '../shared/auth/session-provider';
import { PermissionValues, type Session, type SessionUser } from '../shared/auth/session.types';
import { ToastProvider } from '../shared/ui/toast-provider';
import { TooltipProvider } from '@openlinker/ui';
import { LocaleProvider } from '../shared/i18n';
import type { OpenLinkerPlugin } from '../shared/plugins';
import { PluginRegistryProvider } from '../shared/plugins';
import { plugins as inTreePlugins } from '../plugins';
import { IN_TREE_MOCK_API_NAMESPACES, type PluginMockApiNamespacesFactory } from './plugin-mocks';

interface RenderWithProvidersOptions extends Omit<RenderOptions, 'wrapper'> {
  apiClient?: ApiClient;
  route?: string;
  /** Location state for `route`, as a `<Link state>` would carry it. */
  routeState?: unknown;
  sessionAdapter?: SessionAdapter;
  /**
   * Override the in-tree plugin manifest visible to `usePlatform()` /
   * `usePlatforms()`. Defaults to the production manifest — set this on tests
   * that need to assert registry-absent behavior or inject a fixture plugin.
   */
  plugins?: readonly OpenLinkerPlugin[];
  /**
   * Mount under `createMemoryRouter` + `RouterProvider` instead of a plain
   * `MemoryRouter`. Needed by anything that calls a data-router-only hook
   * (`useBlocker`, `useNavigation`, ...), e.g. the bulk wizard's leave guard.
   */
  dataRouter?: boolean;
}

const DataRouterChildrenContext = createContext<ReactNode>(null);

function DataRouterChildrenSlot(): ReactElement {
  return <>{useContext(DataRouterChildrenContext)}</>;
}

export const sampleConnection: Connection = {
  id: 'conn_1',
  name: 'Main PrestaShop Store',
  platformType: 'prestashop',
  status: 'active',
  config: {
    baseUrl: 'https://example.com',
  },
  credentialsBacked: true,
  adapterKey: 'prestashop.webservice.v1',
  enabledCapabilities: ['ProductMaster', 'InventoryMaster', 'OrderProcessorManager', 'OrderSource'],
  supportedCapabilities: [
    'ProductMaster',
    'InventoryMaster',
    'OrderProcessorManager',
    'OrderSource',
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/**
 * Per-namespace partial of `ApiClient`. Function fields (e.g. `request`)
 * stay as-is; object namespaces become `Partial<...>` so tests can override
 * a subset of methods. The mapped form auto-tracks `PluginApiNamespaces` —
 * when a plugin extends `ApiClient` via declaration merging, the new key is
 * automatically a valid override slot here (#603).
 *
 * Merge order in `createMockApiClient`:
 *   1. core namespace defaults (built inline below)
 *   2. plugin mock-namespace defaults (folded from `IN_TREE_MOCK_API_NAMESPACES`
 *      — see `./plugin-mocks.ts` for the in-tree registry; each plugin owns
 *      its mock factory in `plugins/<name>/<name>.mocks.ts` so `vitest`'s
 *      `vi` never reaches the prod import graph). If two factories contribute
 *      the same namespace key, the later one wins — same fold order as the
 *      production `createApiClient` (api-client.ts).
 *   3. caller overrides (always win — pinned by `plugin-registry.test.ts`
 *      "caller overrides win over plugin contributions")
 *
 * Note on divergence from runtime composition: `createApiClient` iterates the
 * real `plugins` registry and calls `plugin.apiNamespaces(request)` to get the
 * production factories. The test factory uses a parallel test-only registry
 * (`IN_TREE_MOCK_API_NAMESPACES`) because invoking real plugin factories with
 * a stubbed `request` would call through to feature-side fetchers in tests
 * that don't override. Plugin authors register vi-backed mocks in their
 * `*.mocks.ts` file and the aggregator in `./plugin-mocks.ts`.
 */
type DeepPartialApiClient = {
  [K in keyof ApiClient]?: ApiClient[K] extends (...args: never[]) => unknown
    ? ApiClient[K]
    : Partial<ApiClient[K]>;
};

/**
 * Immediately-terminating resolve stream (#2211). `done` with no `result` lines
 * is a real backend outcome (a destination with no EAN matcher), and
 * `catalogueLookupPerformed: false` is the honest reading of it: nothing was
 * looked up, so no row may be blocked on a missing category.
 */
async function* emptyResolveCategoryStream(): AsyncGenerator<
  EanCategoryMatchStreamEvent,
  void,
  undefined
> {
  yield {
    kind: 'done',
    resolvedCount: 0,
    unresolvedCount: 0,
    completion: 'complete',
    catalogueLookupPerformed: false,
  };
}

/**
 * Derive the two-stage reads from a namespace's `list` mock (#2947).
 *
 * The four expensive lists fetch their rows (`listRows`) and their total
 * (`count`) separately. Hundreds of existing tests mock only `list`, and
 * mechanically editing every one of them would be churn that proves nothing -
 * worse, a test still asserting on a `list` spy the page no longer calls would
 * pass for the wrong reason.
 *
 * So the two stages are DERIVED from whatever `list` answers, which is exactly
 * the relationship the real API has: the same page, split in two. A test that
 * needs the two to diverge - a count that fails while the rows succeed, say -
 * overrides `listRows` / `count` explicitly, and an explicit override wins.
 *
 * Two consequences to know before reaching for the derived form:
 *
 * - The derived `count` CALLS the same `list` spy, so `list` is invoked twice
 *   per render. An `expect(list).toHaveBeenCalledTimes(n)` will be off, and a
 *   `mockResolvedValueOnce` CHAIN becomes a race between the rows and the count
 *   for one queue.
 * - A test asserting on a `list` spy for one of these four namespaces is
 *   asserting on a function the PAGE no longer calls, so it can pass for the
 *   wrong reason.
 *
 * Either case means the test wants the two stages apart: mock `listRows` and
 * `count` explicitly. The listings tab-count tests hit the first one and do
 * exactly that.
 */
function withTwoStageReads<T extends Record<string, unknown>>(namespace: T): T {
  const list = namespace.list;
  if (typeof list !== 'function') return namespace;
  const call = list as (...args: unknown[]) => Promise<{
    items: unknown[];
    total: number;
    limit: number;
    offset: number;
  }>;
  return {
    listRows:
      namespace.listRows ??
      vi.fn(async (...args: unknown[]) => {
        const page = await call(...args);
        return { items: page.items, limit: page.limit, offset: page.offset };
      }),
    count:
      namespace.count ??
      vi.fn(async (filters?: unknown) => {
        // Everything the page carries EXCEPT the page itself. `/listings/count`
        // answers with `lifecycleCounts` beside `total`, and dropping it here
        // would leave the tab bar permanently unlabelled in every test.
        const page = await call(filters);
        const rest: Record<string, unknown> = { ...page };
        delete rest.items;
        delete rest.limit;
        delete rest.offset;
        return rest;
      }),
    ...namespace,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * What `GET /sales-documents/settings/issue-modes` answers for these connections: the server reads
 * the UNREDACTED config, so a test listing connections with a config gets the matching modes by
 * default. A test about a read role overrides it, since that role's listed config is `{}`.
 */
export function issueModesFromConnections(
  connections: readonly Connection[]
): SalesDocumentIssueModesResponse {
  const modeOf = (config: unknown, kind: string): SalesDocumentKindIssueModeView => {
    const sd = isPlainRecord(config) && isPlainRecord(config.salesDocument) ? config.salesDocument : {};
    const schedules = isPlainRecord(sd.batchSchedules) ? sd.batchSchedules : {};
    const schedule = schedules[kind];
    return {
      triggerModel: resolveTriggerModelForKind(config, kind).model,
      dailyBatchTime:
        isPlainRecord(schedule) && schedule.frequency === 'daily' && typeof schedule.time === 'string'
          ? schedule.time
          : null,
    };
  };
  return {
    connections: connections.map((c) => {
      const sd = isPlainRecord(c.config?.salesDocument) ? c.config.salesDocument : {};
      return {
        connectionId: c.id,
        documentKind: typeof sd.documentKind === 'string' ? sd.documentKind : null,
        invoice: modeOf(c.config, 'invoice'),
        'fiscal-receipt': modeOf(c.config, 'fiscal-receipt'),
      };
    }),
  };
}

export function createMockApiClient(
  overrides: DeepPartialApiClient = {},
  mockApiNamespaces: readonly PluginMockApiNamespacesFactory[] = IN_TREE_MOCK_API_NAMESPACES
): ApiClient {
  const core: CoreApiClient = {
    request: overrides.request ?? vi.fn(),
    // Rejects by default: a surface asking for a proxied picture falls back to
    // its placeholder, as it would when the API has no image.
    requestBlob: overrides.requestBlob ?? vi.fn().mockRejectedValue(new Error('No image in this test')),
    requestFile: overrides.requestFile ?? vi.fn(),
    requestStream: overrides.requestStream ?? vi.fn(),
    adapters: {
      list: vi.fn().mockResolvedValue([]),
      ...overrides.adapters,
    } as ApiClient['adapters'],
    buyerData: {
      preview: vi.fn().mockResolvedValue({
        toHide: 120,
        toErase: 40,
        alreadyHiddenDueForErase: 0,
        total: 1000,
        totalOrders: 1500,
        skippedProtected: 3,
        skippedByReason: { openReturn: 2, hold: 1, invoicePending: 0 },
        samples: [{ orderRef: 'OL-91240', placedAt: '2024-12-01T10:00:00.000Z', maskedBuyer: 'J. K.' }],
      }),
      ageHistogram: vi.fn().mockResolvedValue({
        bucketUnit: 'month',
        buckets: Array.from({ length: 36 }, (_, ageMonths) => ({
          ageMonths,
          visible: Math.max(0, 60 - ageMonths),
          hidden: 0,
          erased: 0,
        })),
        totalOrders: 1500,
        oldestPlacedAt: '2023-12-01T10:00:00.000Z',
      }),
      ...overrides.buyerData,
    },
    buyerEmails: {
      listForOrder: vi.fn().mockResolvedValue([]),
      sendTest: vi.fn().mockResolvedValue(undefined),
      ...overrides.buyerEmails,
    },
    buyerMessages: {
      inbox: vi.fn(),
      connections: vi.fn(),
      orderContact: vi.fn().mockResolvedValue({
        internalOrderId: '',
        capabilities: null,
        threads: [],
        customerNotes: null,
        messageTypes: null,
        returnComments: null,
        failedParts: [],
      }),
      openThread: vi.fn(),
      markThreadRead: vi.fn().mockResolvedValue(undefined),
      reply: vi.fn(),
      sendMessageType: vi.fn(),
      writeCustomerNote: vi.fn(),
      checkNow: vi.fn(),
      ...overrides.buyerMessages,
    },
    // #2364. `getSummary` / `listByTrigger` default to the SHAPE the parse
    // layer returns (`{items, droppedCount}`), not a bare array — a mock that
    // returned `[]` would let a component read `.items` as undefined and pass,
    // while the real client never can.
    automations: {
      getVocabulary: vi.fn().mockResolvedValue({
        triggers: [],
        actions: [],
        conditionFields: [],
        amountOps: [],
        holdReasons: [],
        stepBounds: { min: 1, max: 3 },
        runOutcomes: [],
        stepStatuses: [],
        nonFiringReasons: [],
        conditionOutcomes: [],
      }),
      getSummary: vi.fn().mockResolvedValue({ items: [], droppedCount: 0 }),
      listByTrigger: vi.fn().mockResolvedValue({ items: [], droppedCount: 0 }),
      get: vi.fn(),
      create: vi.fn(),
      evaluate: vi.fn(),
      listRuns: vi.fn().mockResolvedValue(null),
      listRunsBySubject: vi.fn().mockResolvedValue(null),
      listRunFeed: vi
        .fn()
        .mockResolvedValue({
          runs: [],
          limit: 50,
          hasMore: false,
          recordingAvailable: true,
          note: null,
        }),
      replace: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      ...overrides.automations,
    } as ApiClient['automations'],
    aiProviderSettings: {
      getAll: vi.fn().mockResolvedValue({
        activeProvider: 'fake',
        activeUpdatedAt: null,
        activeUpdatedBy: null,
        providers: [
          { provider: 'anthropic', configured: false, source: 'none' },
          { provider: 'openai', configured: false, source: 'none' },
          { provider: 'fake', configured: false, source: 'none' },
        ],
      }),
      setKey: vi.fn().mockResolvedValue(undefined),
      clearKey: vi.fn().mockResolvedValue(undefined),
      setActive: vi.fn().mockResolvedValue(undefined),
      ...overrides.aiProviderSettings,
    } as ApiClient['aiProviderSettings'],
    analytics: {
      getSales: vi.fn().mockResolvedValue({
        headline: {
          revenue: 0,
          currency: 'PLN',
          orderCount: 0,
          averageOrderValue: 0,
          medianOrderValue: 0,
          unitsSold: 0,
          unconvertedUnitsSold: 0,
          cancelledCount: 0,
          cancelledValue: 0,
          unconvertedCount: 0,
          unconvertedValue: 0,
          unconvertedCurrency: null,
          netRevenue: 0,
          netAverageOrderValue: 0,
          netMedianOrderValue: 0,
          netExcludedCount: 0,
          netExcludedValue: 0,
          trend: [],
        },
        channels: [],
      }),
      getTopProducts: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        unresolvedProductCount: 0,
        coverageGapAvailable: true,
      }),
      getMargin: vi.fn().mockResolvedValue({
        currency: 'PLN',
        bucket: 'week',
        headline: {
          netRevenue: 0,
          coveredNetRevenue: 0,
          costOfGoods: 0,
          grossMargin: 0,
          marginPct: null,
          costCoveragePct: null,
          gaps: [],
        },
        trend: [],
        channels: [],
        excludedLineCount: 0,
      }),
      getMarginProducts: vi
        .fn()
        .mockResolvedValue({ currency: 'PLN', items: [], total: 0, unresolvedProductCount: 0 }),
      exportCsv: vi.fn(),
      getCoverage: vi.fn().mockResolvedValue({
        categories: [
          { category: 'currency', status: 'open', affectedCount: 0, sampleOrderIds: [] },
          { category: 'tax-a', status: 'open', affectedCount: 0, sampleOrderIds: [] },
          { category: 'tax-b', status: 'open', affectedCount: 0, sampleOrderIds: [] },
          { category: 'tax-c', status: 'open', affectedCount: 0, sampleOrderIds: [] },
          { category: 'product-matching', status: 'open', affectedCount: 0, sampleOrderIds: [] },
        ],
      }),
      recalculateCurrency: vi.fn().mockResolvedValue({
        id: 'ol_remrun_test',
        category: 'currency',
        status: 'in-progress',
        detail: null,
        affectedCount: 0,
        triggeredByUserId: 'user-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
      getCurrencyRemediationStatus: vi.fn().mockResolvedValue({
        id: 'ol_remrun_test',
        category: 'currency',
        status: 'in-progress',
        detail: null,
        affectedCount: 0,
        triggeredByUserId: 'user-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
      getCurrencyMismatchOrders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      cancelStuckCurrencyRun: vi.fn().mockResolvedValue({
        id: 'ol_remrun_test',
        category: 'currency',
        status: 'failed',
        detail: 'Cancelled by operator - previous attempt did not resolve',
        affectedCount: 0,
        triggeredByUserId: 'user-1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
      getTaxCoverageOrders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getCoverageByConnection: vi.fn().mockResolvedValue({
        categories: [
          { category: 'currency', rows: [] },
          { category: 'tax-a', rows: [] },
          { category: 'tax-b', rows: [] },
          { category: 'tax-c', rows: [] },
        ],
      }),
      rerunTaxBackfill: vi.fn().mockResolvedValue({ scanned: 0, updated: 0 }),
      getProductMatchingOrders: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getTopProductVariantSales: vi.fn().mockResolvedValue({
        productId: '',
        variants: [],
      }),
      ...overrides.analytics,
    } as ApiClient['analytics'],
    analyticsSettings: {
      getSettings: vi.fn().mockResolvedValue({
        displayCurrency: 'EUR',
        displayCurrencySource: 'default',
        rateBasis: 'current',
        includeBackfilledTaxRatesInNetSales: false,
        netGrossBasis: 'gross',
        trackMargin: true,
        updatedAt: null,
        updatedByUserId: null,
      }),
      updateSettings: vi.fn().mockResolvedValue(undefined),
      ...overrides.analyticsSettings,
    } as ApiClient['analyticsSettings'],
    analyticsTrust: {
      getTrust: vi.fn().mockResolvedValue({
        generatedAt: '2026-01-01T00:00:00.000Z',
        worstStatus: 'fresh',
        connections: [],
      }),
      getNeedsAttention: vi.fn().mockResolvedValue({
        coverageGaps: [],
        coverageGapsTotalCount: 0,
        stockAtRisk: [],
        stockAtRiskTotalCount: 0,
        failedSyncValue: { count: 0, totalValue: 0, mixedCurrency: false, oldestFailedAt: null },
      }),
      ...overrides.analyticsTrust,
    } as ApiClient['analyticsTrust'],
    auth: {
      login: vi.fn().mockResolvedValue({ access_token: 'mock-jwt-token' }),
      register: vi.fn().mockResolvedValue({ ok: true }),
      forgotPassword: vi.fn().mockResolvedValue({ ok: true }),
      resetPassword: vi.fn().mockResolvedValue({ ok: true }),
      confirmEmail: vi.fn().mockResolvedValue({ ok: true }),
      updateAnalyticsConsent: vi.fn().mockResolvedValue({ ...DEFAULT_TEST_USER }),
      changePassword: vi.fn().mockResolvedValue({ ok: true }),
      ...overrides.auth,
    } as ApiClient['auth'],
    connections: {
      // #3775 - the Orders > Payment kinds page, and order detail's mapSupport read.
      getAllObservedPaymentMethods: vi.fn().mockResolvedValue({ windowDays: 90, connections: [] }),
      getPaymentMapSupport: vi.fn().mockResolvedValue({ mapSupport: 'unknown' }),
      setPaymentMethodMapEntry: vi.fn(),
      create: vi.fn().mockResolvedValue(sampleConnection),
      disable: vi.fn().mockResolvedValue({ ...sampleConnection, status: 'disabled' }),
      archive: vi
        .fn()
        .mockResolvedValue({
          ...sampleConnection,
          status: 'archived',
          credentialsBacked: true,
          credentialsStored: false,
        }),
      restore: vi
        .fn()
        .mockResolvedValue({
          ...sampleConnection,
          status: 'disabled',
          credentialsBacked: true,
          credentialsStored: false,
        }),
      getBankAccounts: vi.fn().mockResolvedValue([]),
      setDefaultBankAccount: vi.fn().mockResolvedValue(undefined),
      getDiagnostics: vi.fn().mockResolvedValue({
        connectionId: 'conn_1',
        connectionName: 'Main PrestaShop Store',
        connectionStatus: 'active',
        lastSucceededAt: null,
        lastFailedAt: null,
        recentErrors: [],
        recentJobs: [],
      }),
      getJobHistory: vi
        .fn()
        .mockResolvedValue({
          items: [],
          total: 0,
          windowTotal: 0,
          errorTotal: 0,
          jobTypes: [],
          since: '2026-01-01T00:00:00.000Z',
        }),
      getCatalogueStream: vi.fn().mockResolvedValue({
        enabled: false,
        status: 'published',
        blocker: null,
        counts: { total: 0, sent: 0, waiting: 0, refused: 0 },
        refusals: [],
      }),
      listCatalogueStreamAttention: vi.fn().mockResolvedValue([]),
      resendRefusedCatalogueProducts: vi.fn().mockResolvedValue({ marked: 0 }),
      getShopProductLinks: vi.fn().mockResolvedValue({
        blocker: null,
        check: null,
        counts: { suggested: 0, unclear: 0, unmatched: 0, linked: 0 },
      }),
      listShopProductLinks: vi.fn().mockResolvedValue([]),
      listShopProductLinksAttention: vi.fn().mockResolvedValue([]),
      startShopProductCheck: vi.fn().mockResolvedValue(undefined),
      approveShopProductLinks: vi.fn().mockResolvedValue({ linked: 0, refused: 0 }),
      approveAllShopProductLinks: vi.fn().mockResolvedValue(undefined),
      removeShopProductLink: vi.fn().mockResolvedValue(undefined),
      getById: vi.fn().mockResolvedValue(sampleConnection),
      list: vi.fn().mockResolvedValue([sampleConnection]),
      test: vi.fn().mockResolvedValue({ success: true, status: 200, message: 'OK', latencyMs: 42 }),
      update: vi.fn().mockResolvedValue(sampleConnection),
      updateCredentials: vi.fn().mockResolvedValue(undefined),
      rotateWebhookSecret: vi
        .fn()
        .mockResolvedValue({ secret: 'whsec_test', revealedOnce: true, warning: 'Store it now.' }),
      ...overrides.connections,
    } as ApiClient['connections'],
    content: {
      get: vi.fn().mockResolvedValue({
        productId: 'prod_1',
        master: {
          baseValue: null,
          draftValue: null,
          hasConflict: false,
          updatedAt: null,
          updatedBy: null,
        },
        channels: [],
      }),
      saveDraft: vi.fn().mockResolvedValue({
        id: 'field_1',
        productId: 'prod_1',
        connectionId: null,
        fieldKey: 'description',
        baseValue: null,
        draftValue: null,
        baseVersion: null,
        hasConflict: false,
        updatedAt: '2026-04-23T00:00:00.000Z',
        updatedBy: 'user_1',
      }),
      discardDraft: vi.fn().mockResolvedValue(undefined),
      publish: vi.fn().mockResolvedValue({
        id: 'field_1',
        productId: 'prod_1',
        connectionId: null,
        fieldKey: 'description',
        baseValue: null,
        draftValue: null,
        baseVersion: null,
        hasConflict: false,
        updatedAt: '2026-04-23T00:00:00.000Z',
        updatedBy: 'user_1',
      }),
      suggest: vi.fn().mockResolvedValue({
        suggestion: '',
        requestId: 'req_1',
        templateKey: 'offer.description.suggest',
        templateVersion: 1,
        templateChannel: null,
        modelUsed: 'fake',
        latencyMs: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 },
      }),
      ...overrides.content,
    } as ApiClient['content'],
    currencySettings: {
      get: vi.fn().mockResolvedValue({
        reportingCurrency: 'EUR',
        source: 'default',
        updatedAt: null,
        updatedBy: null,
        supportedCurrencies: ['PLN', 'EUR'],
        rateSource: 'ecb',
        rateDateRule: 'prev-business-day',
        stampedOrders: [],
        coverage: [],
      }),
      setReportingCurrency: vi.fn().mockResolvedValue(undefined),
      ...overrides.currencySettings,
    } as ApiClient['currencySettings'],
    cursors: {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      ...overrides.cursors,
    } as ApiClient['cursors'],
    customers: withTwoStageReads({
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      getById: vi.fn().mockResolvedValue(null),
      ...overrides.customers,
    }) as ApiClient['customers'],
    buyerBlocklist: {
      list: vi.fn().mockResolvedValue([]),
      add: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      findBuyerAccount: vi.fn(),
      ...overrides.buyerBlocklist,
    } as ApiClient['buyerBlocklist'],
    fiscalization: {
      // #1909 — empty list default: the normal never-registered state, never a
      // 404 (OpenLinker never asserts an order requires a receipt).
      listForOrder: vi.fn().mockResolvedValue([]),
      sendEmail: vi
        .fn()
        .mockResolvedValue({ delivered: true, recipient: null, sentVia: 'openlinker' }),
      register: vi.fn().mockResolvedValue({
        orderId: 'ord_1',
        connectionId: 'conn_fiscal',
        idempotencyKey: 'fiscal:conn_fiscal:ord_1',
        jobId: 'job_1',
        redrivenFromDead: false,
      }),
      // #2526 — default: nobody has asked to register this sale.
      getProgress: vi.fn().mockResolvedValue({
        progress: 'not-requested',
        record: null,
        inFlight: null,
      }),
      reconcile: vi.fn().mockResolvedValue(null),
      ...overrides.fiscalization,
    } as ApiClient['fiscalization'],
    health: {
      getDevStackHealth: vi.fn().mockResolvedValue({
        status: 'ok',
        services: {
          postgres: { status: 'ok' },
          redis: { status: 'ok' },
          prestashop: { status: 'ok' },
          worker: { status: 'ok' },
        },
        timestamp: '2026-04-06T00:00:00.000Z',
      }),
      ...overrides.health,
    } as ApiClient['health'],
    inventory: {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      // #3060. The default is an install with no locations, which is the
      // honest zero-config state — a test that needs one opts in, rather than
      // inheriting a warehouse it never declared. `listActiveLocations` is the
      // separate probe the sourcing-rules gate reads (`total` only), so the two
      // are defaulted together or a test would set one and silently keep the
      // other's stale answer.
      listLocations: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 100 }),
      // #3568. An install with no movements; the count is only requested for a full page.
      listMovements: vi.fn().mockResolvedValue({ items: [], limit: 20, offset: 0 }),
      countMovements: vi.fn().mockResolvedValue({ total: 0 }),
      listMovementPushes: vi.fn().mockResolvedValue({ items: [] }),
      listActiveLocations: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 1 }),
      bootstrapLocations: vi.fn().mockResolvedValue({ created: [], existingCodes: [] }),
      // #3569 - the honest default is a stock view that names no variants, so a
      // page test that never opts in sees the "unknown" state, not invented stock.
      stockView: vi.fn().mockResolvedValue({
        productId: '',
        productName: '',
        productSku: null,
        staleSyncThreshold: { hours: 6, ms: 21_600_000, source: 'default' },
        channelsStatus: 'ok',
        variants: [],
        generatedAt: '2026-01-15T10:00:00.000Z',
      }),
      ...overrides.inventory,
    } as ApiClient['inventory'],
    invoicing: {
      // #757 — 404 default ⇒ "not-issued" with no network round-trip. NOTE: the
      // default mock connection carries `Invoicing` in neither
      // `enabledCapabilities` nor `supportedCapabilities`, so invoice tests must
      // inject an active connection with `enabledCapabilities: ['Invoicing', …]`
      // via `overrides.connections.list` to render the panel.
      getForOrder: vi
        .fn()
        .mockRejectedValue(
          new ApiError('No invoice for order', 404, { message: 'No invoice for order' })
        ),
      // #758 — empty paginated list default so the /invoices list page (and any
      // other `invoicing.list` caller) does not hit `undefined` once `list` is
      // added to the InvoicingApi interface. Placed before the spread so an
      // explicit `overrides.invoicing.list` still wins.
      list: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 }),
      issue: vi.fn().mockResolvedValue(null),
      retry: vi.fn().mockResolvedValue({ retried: 0, skipped: 0, results: [] }),
      // #1355 — bulk issue default: nothing issued, so the /invoices list page
      // bulk-issue path doesn't hit `undefined` once `bulkIssue` is added.
      bulkIssue: vi.fn().mockResolvedValue({ issued: 0, skipped: 0, failed: 0, results: [] }),
      issueCorrection: vi.fn().mockResolvedValue(null),
      // #1234 — resolves to an empty PDF blob by default so tests that invoke the
      // UPO preview/download path don't hit `undefined`.
      downloadUpo: vi.fn().mockResolvedValue(new Blob([''], { type: 'application/pdf' })),
      // #1228 — resolves to an empty HTML blob by default for FA(3) doc tests.
      downloadDocument: vi.fn().mockResolvedValue(new Blob([''], { type: 'text/html' })),
      // #2076 — 409 default ("no content snapshot for this invoice"), mirroring
      // the real endpoint's terminal 409 and the `getForOrder` 404 precedent
      // above. This puts correction-flow tests on the picker's manual-entry
      // FALLBACK deliberately rather than by accident; a test that wants the
      // line picker overrides `invoicing.getContent` with real lines.
      getContent: vi
        .fn()
        .mockRejectedValue(
          new ApiError('No content snapshot', 409, { message: 'No content snapshot' })
        ),
      // #2558 — default so a rejected-clearance resend affordance doesn't hit
      // `undefined` in a test that doesn't override it.
      resendToAuthority: vi.fn().mockResolvedValue(null),
      // DEF-02 / DEF-03: no verification link unless a test supplies one.
      getVerificationLink: vi.fn().mockResolvedValue({ url: null }),
      // #3549: no upload attempts unless a test supplies some.
      getMarketplaceUpload: vi.fn().mockResolvedValue({ invoiceId: '', uploads: [] }),
      retryMarketplaceUpload: vi.fn().mockResolvedValue({ queued: true }),
      ...overrides.invoicing,
    } as ApiClient['invoicing'],
    operationalSettings: {
      get: vi.fn().mockResolvedValue({
        catalogueSweepBudget: {
          value: 500,
          source: 'default',
          recommendedMax: 2000,
          recommendedReason: 'A 2000-item run takes about 184 s against a 1200 s window.',
          absoluteMax: 20000,
          absoluteReason: 'A sanity backstop against a mistyped value.',
          aboveRecommended: false,
        },
        inventorySweepBudget: {
          value: 100,
          source: 'default',
          recommendedMax: 2000,
          recommendedReason: 'Headroom is the point; 2000 matches the catalogue sweep.',
          absoluteMax: 20000,
          absoluteReason: 'The same sanity backstop as the catalogue sweep.',
          aboveRecommended: false,
        },
        sweepPageSize: {
          value: 100,
          source: 'default',
          recommendedMax: 100,
          recommendedReason: "100 is PrestaShop's own collection page size.",
          absoluteMax: 500,
          absoluteReason: 'Ids are joined into a query string, so this drives URL length.',
          aboveRecommended: false,
        },
        deletionAuditBudget: {
          value: 100,
          source: 'default',
          recommendedMax: 2000,
          recommendedReason: 'A 41.7-day audit cycle at the default is what this knob is for.',
          absoluteMax: 20000,
          absoluteReason: 'The same sanity backstop as the catalogue sweep.',
          aboveRecommended: false,
        },
        deletionAuditCadence: { value: '0 * * * *', source: 'default' },
        deletionAuditAlwaysEnabled: true,
        cadenceAppliesAt: 'next-scheduler-start',
        updatedAt: null,
        updatedBy: null,
        adapterClampNote:
          'A page size above what a specific adapter can send is clamped where the request is built.',
        bounds: {
          catalogueSweepBudget: {
            min: 1,
            recommendedMax: 2000,
            absoluteMax: 20000,
            default: 500,
            envVar: 'OL_PRODUCT_SYNC_PAGE_LIMIT',
          },
          inventorySweepBudget: {
            min: 1,
            recommendedMax: 2000,
            absoluteMax: 20000,
            default: 100,
            envVar: 'OL_INVENTORY_SYNC_PAGE_LIMIT',
          },
          sweepPageSize: {
            min: 1,
            recommendedMax: 100,
            absoluteMax: 500,
            default: 100,
            envVar: 'OL_SWEEP_PAGE_SIZE',
          },
          deletionAuditBudget: {
            min: 1,
            recommendedMax: 2000,
            absoluteMax: 20000,
            default: 100,
            envVar: 'OL_MASTER_PRODUCT_RECONCILE_PAGE_LIMIT',
          },
        },
      }),
      update: vi.fn().mockResolvedValue(undefined),
      ...overrides.operationalSettings,
    } as ApiClient['operationalSettings'],
    orders: withTwoStageReads({
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      statusSummary: vi.fn().mockResolvedValue({
        total: 0,
        awaitingMapping: 0,
        needsAttention: 0,
        synced: 0,
        awaitingDispatch: 0,
      }),
      // #2310 — every phase count defaults to 0 so the chip row renders empty
      // (a zero-count chip is hidden); a test that cares overrides this.
      lifecycleSummary: vi.fn().mockResolvedValue({
        total: 0,
        cancelled: 0,
        vendorAuthoritative: 0,
        delivered: 0,
        inTransit: 0,
        fulfillmentFailed: 0,
        held: 0,
        amending: 0,
        blocked: 0,
        ready: 0,
      }),
      // #4552 - the Start page pipeline; every step empty by default.
      pipelineSummary: vi.fn().mockResolvedValue({
        new: 0,
        toPack: 0,
        packed: 0,
        shipped: 0,
        delivered: 0,
        failed: 0,
        dueToday: 0,
      }),
      getById: vi.fn().mockResolvedValue(null),
      listLineCosts: vi.fn().mockResolvedValue({ currency: null, lines: [] }),
      listDocumentEmails: vi.fn().mockResolvedValue([]),
      retryDestination: vi.fn().mockResolvedValue({
        internalOrderId: '',
        destinationConnectionId: '',
        jobId: '',
        jobType: '',
      }),
      ...overrides.orders,
    }) as ApiClient['orders'],
    listings: withTwoStageReads({
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      getById: vi.fn().mockResolvedValue(null),
      // #464 — default to a 422 (capability missing) so component tests that
      // don't override fall through to the soft "live data unavailable"
      // branch rather than a real network round-trip.
      getMarketplaceOffer: vi
        .fn()
        .mockRejectedValue(new ApiError('Adapter does not support live offer reading', 422, null)),
      updateOfferFields: vi.fn().mockResolvedValue({ jobId: 'job-1' }),
      // #3962 - a live product with nothing held: the product page's sales
      // channels section renders nothing and the products banner stays away.
      previewBundleOffers: vi.fn().mockResolvedValue({ entries: [] }),
      getProductSaleStatus: vi.fn().mockResolvedValue({
        productId: '',
        deletedAtSource: false,
        deletedAt: null,
        staleVariantIds: [],
        staleSkus: [],
        ordersSinceDeletion: null,
        checkedAt: null,
        rows: [],
      }),
      getSaleHoldAttentionCount: vi.fn().mockResolvedValue({ productsStillOnSale: 0 }),
      releaseSaleHolds: vi.fn().mockResolvedValue({ released: [], failed: [] }),
      // ADR-046: the frontend holds no default format, so a component that
      // mounts a description editor renders a disabled placeholder until this
      // read resolves. Defaulting it permissively here keeps every existing
      // component test exercising the editor rather than the placeholder; a
      // test that cares about a NARROW destination overrides it.
      getDescriptionFormat: vi.fn().mockResolvedValue({
        shape: 'html',
        allowedTags: ['h1', 'h2', 'h3', 'p', 'b', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'br'],
        allowedAttributes: { a: ['href'] },
        contentModel: null,
        rewrites: [],
        requiresBlockOpener: false,
        selfClosingVoids: false,
        maxBytes: null,
        declared: true,
        resolvedVia: 'OfferManager',
      }),
      createOffer: vi.fn().mockResolvedValue({ jobId: 'job-1', offerCreationRecordId: 'rec-1' }),
      // Tests that render the tracker must override with a full-shape response — the `null`
      // default mirrors the `getById` pattern and forces explicit test setup.
      getOfferCreationStatus: vi.fn().mockResolvedValue(null),
      // #1044 — shop publish. Submit mocks return canned ids; status mocks
      // return `null` (like `getById`) so tests that render a tracker must
      // override with a full-shape response.
      shopPublish: vi
        .fn()
        .mockResolvedValue({ jobId: 'job-sp-1', listingCreationRecordId: 'sp-rec-1' }),
      getShopPublishStatus: vi.fn().mockResolvedValue(null),
      // #1834 — default to "no shop categories" so the shop category picker
      // renders its empty state in tests that don't override.
      browseShopCategories: vi.fn().mockResolvedValue([]),
      // #1835 — default to "no global attributes/terms" so the shop attribute
      // picker renders its empty state in tests that don't override.
      listShopAttributes: vi.fn().mockResolvedValue([]),
      listShopAttributeTerms: vi.fn().mockResolvedValue([]),
      shopPublishBulk: vi.fn().mockResolvedValue({ batchId: 'sp-batch-1', items: [] }),
      getBulkShopPublishBatch: vi.fn().mockResolvedValue(null),
      getSellerPolicies: vi.fn().mockResolvedValue({
        deliveryPolicies: [],
        returnPolicies: [],
        warranties: [],
        impliedWarranties: [],
      }),
      // #1531 — default to "no producers" so the Erli wizard's producer picker
      // renders its empty state in tests that don't override.
      getResponsibleProducers: vi.fn().mockResolvedValue({ responsibleProducers: [] }),
      // #1530 — default to "no delivery price lists" so the Erli wizard's
      // delivery-price-list picker renders its empty state in tests that
      // don't override.
      getDeliveryPriceLists: vi.fn().mockResolvedValue({ deliveryPriceLists: [] }),
      // #410 — default to "no parameters" so the wizard's category step
      // renders the friendly empty state in tests that don't override.
      getCategoryParameters: vi.fn().mockResolvedValue({ parameters: [] }),
      // #1752 — default to an empty breadcrumb so the listing drawer falls back
      // to the raw category id in tests that don't exercise category resolution.
      getCategoryPath: vi.fn().mockResolvedValue({ path: [] }),
      // #635 — default the Allegro catalog match to "no_match" so tests
      // that don't exercise the catalog-prefill flow render the wizard
      // without a panel and without a real network call. `getCatalogProduct`
      // is non-nullable on the contract, so the default mock rejects with
      // a 422 (matches the `getMarketplaceOffer` convention from #464) and
      // forces tests that exercise the ambiguous-pick branch to override.
      findProductsByBarcode: vi.fn().mockResolvedValue({ kind: 'no_match' }),
      getCatalogProduct: vi
        .fn()
        .mockRejectedValue(
          new ApiError('Adapter does not support catalog product reading', 422, null)
        ),
      // #632 — default to a no-match outcome so existing wizard tests that
      // don't opt in behave as if the BE returned "manual / null". Tests that
      // exercise the auto-prefill override this with the desired shape.
      resolveCategory: vi.fn().mockResolvedValue({
        allegroCategoryId: null,
        method: 'manual',
      }),
      // #2211 - default to a stream that terminates immediately with no
      // per-variant results, the shape a destination without an EAN matcher
      // produces. Tests that exercise the Resolve step override it.
      resolveCategoriesStream: vi.fn(() => emptyResolveCategoryStream()),
      ...overrides.listings,
    }) as ApiClient['listings'],
    priceChanges: {
      list: vi.fn().mockResolvedValue({ items: [], hiddenStaleCount: 0, total: 0 }),
      counts: vi.fn().mockResolvedValue({ total: 0, byConnection: [] }),
      accept: vi.fn().mockResolvedValue(undefined),
      ignore: vi.fn().mockResolvedValue(undefined),
      unresolve: vi.fn().mockResolvedValue(undefined),
      refresh: vi.fn().mockResolvedValue(null),
      edit: vi.fn().mockResolvedValue(undefined),
      bulkAccept: vi.fn().mockResolvedValue({ batchId: 'batch-1', totalCount: 0 }),
      autoApplied: vi.fn().mockResolvedValue([]),
      ...overrides.priceChanges,
    } as ApiClient['priceChanges'],
    pricingSync: {
      get: vi.fn().mockResolvedValue({
        default: { mode: 'manual', rule: { type: 'passthrough', percent: 0, rounding: 'none' } },
        sources: [],
      }),
      update: vi.fn().mockResolvedValue({
        default: { mode: 'manual', rule: { type: 'passthrough', percent: 0, rounding: 'none' } },
        sources: [],
      }),
      asSource: vi.fn().mockResolvedValue([]),
      ...overrides.pricingSync,
    } as ApiClient['pricingSync'],
    mailboxes: {
      list: vi.fn().mockResolvedValue({ accountMailboxId: null, mailboxes: [] }),
      create: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
      test: vi.fn().mockResolvedValue(undefined),
      setAccountMailbox: vi.fn().mockResolvedValue({ accountMailboxId: null }),
      ...overrides.mailboxes,
    } as ApiClient['mailboxes'],
    mcpTokens: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(undefined),
      revoke: vi.fn().mockResolvedValue(undefined),
      ...overrides.mcpTokens,
    } as ApiClient['mcpTokens'],
    savedViews: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      setDefault: vi.fn().mockResolvedValue(undefined),
      ...overrides.savedViews,
    } as ApiClient['savedViews'],
    posthogSettings: {
      get: vi.fn().mockResolvedValue({
        enabled: false,
        region: 'eu',
        customHost: null,
        autocapture: false,
        sessionRecording: false,
        productEventsEnabled: false,
        enabledEventGroups: [],
        apiKeyConfigured: false,
        wouldOverrideEnv: false,
        overriddenEnvVars: [],
        updatedAt: null,
        updatedBy: null,
      }),
      update: vi.fn().mockResolvedValue(undefined),
      setCredentials: vi.fn().mockResolvedValue(undefined),
      clearCredentials: vi.fn().mockResolvedValue(undefined),
      ...overrides.posthogSettings,
    } as ApiClient['posthogSettings'],
    gifts: {
      addGiftToOrder: vi.fn(),
      ...overrides.gifts,
    } as ApiClient['gifts'],
    promotions: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn(),
      create: vi.fn(),
      replace: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      reorder: vi.fn().mockResolvedValue([]),
      resume: vi.fn(),
      evaluate: vi.fn(),
      history: vi.fn().mockResolvedValue({ items: [] }),
      ...overrides.promotions,
    } as ApiClient['promotions'],
    bundles: {
      findMany: vi.fn().mockResolvedValue([]),
      get: vi.fn(),
      history: vi.fn().mockResolvedValue([]),
      usedIn: vi.fn().mockResolvedValue([]),
      usedInMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      syncFromMaster: vi.fn(),
      confirmMultipack: vi.fn(),
      ...overrides.bundles,
    } as ApiClient['bundles'],
    products: withTwoStageReads({
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      getById: vi.fn().mockResolvedValue(null),
      // #464 — quiet 404 default so the listing-detail page's variant
      // enrichment renders the bare ID without an error in tests that don't
      // care about the SKU/EAN tags.
      getVariant: vi.fn().mockRejectedValue(new ApiError('Variant not found', 404, null)),
      // #3588 - no recorded costs unless a test says otherwise.
      getVariantCosts: vi.fn().mockResolvedValue([]),
      setVariantCost: vi.fn(),
      // Nothing sold without a cost unless a test says otherwise, so no
      // reminder renders by accident.
      getCostCoverage: vi.fn().mockResolvedValue({
        days: 30,
        from: '2026-09-01T00:00:00.000Z',
        to: '2026-10-01T00:00:00.000Z',
        currency: 'PLN',
        soldVariantCount: 0,
        soldVariantsWithoutCost: 0,
        netSales: 0,
        netSalesWithoutCost: 0,
        coveragePct: null,
        notInMarginNetSales: 0,
        gapByReason: [],
        top3: [],
        top3SharePct: null,
        productOnlyNetSales: 0,
      }),
      getCostSummary: vi
        .fn()
        .mockResolvedValue({ variantsWithoutCost: 0, productsWithoutCost: 0, variantsWithCost: 0 }),
      getCostWorklist: vi
        .fn()
        .mockResolvedValue({ currency: 'PLN', items: [], limit: 20, offset: 0 }),
      countCostWorklist: vi.fn().mockResolvedValue({ total: 0 }),
      bulkFillVariantCost: vi.fn(),
      ...overrides.products,
    }) as ApiClient['products'],
    promptTemplates: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(null),
      getVersions: vi.fn().mockResolvedValue([]),
      getLatest: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue(null),
      publish: vi.fn().mockResolvedValue(null),
      archive: vi.fn().mockResolvedValue(null),
      revert: vi.fn().mockResolvedValue(null),
      render: vi
        .fn()
        .mockResolvedValue({ templateId: '', version: 1, systemPrompt: '', userPrompt: '' }),
      remove: vi.fn().mockResolvedValue(undefined),
      ...overrides.promptTemplates,
    } as ApiClient['promptTemplates'],
    mappings: {
      getStatusMappings: vi.fn().mockResolvedValue([]),
      upsertStatusMappings: vi.fn().mockResolvedValue([]),
      getCarrierMappings: vi.fn().mockResolvedValue([]),
      upsertCarrierMappings: vi.fn().mockResolvedValue([]),
      getPaymentMappings: vi.fn().mockResolvedValue([]),
      upsertPaymentMappings: vi.fn().mockResolvedValue([]),
      getOrderStateMappings: vi.fn().mockResolvedValue([]),
      upsertOrderStateMappings: vi.fn().mockResolvedValue([]),
      getMappingOptions: vi.fn().mockResolvedValue([]),
      getCategoryPath: vi.fn().mockResolvedValue([]),
      getRoutingRules: vi.fn().mockResolvedValue([]),
      replaceRoutingRules: vi.fn().mockResolvedValue([]),
      getRoutingCandidates: vi.fn().mockResolvedValue([]),
      getAttributeRules: vi.fn().mockResolvedValue([]),
      upsertAttributeRule: vi.fn().mockResolvedValue(undefined),
      deleteAttributeRule: vi.fn().mockResolvedValue(undefined),
      ...overrides.mappings,
    } as ApiClient['mappings'],
    salesSpaces: {
      getOverview: vi.fn().mockResolvedValue({ salesSpaces: [], connections: [], oms: null }),
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      assignConnection: vi.fn().mockResolvedValue(undefined),
      chooseServices: vi.fn().mockResolvedValue(undefined),
      shareConnection: vi.fn().mockResolvedValue(undefined),
      unshareConnection: vi.fn().mockResolvedValue(undefined),
      ...overrides.salesSpaces,
    } as ApiClient['salesSpaces'],
    fulfillmentAuthority: {
      getStatus: vi.fn().mockResolvedValue(null),
      applyPreset: vi.fn().mockResolvedValue(null),
      ...overrides.fulfillmentAuthority,
    } as ApiClient['fulfillmentAuthority'],
    // #2411. The default answers the SHAPE the parse layer returns (a page
    // object), never a bare array — a mock returning `[]` would let the panel
    // read `.works` as undefined and pass, while the real client never can.
    // #2416. Defaulted to the SHAPE the parse layer returns, never a bare
    // array or `undefined` — a bench test whose mock omitted `routing` would
    // read `routing.ready` as a crash from inside a render, which looks like a
    // defect in the surface rather than a missing mock. `ready: true` is the
    // ordinary install, so a test that cares about the not-routed empty state
    // has to say so explicitly.
    // #2905. Every member is defaulted, the `as` cast is gone, AND every
    // `vi.fn()` is parameterised with the member's own signature.
    //
    // Two of the eight were defaulted behind a cast, which is the shape
    // `fulfillment` below already avoids: an absent member fails as
    // `apiClient.bench.getParcel is not a function` from inside a render — an
    // inscrutable crash that reads as a defect in the surface rather than as a
    // missing mock — and the cast is what let the other six stay absent.
    //
    // Dropping the cast bought member-NAME presence and nothing more: a bare
    // `vi.fn()` is `Mock<any>`, so `mockResolvedValue` accepted any payload at
    // all and the `getDocuments` default was in fact three fields short of
    // `BenchDocuments` with a `label.state` outside its own union — which made
    // `label.shipmentId` undefined and walked `bench-documents.tsx`'s
    // `=== null` guard straight into `downloadLabel(undefined)`. The
    // `vi.fn<BenchApi['x']>()` parameter is what turns a future drift into a
    // compile error rather than a payload that merely looks plausible.
    bench: {
      classifyScan: vi.fn<BenchApi['classifyScan']>().mockResolvedValue({ kind: 'unknown', productName: null }),
      listWork: vi.fn<BenchApi['listWork']>().mockResolvedValue({
        works: [],
        executorName: null,
        routing: { ready: true, reason: null },
        total: 0,
      }),
      setExpedited: vi.fn<BenchApi['setExpedited']>().mockResolvedValue(undefined),
      getParcel: vi
        .fn<BenchApi['getParcel']>()
        .mockRejectedValue(new Error('bench.getParcel not stubbed')),
      verifyUnit: vi
        .fn<BenchApi['verifyUnit']>()
        .mockRejectedValue(new Error('bench.verifyUnit not stubbed')),
      reopenParcel: vi
        .fn<BenchApi['reopenParcel']>()
        .mockRejectedValue(new Error('bench.reopenParcel not stubbed')),
      completeParcel: vi
        .fn<BenchApi['completeParcel']>()
        .mockRejectedValue(new Error('bench.completeParcel not stubbed')),
      undoCompletion: vi
        .fn<BenchApi['undoCompletion']>()
        .mockRejectedValue(new Error('bench.undoCompletion not stubbed')),
      // The neutral "no paper exists yet" answer: an unissued invoice and a
      // box no label was ever bought for. Every nullable field is spelled out
      // rather than omitted, so a surface reading one gets `null` — the value
      // the API would really send — and not `undefined`.
      getDocuments: vi.fn<BenchApi['getDocuments']>().mockResolvedValue({
        workId: 'work-unstubbed',
        invoice: {
          state: 'missing',
          invoiceId: null,
          documentNumber: null,
          issuedAt: null,
          verificationUrl: null,
          blockReason: null,
          unresolvedReason: null,
        },
        // #3646: no sales document of any kind, and no reason recorded.
        document: null,
        documentKind: null,
        blockReason: null,
        unresolvedReason: null,
        label: {
          state: 'none',
          shipmentId: null,
          carrier: null,
          trackingNumber: null,
          providerCode: null,
          carrierMessage: null,
          carrierMessageRedacted: false,
          failedAt: null,
        },
      }),
      downloadInvoice: vi
        .fn<BenchApi['downloadInvoice']>()
        .mockRejectedValue(new Error('bench.downloadInvoice not stubbed')),
      getReceiptLink: vi
        .fn<BenchApi['getReceiptLink']>()
        .mockRejectedValue(new Error('bench.getReceiptLink not stubbed')),
      downloadReceipt: vi
        .fn<BenchApi['downloadReceipt']>()
        .mockRejectedValue(new Error('bench.downloadReceipt not stubbed')),
      placeBenchHold: vi
        .fn<BenchApi['placeBenchHold']>()
        .mockRejectedValue(new Error('bench.placeBenchHold not stubbed')),
      reportProductNotFound: vi
        .fn<BenchApi['reportProductNotFound']>()
        .mockRejectedValue(new Error('bench.reportProductNotFound not stubbed')),
      tickPackingStep: vi
        .fn<BenchApi['tickPackingStep']>()
        .mockRejectedValue(new Error('bench.tickPackingStep not stubbed')),
      downloadPackingSlip: vi
        .fn<BenchApi['downloadPackingSlip']>()
        .mockRejectedValue(new Error('bench.downloadPackingSlip not stubbed')),
      // #3340 — the ONLY print call that stamps `labelPrintedAt`. Reachable
      // through the work, never the shipment id.
      downloadLabel: vi
        .fn<BenchApi['downloadLabel']>()
        .mockRejectedValue(new Error('bench.downloadLabel not stubbed')),
      // #4335 — looks at the label without marking it printed.
      downloadLabelPreview: vi
        .fn<BenchApi['downloadLabelPreview']>()
        .mockRejectedValue(new Error('bench.downloadLabelPreview not stubbed')),
      replaceLabel: vi
        .fn<BenchApi['replaceLabel']>()
        .mockRejectedValue(new Error('bench.replaceLabel not stubbed')),
      replaceShipmentLabel: vi
        .fn<BenchApi['replaceShipmentLabel']>()
        .mockRejectedValue(new Error('bench.replaceShipmentLabel not stubbed')),
      listUnlabelledParcels: vi
        .fn<BenchApi['listUnlabelledParcels']>()
        .mockResolvedValue({ parcels: [], total: 0, truncated: false }),
      // #3401 mockup-parity epic. Empty-safe defaults — the same reasoning as
      // `listWork` above: an unstubbed member must not crash a render with
      // "is not a function", it must render the surface's own honest empty
      // state, which every one of `BenchActivityPanel`/`BenchMetricRow`/the
      // rail's claim controls already degrades to on an empty or failed read.
      undoLastScan: vi
        .fn<BenchApi['undoLastScan']>()
        .mockRejectedValue(new Error('bench.undoLastScan not stubbed')),
      confirmSourceChangeTakenOut: vi
        .fn<BenchApi['confirmSourceChangeTakenOut']>()
        .mockRejectedValue(new Error('bench.confirmSourceChangeTakenOut not stubbed')),
      pingPresence: vi
        .fn<BenchApi['pingPresence']>()
        .mockRejectedValue(new Error('bench.pingPresence not stubbed')),
      acknowledgeBuyerNote: vi
        .fn<BenchApi['acknowledgeBuyerNote']>()
        .mockRejectedValue(new Error('bench.acknowledgeBuyerNote not stubbed')),
      claimParcel: vi
        .fn<BenchApi['claimParcel']>()
        .mockRejectedValue(new Error('bench.claimParcel not stubbed')),
      claimNext: vi
        .fn<BenchApi['claimNext']>()
        .mockRejectedValue(new Error('bench.claimNext not stubbed')),
      listActivity: vi.fn<BenchApi['listActivity']>().mockResolvedValue([]),
      listPackedToday: vi
        .fn<BenchApi['listPackedToday']>()
        .mockResolvedValue({ works: [], total: 0 }),
      getMetrics: vi
        .fn<BenchApi['getMetrics']>()
        .mockResolvedValue({ packedToday: 0, packedYesterday: 0, toPackAllBenches: 0 }),
      ...overrides.bench,
    },
    fulfillment: {
      listByOrder: vi.fn().mockResolvedValue({ works: [], total: 0, limit: 50, offset: 0 }),
      // #2410. `list` and `get` are defaulted HERE rather than in the specs
      // that need them: every worklist page test calls `list`, and an absent
      // member fails as `apiClient.fulfillment.list is not a function` from
      // inside a render — an inscrutable crash that reads as a defect in the
      // page rather than as a missing mock.
      list: vi.fn().mockResolvedValue({ works: [], total: 0, limit: 25, offset: 0 }),
      get: vi.fn().mockResolvedValue(null),
      applyAction: vi.fn().mockResolvedValue(null),
      updateAssignment: vi.fn().mockResolvedValue(null),
      ...overrides.fulfillment,
    } as ApiClient['fulfillment'],
    // #3307 — the merged /sales-documents list. Default is an exhausted
    // first page (both cursors `null`), the honest empty state.
    salesDocumentList: {
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      ...overrides.salesDocumentList,
    } as ApiClient['salesDocumentList'],
    // #3584 — batch issuing. Default: nothing scheduled, nothing queued, no runs.
    salesDocumentBatch: {
      getOverview: vi.fn().mockResolvedValue({
        connectionId: '',
        schedules: [],
        queueCounts: {},
        runningRun: null,
      }),
      getQueue: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      listRuns: vi.fn().mockResolvedValue({ runs: [], total: 0 }),
      getRun: vi.fn().mockResolvedValue(null),
      startRun: vi.fn().mockResolvedValue({ jobId: 'job-1' }),
      getQueueSummary: vi.fn().mockResolvedValue({ waiting: 0, byConnection: [] }),
      ...overrides.salesDocumentBatch,
    } as ApiClient['salesDocumentBatch'],
    salesDocumentRules: {
      listRules: vi.fn().mockResolvedValue([]),
      createRule: vi.fn().mockResolvedValue(null),
      dryRunRule: vi
        .fn()
        .mockResolvedValue({ kind: 'unresolved', reason: 'no-configuration-for-country' }),
      deleteRule: vi.fn().mockResolvedValue(undefined),
      // #3190. The empty verdict is the DEFAULT so a composer test that does
      // not opt in renders neither banner: an "overlapping" default would put
      // a conflict warning on every unrelated test, and a "disjoint" one would
      // claim a non-collision nothing checked.
      checkRuleOverlap: vi.fn().mockResolvedValue({ overlapping: [], disjoint: [], undecided: [] }),
      listCountryDefaults: vi.fn().mockResolvedValue([]),
      upsertCountryDefault: vi.fn().mockResolvedValue(null),
      deleteCountryDefault: vi.fn().mockResolvedValue(undefined),
      listThresholds: vi.fn().mockResolvedValue([]),
      getTemplate: vi.fn().mockResolvedValue(null),
      adoptTemplate: vi.fn().mockResolvedValue([]),
      listConfiguredCountries: vi.fn().mockResolvedValue([]),
      acknowledgeNoDocument: vi.fn().mockResolvedValue({
        country: '',
        acknowledgedAt: '2026-01-01T00:00:00.000Z',
      }),
      clearAcknowledgment: vi.fn().mockResolvedValue(undefined),
      listIssueModes: vi.fn(async () =>
        issueModesFromConnections((await core.connections.list()) ?? [])
      ),
      listMarkets: vi.fn().mockResolvedValue({
        windowDays: 30,
        since: '2026-01-01T00:00:00.000Z',
        markets: [],
      }),
      // #4437. Nothing waiting and no orders is the honest empty state a test opts out of.
      updateRule: vi.fn().mockResolvedValue(null),
      enableRule: vi.fn().mockResolvedValue(null),
      disableRule: vi.fn().mockResolvedValue(null),
      previewRule: vi.fn().mockResolvedValue({ count: 0, capped: false, sample: [] }),
      orderCheck: vi.fn().mockResolvedValue({
        items: [],
        summary: { waiting: 0, issued: 0, outcomes: [] },
        nextCursor: null,
      }),
      ...overrides.salesDocumentRules,
    } as ApiClient['salesDocumentRules'],
    // #3908. Empty by default: no suggestions and no observed orders is the
    // honest first-run state, so a test opts in to anything richer.
    deliveryOnDocuments: {
      getSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }),
      getCountryFacts: vi.fn().mockResolvedValue({ windowDays: 30, countries: [] }),
      ...overrides.deliveryOnDocuments,
    } as ApiClient['deliveryOnDocuments'],
    giftDocuments: {
      getSettings: vi.fn().mockResolvedValue({
        giftDocumentForm: 'technical-cent',
        giftDocumentFormSource: 'default',
        updatedAt: null,
      }),
      saveSettings: vi.fn().mockResolvedValue({
        giftDocumentForm: 'technical-cent',
        giftDocumentFormSource: 'setting',
        updatedAt: null,
      }),
      getProviders: vi.fn().mockResolvedValue({ providers: [] }),
      ...overrides.giftDocuments,
    } as ApiClient['giftDocuments'],
    // #3056. The default is a connection with no sourcing rules — the honest
    // empty ruleset, so a test that renders the table without opting in gets
    // the "no rules yet" branch rather than rows it never declared.
    sourcingRules: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue(null),
      reorder: vi.fn().mockResolvedValue([]),
      remove: vi.fn().mockResolvedValue(undefined),
      ...overrides.sourcingRules,
    } as ApiClient['sourcingRules'],
    // #2954. A test that never opts in must not reach a real dry run.
    routingDryRun: {
      run: vi.fn().mockRejectedValue(new Error('routingDryRun.run was not mocked')),
      ...overrides.routingDryRun,
    } as ApiClient['routingDryRun'],
    // The default is the healthy-but-empty deployment: no returns, and returns
    // ingestion IS configured — so a test that renders the list without opting
    // in gets the neutral "no returns yet" branch rather than the
    // configuration claim, which no test should assert by accident.
    giftReport: {
      getGiftReport: vi.fn().mockResolvedValue({ groups: [], totals: [] }),
      getGiftBundleReport: vi.fn().mockResolvedValue({ bundles: [], demand: [] }),
      ...overrides.giftReport,
    } as ApiClient['giftReport'],
    releaseState: {
      getState: vi.fn().mockResolvedValue({ enabled: false, cursor: null, user: [], installation: [] }),
      updateCursor: vi.fn(),
      updateItems: vi.fn().mockResolvedValue([]),
      updateSteps: vi.fn().mockResolvedValue([]),
      ...overrides.releaseState,
    } as ApiClient['releaseState'],
    returnGifts: {
      getReturnGifts: vi.fn().mockResolvedValue({ gifts: [], currency: null, refundDeductionGross: 0 }),
      decideReturnGift: vi.fn(),
      ...overrides.returnGifts,
    } as ApiClient['returnGifts'],
    returnReceive: {
      queue: vi.fn().mockResolvedValue([]),
      view: vi.fn(),
      lookup: vi.fn().mockResolvedValue([]),
      receive: vi.fn().mockResolvedValue(undefined),
      dispose: vi.fn().mockResolvedValue(null),
      setAside: vi.fn().mockResolvedValue(undefined),
      adviseExtra: vi.fn().mockResolvedValue(undefined),
      addLine: vi.fn().mockResolvedValue('line-new'),
      addPhoto: vi.fn().mockResolvedValue('photo-1'),
      photos: vi.fn().mockResolvedValue([]),
      ...overrides.returnReceive,
    } as ApiClient['returnReceive'],
    returns: {
      // A plain (non-bundle) line: the preview answers, and nothing blocks the restock.
      getBundleReturnPreview: vi.fn().mockResolvedValue({
        isBundle: false,
        paidPerUnitGross: null,
        components: [],
        splitRefusal: null,
        splitRefusalVariantIds: [],
        returnedShareGross: null,
        allegroRefundHintGross: null,
      }),
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
        counts: { total: 0, orphan: 0, attributed: 0 },
        droppedCount: 0,
      }),
      getIngestionAvailability: vi.fn().mockResolvedValue({ configured: true, connectionIds: [] }),
      // #2383 — the order detail page reads this on every render. Defaulted to
      // the no-returns case so every existing order test keeps its behaviour.
      listReturnEventsForOrder: vi.fn().mockResolvedValue([]),
      // #2646 — the return detail reads this on every render. Defaulted to the
      // no-activity case so every existing returns test keeps its behaviour.
      listReturnEventsForReturn: vi.fn().mockResolvedValue([]),
      ...overrides.returns,
    } as ApiClient['returns'],
    shipments: {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      summary: vi.fn().mockResolvedValue({
        total: 0,
        byStatus: { draft: 0, generated: 0, dispatched: 0, 'in-transit': 0, delivered: 0, failed: 0, cancelled: 0 },
        byView: { held: 0, draft: 0, generated: 0, dispatched: 0, 'in-transit': 0, delivered: 0, failed: 0, cancelled: 0 },
        byProcessor: { omp: 0, carrier: 0 },
        byMethod: { paczkomat: 0, pickup: 0, kurier: 0, omp: 0 },
        byConnection: {},
        waybillRelayStuck: 0,
        toSend: 0,
        failedCauseGroups: [],
      }),
      generateLabel: vi.fn().mockResolvedValue({ kind: 'omp_fulfilled' }),
      cancel: vi.fn().mockResolvedValue({
        id: 'ol_shipment_1',
        status: 'cancelled',
      }),
      notifyDispatched: vi.fn().mockResolvedValue({
        shipmentId: 'ol_shipment_1',
        outcome: 'notified',
        source: 'ok',
        destinations: [],
      }),
      downloadLabel: vi.fn().mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50])])),
      bulkGenerateLabels: vi.fn().mockResolvedValue({ results: [] }),
      downloadProtocol: vi.fn().mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50])])),
      // An empty catalog: the service picker renders nothing unless a test supplies one.
      listShippingServices: vi.fn().mockResolvedValue([]),
      handOver: vi.fn().mockResolvedValue({ handover: null, shipments: [] }),
      listHandovers: vi.fn().mockResolvedValue([]),
      downloadHandoverProtocol: vi.fn().mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50])])),
      retryHandoverProtocol: vi.fn().mockRejectedValue(new Error('retryHandoverProtocol not mocked')),
      // No pickup booking unless a test supplies a carrier that allows it.
      pickupCapabilities: vi.fn().mockResolvedValue({
        canBook: false,
        proposesWindows: false,
        canCancel: false,
        canCancelConfirmed: false,
        issuesProtocol: true,
        dropOffMethods: [],
      }),
      listPickupWindows: vi.fn().mockResolvedValue({ windows: [], dayOnly: false }),
      bookPickup: vi.fn().mockRejectedValue(new Error('bookPickup not mocked')),
      listPickups: vi.fn().mockResolvedValue([]),
      pickupAction: vi.fn().mockRejectedValue(new Error('pickupAction not mocked')),
      ...overrides.shipments,
    } as ApiClient['shipments'],
    syncJobs: {
      enqueue: vi.fn().mockResolvedValue({
        jobId: 'job_1',
        status: 'queued',
      }),
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      getById: vi.fn().mockResolvedValue(null),
      lookupJobForWebhookEvent: vi.fn().mockResolvedValue(null),
      // Default: the worker has not created the row yet.
      lookupJobByIdempotencyKey: vi.fn().mockRejectedValue(new Error('not found')),
      retry: vi.fn().mockResolvedValue(null),
      listGrouped: vi.fn().mockResolvedValue({
        groups: [],
        totalGroups: 0,
        totalJobs: 0,
      }),
      retryGrouped: vi.fn().mockResolvedValue({
        requeuedJobIds: [],
        count: 0,
        skipped: 0,
      }),
      ...overrides.syncJobs,
    } as ApiClient['syncJobs'],
    streamDeadLetters: {
      list: vi.fn().mockResolvedValue({
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
      }),
      count: vi.fn().mockResolvedValue({ count: 0 }),
      ...overrides.streamDeadLetters,
    } as ApiClient['streamDeadLetters'],
    webhookDeliveries: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0 }),
      getById: vi.fn().mockResolvedValue(null),
      ...overrides.webhookDeliveries,
    } as ApiClient['webhookDeliveries'],
    users: {
      list: vi.fn().mockResolvedValue({ users: [], total: 0 }),
      listPackers: vi.fn().mockResolvedValue({ packers: [] }),
      approve: vi.fn().mockResolvedValue(undefined),
      reject: vi.fn().mockResolvedValue(undefined),
      updateRole: vi.fn().mockResolvedValue(undefined),
      updatePackStationLabel: vi.fn().mockResolvedValue(undefined),
      deactivate: vi.fn().mockResolvedValue(undefined),
      reactivate: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      ...overrides.users,
    } as ApiClient['users'],
    system: {
      getConfig: vi.fn().mockResolvedValue({ demoMode: false }),
      ...overrides.system,
    } as ApiClient['system'],
    loginPageSettings: {
      get: vi.fn().mockResolvedValue({
        copy: { pl: {}, en: {} },
        registration: { value: false, source: 'default' },
        maxLength: {
          headline: 60,
          headlineAccent: 60,
          lead: 280,
          formTitle: 60,
          formSubtitle: 140,
          support: 500,
          registerTitle: 60,
          registerSubtitle: 140,
        },
        updatedAt: null,
        updatedBy: null,
      }),
      update: vi.fn().mockResolvedValue(undefined),
      ...overrides.loginPageSettings,
    } as ApiClient['loginPageSettings'],
  };

  // Fold plugin mock defaults, layering caller overrides per namespace. Caller
  // overrides always win (pinned in `plugin-registry.test.ts`). A caller may
  // also pass an override for a plugin namespace that no in-tree mock factory
  // contributes — applied verbatim below.
  const pluginDefaults: Partial<PluginApiNamespaces> = {};
  for (const factory of mockApiNamespaces) {
    Object.assign(pluginDefaults, factory());
  }

  const pluginNamespaces: Record<string, unknown> = {};
  const overridesRecord = overrides as Record<string, unknown>;
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(pluginDefaults)) {
    seen.add(key);
    pluginNamespaces[key] = {
      ...(value as object),
      ...((overridesRecord[key] as object | undefined) ?? {}),
    };
  }
  for (const [key, value] of Object.entries(overridesRecord)) {
    if (seen.has(key) || key in core) continue;
    pluginNamespaces[key] = value;
  }

  return { ...core, ...pluginNamespaces } as ApiClient;
}

/**
 * Default authenticated test session — an `admin`, which the backend's
 * `ROLE_PERMISSIONS` grants **every** permission (`admin: PermissionValues`).
 * Derived from `PermissionValues` rather than hand-listed (#1826): the
 * previous hand-maintained array had silently drifted, omitting
 * `customers:read` / `shipments:read` / `shipments:write` even though a real
 * admin session carries them — so any test asserting an affordance gated on a
 * missing permission was passing for the wrong reason. Deriving it means a
 * newly-added permission can't drift out of this fixture again.
 */
const DEFAULT_TEST_USER: SessionUser = {
  id: 'user_1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  permissions: [...PermissionValues],
  analyticsConsent: true,
};

export function createAuthenticatedSessionAdapter(
  user: SessionUser = DEFAULT_TEST_USER
): SessionAdapter {
  const token = 'test-jwt-token';
  return {
    async getSession(): Promise<Session> {
      return { status: 'authenticated', accessToken: token, user };
    },
    async getAccessToken(): Promise<string> {
      return token;
    },
    async persistSession(): Promise<void> {},
    async clearSession(): Promise<void> {},
  };
}

/**
 * Toast text helpers.
 *
 * `@radix-ui/react-toast` renders every toast twice — once visibly inside the
 * Viewport (`.toast__title` / `.toast__description` in our wrapper) and once
 * inside a hidden `ToastAnnounce` portal for screen readers. The announce
 * portal hides itself ~1000ms after mount, creating a race window where a
 * plain `screen.getByText(...)` intermittently matches both copies and throws.
 * Scope toast-text assertions to the visible `.toast__*` elements to skip the
 * announce portal entirely.
 */
export function findToastTitle(text: string | RegExp): Promise<HTMLElement> {
  return screen.findByText(text, { selector: '.toast__title' });
}

export function getToastTitle(text: string | RegExp): HTMLElement {
  return screen.getByText(text, { selector: '.toast__title' });
}

export function findToastDescription(text: string | RegExp): Promise<HTMLElement> {
  return screen.findByText(text, { selector: '.toast__description' });
}

export function getToastDescription(text: string | RegExp): HTMLElement {
  return screen.getByText(text, { selector: '.toast__description' });
}

/**
 * Replaces `window.localStorage` with one that throws on every access, to
 * exercise the private-browsing / blocked-storage branches. Returns a restore
 * function — call it in `afterEach`.
 *
 * Why not `vi.spyOn(...)`: jsdom's `localStorage` is a Proxy whose set trap
 * writes *stored items*, so both `Storage.prototype` and instance spies are
 * order-dependent — they stop intercepting once another test in the same file
 * restores mocks, silently turning "should not throw" assertions vacuous
 * (#1884). Swapping the whole object out is deterministic.
 */
export function stubUnavailableLocalStorage(): () => void {
  const original = window.localStorage;
  const unavailable = (): never => {
    throw new Error('storage disabled');
  };

  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      clear: unavailable,
      getItem: unavailable,
      key: unavailable,
      length: 0,
      removeItem: unavailable,
      setItem: unavailable,
    },
  });

  return () => {
    Object.defineProperty(window, 'localStorage', { configurable: true, value: original });
  };
}

export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {}
): RenderResult {
  const {
    apiClient = createMockApiClient(),
    route = '/',
    routeState,
    sessionAdapter = createNoopSessionAdapter(),
    plugins = inTreePlugins,
    dataRouter = false,
    ...renderOptions
  } = options;
  // One router per render so a rerender keeps navigation state; the children
  // reach it through context rather than through a route element captured once.
  const router = dataRouter
    ? createMemoryRouter([{ path: '*', element: <DataRouterChildrenSlot /> }], {
        initialEntries: [routeState === undefined ? route : { pathname: route, state: routeState }],
      })
    : null;
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
      },
      mutations: {
        retry: false,
        gcTime: 0,
      },
    },
  });

  window.history.pushState({}, 'Test', route);

  const withProviders = (children: ReactNode): ReactElement => (
    <LocaleProvider locale="en">
      <PluginRegistryProvider plugins={plugins}>
        <SessionProvider adapter={sessionAdapter}>
          <ToastProvider>
            <TooltipProvider>
              <ApiClientProvider client={apiClient}>
                <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
              </ApiClientProvider>
            </TooltipProvider>
          </ToastProvider>
        </SessionProvider>
      </PluginRegistryProvider>
    </LocaleProvider>
  );

  return render(ui, {
    wrapper: ({ children }) =>
      router ? (
        <DataRouterChildrenContext.Provider value={withProviders(children)}>
          <RouterProvider router={router} />
        </DataRouterChildrenContext.Provider>
      ) : (
        <MemoryRouter initialEntries={[routeState === undefined ? route : { pathname: route, state: routeState }]}>
          {withProviders(children)}
        </MemoryRouter>
      ),
    ...renderOptions,
  });
}
