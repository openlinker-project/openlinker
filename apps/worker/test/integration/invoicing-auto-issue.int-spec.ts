/**
 * Invoicing Auto-Issue — End-to-End Integration Test (OL #1120).
 *
 * Drives the core policy composer (`AutoIssueTriggerService.onOrderTransition` —
 * the ADR-007 sync-orchestration seam reached from OrderIngestionService) against
 * the REAL Postgres-backed `ConnectionPort` and `SyncJobsService`, so the
 * per-connection trigger model and the deterministic-key exactly-once gate are
 * exercised against real persistence (not mocks). Seeds an Invoicing connection
 * per trigger model and asserts the `invoicing.issue` jobs the transition does
 * (or does not) enqueue.
 *
 * The full ingestion → adapter → InvoiceRecord path needs a per-connection
 * 'Invoicing' provider adapter wired through the integrations registry; that is
 * covered at unit level (invoice.service.spec / invoicing-issue.handler.spec).
 * Here we assert the enqueue contract and the DB-backed idempotency end-to-end.
 *
 * @module apps/worker/test/integration
 */
import { getTestHarness, resetTestHarness, teardownTestHarness } from './setup';
import type { WorkerIntegrationTestHarness } from './setup';
import { createTestConnection } from './helpers/test-connection.helper';
import { getAllSyncJobs } from './helpers/test-sync-job.helper';
import {
  AUTO_ISSUE_TRIGGER_SERVICE_TOKEN,
  type IAutoIssueTriggerService,
} from '@openlinker/core/invoicing';
import type { Order } from '@openlinker/core/orders';
import type { InvoiceTriggerModel } from '@openlinker/core/invoicing';
import {
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  type ISalesDocumentRulesService,
} from '@openlinker/core/sales-documents';

/** Build a clean unified Order fixture (mirrors the unit-suite shape). */
function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-int-1',
    orderNumber: 'OL-1',
    status: 'processing',
    paymentStatus: 'awaiting',
    items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget' }],
    totals: {
      subtotal: 20,
      tax: 0,
      shipping: 0,
      total: 20,
      currency: 'PLN',
      taxTreatment: 'inclusive',
    },
    billingAddress: {
      firstName: 'Jan',
      lastName: 'Kowalski',
      address1: 'ul. Testowa 1',
      city: 'Poznań',
      postalCode: '60-001',
      country: 'PL',
    },
    // #4488: the rule engine is the only router and needs a delivery country.
    shippingAddress: {
      firstName: 'Jan',
      lastName: 'Kowalski',
      address1: 'ul. Testowa 1',
      city: 'Poznań',
      postalCode: '60-001',
      country: 'PL',
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Order;
}

/** `makeOrder()` delivering to `country`. */
function makeOrderWithDelivery(country: string, overrides: Partial<Order> = {}): Order {
  return makeOrder({
    shippingAddress: {
      firstName: 'Jan',
      lastName: 'Kowalski',
      address1: 'ul. Testowa 1',
      city: 'Poznań',
      postalCode: '60-001',
      country,
    },
    ...overrides,
  });
}

/**
 * Seed an ACTIVE connection that declares the Invoicing capability + trigger
 * model. `config.salesDocument.documentKind: 'invoice'` is what makes the
 * connection an ELIGIBLE `resolveSalesDocumentRouting` candidate at all post-
 * #2155/#2156 (`readSalesDocumentRouting` reads that key, not the bare
 * capability) — without it every seeded connection has zero eligible
 * candidates and `AutoIssueTriggerService` short-circuits to `none` before
 * ever reaching a resolver.
 */
async function seedInvoicingConnection(
  harness: WorkerIntegrationTestHarness,
  triggerModel: InvoiceTriggerModel,
  options: { isPrimary?: boolean } = {},
): Promise<string> {
  const conn = await createTestConnection(harness.getDataSource(), {
    platformType: 'subiekt-gt',
    name: `Invoicing (${triggerModel})`,
    status: 'active',
    // The real registered adapterKey (`subiektAdapterManifest.adapterKey`) is
    // `'subiekt.gt.v1'`, not `'subiekt.bridge.v1'` — the decision-7
    // deeper capability check (#2156) resolves this key against the REAL
    // adapter factory registry, so a wrong key here fails closed with
    // `AdapterNotFoundException` and every positive test in this file silently
    // enqueues zero jobs.
    adapterKey: 'subiekt.gt.v1',
    // The Subiekt bridge token is OPTIONAL and only resolved when
    // `credentialsRef` is truthy (`SubiektAdapterFactory.createAdapters`) —
    // `createTestConnection`'s default `'test-credentials-ref'` does not
    // resolve against the real encrypted-credentials store, so decision-7's
    // deeper capability check would otherwise fail on a generic lookup error.
    // Falsy (not just non-resolvable) — `SubiektAdapterFactory.createAdapters`
    // only resolves credentials when `credentialsRef` is truthy, and the
    // column is NOT NULL so `''` (not `undefined`/`null`) is required here.
    credentialsRef: '',
    // #4488: `isPrimary` is written only to prove it is no longer read.
    // `bridgeBaseUrl` is required for `SubiektAdapterFactory` to construct the
    // real adapter at all (decision-7's deeper capability check resolves it) —
    // never dialed in these tests, only used to pass config validation.
    config: {
      bridgeBaseUrl: 'http://localhost:9999',
      invoicing: { triggerModel, ...(options.isPrimary === true ? { isPrimary: true } : {}) },
      salesDocument: { documentKind: 'invoice' },
    },
    enabledCapabilities: ['Invoicing'],
  });
  return conn.id;
}

/** All invoicing.issue jobs currently in the DB (newest first). */
async function invoicingJobs(harness: WorkerIntegrationTestHarness) {
  const all = await getAllSyncJobs(harness.getDataSource());
  return all.filter((j) => j.jobType === 'invoicing.issue');
}

describe('Invoicing Auto-Issue Integration (OL #1120)', () => {
  let harness: WorkerIntegrationTestHarness;
  let trigger: IAutoIssueTriggerService;
  let salesDocumentRules: ISalesDocumentRulesService;

  /**
   * #4488: with the primary-connection fallback retired, an order with no rule
   * and no country default goes to the `'*'` (Rest of world) default - which
   * is what migration `1966500000001` writes for an install that relied on the
   * fallback. Seeding the same row here is what keeps these dispatch tests
   * about dispatch.
   */
  async function seedRoutedInvoicingConnection(triggerModel: InvoiceTriggerModel): Promise<string> {
    const connId = await seedInvoicingConnection(harness, triggerModel);
    await salesDocumentRules.upsertCountryDefault({
      country: '*',
      documentKind: 'invoice',
      connectionId: connId,
    });
    return connId;
  }

  beforeAll(async () => {
    harness = await getTestHarness();
    trigger = harness.get<IAutoIssueTriggerService>(AUTO_ISSUE_TRIGGER_SERVICE_TOKEN);
    salesDocumentRules = harness.get<ISalesDocumentRulesService>(
      SALES_DOCUMENT_RULES_SERVICE_TOKEN,
    );
  });

  afterEach(async () => {
    await resetTestHarness();
  });

  afterAll(async () => {
    await teardownTestHarness();
  });

  describe('auto-on-paid', () => {
    it('a paid order transition enqueues exactly one invoicing.issue job with the deterministic key', async () => {
      const connId = await seedRoutedInvoicingConnection('auto-on-paid');
      const order = makeOrder({ id: 'order-paid-1', paymentStatus: 'paid' });

      await trigger.onOrderTransition(order, 'src-conn-1', 'evt-1');

      const jobs = await invoicingJobs(harness);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].connectionId).toBe(connId);
      // F4: deterministic key `invoice:{connId}:{orderId}`, threaded into the row
      // AND the payload.
      expect(jobs[0].idempotencyKey).toBe(`invoice:${connId}:order-paid-1`);
      expect((jobs[0].payloadJson as { idempotencyKey: string }).idempotencyKey).toBe(
        `invoice:${connId}:order-paid-1`,
      );
    });

    it('a re-delivered paid event produces NO second job (D7 — deterministic-key short-circuit)', async () => {
      const connId = await seedRoutedInvoicingConnection('auto-on-paid');
      const order = makeOrder({ id: 'order-paid-dupe', paymentStatus: 'paid' });

      // First delivery enqueues.
      await trigger.onOrderTransition(order, 'src-conn-1', 'evt-1');
      // Re-delivery of the SAME order/connection: same deterministic key →
      // SyncJobsService.schedule is a no-op against the existing row.
      await trigger.onOrderTransition(order, 'src-conn-1', 'evt-1-redeliver');

      const jobs = await invoicingJobs(harness);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].idempotencyKey).toBe(`invoice:${connId}:order-paid-dupe`);
    });

    it('a non-paid order on an auto-on-paid connection enqueues nothing', async () => {
      await seedRoutedInvoicingConnection('auto-on-paid');
      await trigger.onOrderTransition(
        makeOrder({ id: 'order-awaiting', paymentStatus: 'awaiting' }),
        'src-conn-1',
      );
      expect(await invoicingJobs(harness)).toHaveLength(0);
    });
  });

  describe('auto-on-shipped', () => {
    it('a shipped order transition enqueues exactly one invoicing.issue job', async () => {
      const connId = await seedRoutedInvoicingConnection('auto-on-shipped');
      await trigger.onOrderTransition(
        makeOrder({ id: 'order-shipped', status: 'shipped' }),
        'src-conn-1',
      );
      const jobs = await invoicingJobs(harness);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].connectionId).toBe(connId);
      expect(jobs[0].idempotencyKey).toBe(`invoice:${connId}:order-shipped`);
    });

    it('a non-shipped order on an auto-on-shipped connection enqueues nothing', async () => {
      await seedRoutedInvoicingConnection('auto-on-shipped');
      await trigger.onOrderTransition(
        makeOrder({ id: 'order-proc', status: 'processing', paymentStatus: 'paid' }),
        'src-conn-1',
      );
      expect(await invoicingJobs(harness)).toHaveLength(0);
    });
  });

  describe('manual', () => {
    it('a manual connection produces ZERO invoicing.issue jobs even for a paid+shipped order', async () => {
      await seedRoutedInvoicingConnection('manual');
      await trigger.onOrderTransition(
        makeOrder({ id: 'order-manual', status: 'shipped', paymentStatus: 'paid' }),
        'src-conn-1',
      );
      expect(await invoicingJobs(harness)).toHaveLength(0);
    });
  });

  // #2047: one sale is one invoice, so several eligible Invoicing connections
  // never fan out. #4488: which one issues is the rule engine's alone - the
  // `isPrimary` fallback is retired, so without a rule or default nothing issues.
  describe('one connection per order (#2047, #4488)', () => {
    it('only the connection the Rest of world default names enqueues, even when siblings would qualify', async () => {
      const routed = await seedRoutedInvoicingConnection('auto-on-paid');
      await seedInvoicingConnection(harness, 'auto-on-paid');
      await seedInvoicingConnection(harness, 'manual');

      await trigger.onOrderTransition(
        makeOrder({ id: 'order-mixed', status: 'processing', paymentStatus: 'paid' }),
        'src-conn-1',
      );

      const jobs = await invoicingJobs(harness);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].connectionId).toBe(routed);
      expect(jobs[0].idempotencyKey).toBe(`invoice:${routed}:order-mixed`);
    });

    it('with no rule or default nothing enqueues, even with a connection marked primary', async () => {
      await seedInvoicingConnection(harness, 'auto-on-paid', { isPrimary: true });
      await seedInvoicingConnection(harness, 'auto-on-shipped');

      await trigger.onOrderTransition(
        makeOrder({ id: 'order-ambiguous', status: 'processing', paymentStatus: 'paid' }),
        'src-conn-1',
      );

      expect(await invoicingJobs(harness)).toHaveLength(0);
    });

    it('a default on a manual connection issues nothing', async () => {
      await seedRoutedInvoicingConnection('manual');
      await seedInvoicingConnection(harness, 'auto-on-paid');

      await trigger.onOrderTransition(
        makeOrder({ id: 'order-manual-default', status: 'processing', paymentStatus: 'paid' }),
        'src-conn-1',
      );

      expect(await invoicingJobs(harness)).toHaveLength(0);
    });
  });

  // #2173: `AutoIssueTriggerService` consults the country-agnostic rule engine
  // (#2170) - since #4488 the only router - against the REAL
  // Postgres-backed `SalesDocumentRulesService` (not a mock) — complementing
  // the mocked-rule-engine unit tests in `auto-issue-trigger.service.spec.ts`.
  // `sales_document_rules` / `sales_document_country_defaults` cascade-delete
  // with their referenced connection (migration FK, `ON DELETE CASCADE`), so
  // `resetTestHarness()`'s `TRUNCATE TABLE connections CASCADE` also clears
  // them between tests — no manual cleanup needed.
  describe('rule-engine-first routing (#2173)', () => {
    it("an order whose country has a configured country default (no rules, no tax-id condition) routes to that default's connection/kind", async () => {
      const connId = await seedInvoicingConnection(harness, 'auto-on-paid');
      await salesDocumentRules.upsertCountryDefault({
        country: 'DE',
        documentKind: 'invoice',
        connectionId: connId,
      });

      const order = makeOrderWithDelivery('DE', {
        id: 'order-de-country-default',
        paymentStatus: 'paid',
      });
      await trigger.onOrderTransition(order, 'src-conn-1', 'evt-1');

      const jobs = await invoicingJobs(harness);
      expect(jobs).toHaveLength(1);
      expect(jobs[0].connectionId).toBe(connId);
      expect(jobs[0].idempotencyKey).toBe(`invoice:${connId}:order-de-country-default`);
    });

    it('an order whose country has NO configuration and no Rest of world default is held (#4488)', async () => {
      // The single lone connection used to win through the retired fallback.
      await seedInvoicingConnection(harness, 'auto-on-paid', { isPrimary: true });
      const order = makeOrderWithDelivery('PL', {
        id: 'order-pl-held',
        paymentStatus: 'paid',
      });

      await trigger.onOrderTransition(order, 'src-conn-1', 'evt-1');

      expect(await invoicingJobs(harness)).toHaveLength(0);
    });
  });
});
