/**
 * AutoIssueTriggerService unit tests (OL #1120, #2156, #2173). Mocks
 * `ConnectionPort` + `ISyncJobsService` + `IIntegrationsService` +
 * `IInvoiceService` + `ISalesDocumentRulesService`; asserts cross-capability
 * connection discovery, routing resolution via the rule engine (the
 * primary-connection fallback retired by #4488),
 * per-kind dispatch (invoice / fiscal-receipt), the deeper
 * `getSupportedDocumentTypes()` capability check, deterministic-key
 * idempotency, plain-object payload (#12), and PII-safe per-connection
 * isolation.
 *
 * @module libs/core/src/invoicing/application/services
 */
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import type { ModuleRef } from '@nestjs/core';
import {
  AutoIssueTriggerService,
  AUTO_ISSUE_RETRY_BUDGET,
} from './auto-issue-trigger.service';
import { BuyerProfile } from '../../domain/entities/buyer-profile.entity';
import { ConnectionNotFoundException } from '@openlinker/core/identifier-mapping';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { ISyncJobsService } from '@openlinker/core/sync';
import type { IIntegrationsService } from '@openlinker/core/integrations';
import type { Order } from '@openlinker/core/orders';
import type { IInvoiceService } from './invoice.service.interface';
import { InvoiceRecord } from '../../domain/entities/invoice-record.entity';
import type { InvoiceStatus, InvoiceFailureMode } from '../../domain/types/invoicing.types';
import type {
  ISalesDocumentRulesService,
  ISalesDocumentSettingsService,
  SalesDocumentDecision,
} from '@openlinker/core/sales-documents';
import { FiscalRegistrationRecord } from '@openlinker/core/fiscalization';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'order-1',
    status: 'processing',
    paymentStatus: 'awaiting',
    // A rated line is the ordinary case now (#2248): the gate refuses a
    // rate-less order before the trigger-model gate is even reached, so an
    // unrated fixture would make every test here exercise the refusal instead
    // of the behaviour it names. The refusal has its own tests below.
    items: [
      { id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget', taxRate: '23' },
    ],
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
    // #4488: the rule engine is the only router, and it needs a delivery
    // country - so every fixture carries one by default.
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
  };
}

/**
 * `makeOrder()` with the delivery (shipping) address pinned to `country`, for
 * the rule-engine-wiring tests that assert which country reaches the facts.
 */
function makeOrderWithDelivery(overrides: Partial<Order> = {}, country = 'PL'): Order {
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
 * Builds a connection that is a sales-document routing CANDIDATE by default —
 * `config.salesDocument.documentKind` defaults to `'invoice'` and
 * `enabledCapabilities` to `['Invoicing']`, mirroring what an operator must now
 * configure post-#2155/#2156 for the router to consider it at all. Passing a
 * full `config` override skips this default merge, so callers that do so must
 * include `salesDocument.documentKind` themselves if the connection should
 * remain a candidate.
 */
function makeConnection(triggerModel: string | undefined, overrides: Partial<Connection> = {}): Connection {
  const defaultConfig = {
    ...(triggerModel === undefined ? {} : { invoicing: { triggerModel } }),
    salesDocument: { documentKind: 'invoice' },
  };
  return {
    id: overrides.id ?? 'conn-inv-1',
    platformType: 'subiekt-gt',
    name: 'Invoicing conn',
    status: 'active',
    config: overrides.config ?? defaultConfig,
    credentialsRef: 'cred-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    adapterKey: 'subiekt-gt',
    enabledCapabilities: ['Invoicing'],
    ...overrides,
  } as Connection;
}

/** A connection whose only routed kind is `'fiscal-receipt'`. */
function makeFiscalConnection(
  triggerModel: string | undefined,
  overrides: Partial<Connection> = {},
): Connection {
  return makeConnection(triggerModel, {
    id: 'conn-fiscal-1',
    platformType: 'eparagony',
    enabledCapabilities: ['Fiscalization'],
    config: {
      ...(triggerModel === undefined ? {} : { invoicing: { triggerModel } }),
      salesDocument: { documentKind: 'fiscal-receipt' },
    },
    ...overrides,
  });
}

describe('AutoIssueTriggerService', () => {
  let connectionPort: jest.Mocked<Pick<ConnectionPort, 'list' | 'get'>>;
  let syncJobs: jest.Mocked<ISyncJobsService>;
  let integrations: jest.Mocked<Pick<IIntegrationsService, 'getCapabilityAdapter'>>;
  let invoices: jest.Mocked<Pick<IInvoiceService, 'getLatestInvoiceForOrder'>>;
  let salesDocumentRules: jest.Mocked<Pick<ISalesDocumentRulesService, 'resolveRouting'>>;
  let moduleRef: { get: jest.Mock };
  let service: AutoIssueTriggerService;
  let warnSpy: jest.SpyInstance<void, [message: string]>;
  let errorSpy: jest.SpyInstance<void, [message: string]>;

  beforeEach(() => {
    connectionPort = { list: jest.fn(), get: jest.fn() };
    syncJobs = {
      schedule: jest.fn().mockResolvedValue({} as never),
      requeueDeadByIdempotencyKey: jest.fn().mockResolvedValue(false),
      findJobByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findJobs: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      requeueStuckJobs: jest.fn().mockResolvedValue(0),
      pruneTerminalJobs: jest.fn().mockResolvedValue(0),
      discardQueuedJobs: jest.fn().mockResolvedValue(0),
      findLastSucceededJob: jest.fn().mockResolvedValue(null),
      findActiveJobByPayloadValue: jest.fn().mockResolvedValue(null),
      findEnabledPollTask: jest.fn().mockReturnValue(null),
      findEnabledTaskByJobType: jest.fn().mockReturnValue(null),
    };
    // Every invoice-kind test defaults to a fully-supporting Invoicing
    // adapter, so the decision-7 deeper check never spuriously blocks
    // pre-existing scenarios; tests that specifically exercise the check
    // override this mock.
    integrations = {
      getCapabilityAdapter: jest.fn().mockResolvedValue({
        getSupportedDocumentTypes: () => ['invoice'],
      }),
    };
    // #2100: the gate reads the order's own invoice projection before reporting a
    // block. Default = no document, so the block paths are reachable; the
    // suppression + read-failure cases override it per test.
    invoices = { getLatestInvoiceForOrder: jest.fn().mockResolvedValue(null) };
    // #4488: the rule engine is the only router (the primary-connection
    // fallback is retired). The default stands in for an install whose `'*'`
    // Rest of world default names the ONE connection declaring a single
    // document kind, so the dispatch-focused tests below keep exercising
    // dispatch; with zero or several such connections it answers
    // "no configuration", which now holds the order.
    salesDocumentRules = {
      resolveRouting: jest.fn().mockImplementation(async (): Promise<SalesDocumentDecision> => {
        const listed = connectionPort.list.mock.results.at(-1)?.value as
          | Promise<Connection[]>
          | undefined;
        const routable = ((await listed) ?? []).flatMap((connection) => {
          if (
            !connection.enabledCapabilities.includes('Invoicing') &&
            !connection.enabledCapabilities.includes('Fiscalization')
          ) {
            return [];
          }
          const kind = (connection.config as { salesDocument?: { documentKind?: unknown } })
            ?.salesDocument?.documentKind;
          return kind === 'invoice' || kind === 'fiscal-receipt'
            ? [{ connectionId: connection.id, documentKind: kind }]
            : [];
        });
        return routable.length === 1
          ? { kind: 'route', documentKind: routable[0].documentKind, connectionId: routable[0].connectionId }
          : { kind: 'unresolved', reason: 'no-configuration-for-country' };
      }),
    };
    // Default: fiscalization is not wired into this process (mirrors
    // `InvoiceService.resolveFiscalRegistrationService`'s own spec default)
    // — the reportBlock cross-kind check (review finding 6) is a no-op
    // unless a test explicitly wires a fiscal-registration-service mock via
    // `moduleRef.get.mockReturnValueOnce(...)`.
    moduleRef = {
      get: jest.fn(() => {
        throw new Error('FiscalizationModule not registered in this process');
      }),
    };
    service = new AutoIssueTriggerService(
      connectionPort as unknown as ConnectionPort,
      syncJobs as unknown as ISyncJobsService,
      integrations as unknown as IIntegrationsService,
      invoices as unknown as IInvoiceService,
      salesDocumentRules as unknown as ISalesDocumentRulesService,
      {
        getGiftDocumentForm: jest.fn().mockResolvedValue({ form: 'technical-cent', source: 'default' }),
      } as unknown as ISalesDocumentSettingsService,
      moduleRef as unknown as ModuleRef,
      singleSalesSpaceScopeService(),
    );
    // Silence + capture the PII-safe envelope log.
    warnSpy = jest
      .spyOn(
        (service as unknown as { logger: { warn: (m: string) => void } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined) as jest.SpyInstance<void, [message: string]>;
    // Routing-unresolved / dispatch-validation refusals log at ERROR (a
    // misconfiguration that silently suppresses issuance), not WARN.
    errorSpy = jest
      .spyOn(
        (service as unknown as { logger: { error: (m: string) => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined) as jest.SpyInstance<void, [message: string]>;
  });

  afterEach(() => jest.restoreAllMocks());

  /** The order-hold service (#3597) stays absent, as in a process without orders. */
  const registerOnlyFiscalService = (fiscal: unknown): void => {
    moduleRef.get.mockImplementation((token: symbol) => {
      if (token.description === 'IOrderHoldService') throw new Error('not registered in this process');
      return fiscal;
    });
  };

  describe('order held for a fraud review (#3597)', () => {
    const holds = { getOpenHold: jest.fn() };

    beforeEach(() => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      moduleRef.get.mockImplementation((token: symbol) => {
        if (token.description === 'IOrderHoldService') return holds;
        throw new Error('not registered in this process');
      });
    });

    it('should issue nothing and report the hold while the review is open', async () => {
      holds.getOpenHold.mockResolvedValue({ needsFraudReview: true });
      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'fraud-review-hold' } });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it.each([null, { needsFraudReview: false }])('should issue as usual for the hold %p', async (hold) => {
      holds.getOpenHold.mockResolvedValue(hold);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('should issue nothing when the hold cannot be read', async () => {
      holds.getOpenHold.mockRejectedValue(new Error('db down'));
      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(outcome).toEqual({ kind: 'indeterminate' });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });
  });

  describe('gift form reaches the invoice mapper (#3930)', () => {
    const giftOrder = (): Order =>
      makeOrder({
        paymentStatus: 'paid',
        items: [
          { id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget', taxRate: '23' },
          {
            id: 'i2',
            productId: 'p2',
            quantity: 1,
            price: 0,
            name: 'Spoon',
            taxRate: '23',
            gift: { source: 'channel' },
          },
        ],
      });
    const scheduledLines = (): { unitPriceGross: number; quantity: number }[] =>
      syncJobs.schedule.mock.calls[0][0].payload.lines as { unitPriceGross: number; quantity: number }[];

    it('should carry the gift as a technical cent by default', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(giftOrder(), 'src-1', 'evt-1');
      const lines = scheduledLines();
      expect(lines).toHaveLength(3);
      expect(lines.at(-1)?.unitPriceGross).toBeCloseTo(0.01);
      const total = lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(total).toBe(2000);
    });

    it('should omit the gift when the connection chose omit', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(
        makeConnection('auto-on-paid', { id: 'src-1', config: { giftOnDocuments: { form: 'omit' } } }),
      );
      await service.onOrderTransition(giftOrder(), 'src-1', 'evt-1');
      expect(scheduledLines()).toHaveLength(1);
    });

    it('should take 0.01 from a paid line when the source connection chose show and the adapter refuses zero', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(
        makeConnection('auto-on-paid', {
          id: 'src-1',
          config: { giftOnDocuments: { form: 'show' } },
        }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({
        getSupportedDocumentTypes: () => ['invoice'],
        acceptsZeroValueLine: () => false,
      });
      await service.onOrderTransition(giftOrder(), 'src-1', 'evt-1');
      const lines = scheduledLines();
      expect(lines).toHaveLength(3);
      expect(lines.at(-1)?.unitPriceGross).toBeCloseTo(0.01);
      const total = lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(total).toBe(2000);
    });

    it('should keep a 0.00 line when the adapter declares it accepts zero', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(
        makeConnection('auto-on-paid', {
          id: 'src-1',
          config: { giftOnDocuments: { form: 'show' } },
        }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({
        getSupportedDocumentTypes: () => ['invoice'],
        acceptsZeroValueLine: () => true,
      });
      await service.onOrderTransition(giftOrder(), 'src-1', 'evt-1');
      expect(scheduledLines().at(-1)?.unitPriceGross).toBe(0);
    });
  });

  describe('onOrderTransition — trigger-model gating (invoice kind)', () => {
    it('auto-on-paid: paid order enqueues exactly one invoicing.issue job', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1', 'evt-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('invoicing.issue');
    });

    it('auto-on-paid: NON-paid payment statuses (awaiting) do NOT enqueue', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'awaiting' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('auto-on-paid: cod does NOT enqueue (cod ≠ paid)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'cod' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    // #3365 audit: an order whose source reports NO payment status is a
    // different fact from one reporting it unpaid, and the difference was
    // invisible. `waiting` is legitimately not a block, so nothing is
    // persisted and no badge renders - a connection whose source never
    // populates the field waits for ever with no document, no warehouse
    // release and no stock movement, and nothing anywhere says so.
    it('auto-on-paid: warns ONCE per connection when the source reports no payment status', async () => {
      const warn = jest
        .spyOn(
          (service as unknown as { logger: { warn: (m: string) => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      await service.onOrderTransition(makeOrder({ paymentStatus: undefined }), 'src-1');
      await service.onOrderTransition(makeOrder({ paymentStatus: undefined }), 'src-1');

      const viability = warn.mock.calls.filter((call) =>
        String(call[0]).includes('reports NO payment status'),
      );
      expect(viability).toHaveLength(1);
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    // An order the source says IS unpaid is the ordinary, correct wait. Warning
    // on it would bury the one above under every unpaid order on the stack.
    it('auto-on-paid: does NOT warn for an order reported unpaid', async () => {
      const warn = jest
        .spyOn(
          (service as unknown as { logger: { warn: (m: string) => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'awaiting' }), 'src-1');

      expect(
        warn.mock.calls.filter((call) => String(call[0]).includes('reports NO payment status')),
      ).toHaveLength(0);
      warn.mockRestore();
    });

    it('auto-on-shipped: order.status === shipped enqueues', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-shipped')]);
      await service.onOrderTransition(makeOrder({ status: 'shipped' }), 'src-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('auto-on-shipped: non-shipped status does NOT enqueue', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-shipped')]);
      await service.onOrderTransition(makeOrder({ status: 'processing' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('auto-on-shipped: non-shipped order warns ONCE per connection (F7/D6 viability log, PII-clean)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-shipped', { id: 'ship-1' })]);

      // Two non-shipped transitions on the same connection.
      await service.onOrderTransition(makeOrder({ status: 'processing' }), 'src-1');
      await service.onOrderTransition(makeOrder({ status: 'processing' }), 'src-1');

      // Warned exactly once (not per poll), and the envelope is PII-clean.
      const viabilityWarns = warnSpy.mock.calls
        .map((c) => c[0])
        .filter((m) => m.includes('has not yet seen'));
      expect(viabilityWarns).toHaveLength(1);
      expect(viabilityWarns[0]).toContain('connectionId=ship-1');
      expect(viabilityWarns[0]).toContain('observedStatus=processing');
      expect(viabilityWarns[0]).not.toContain('Jan Kowalski');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('manual: enqueues ZERO jobs (no-op)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      await service.onOrderTransition(
        makeOrder({ status: 'shipped', paymentStatus: 'paid' }),
        'src-1',
      );
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    // #3583: batched queues a paid order for its connection's next run.
    it('batched: a paid order is queued for its connection and kind, nothing enqueued', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);
      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'trigger-model-batched',
          connectionId: 'conn-inv-1',
          documentKind: 'invoice',
        },
      });
    });

    it('batched: an unpaid order is only waiting, never queued', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);
      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'awaiting' }),
        'src-1',
      );
      expect(outcome).toEqual({ kind: 'none' });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it("batched: inside the connection's own run, enqueues the same job and key as auto-on-paid", async () => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);
      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        null,
        null,
        undefined,
        { batchRun: { connectionId: 'conn-inv-1', documentKinds: ['invoice'] } },
      );
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0]).toMatchObject({
        jobType: 'invoicing.issue',
        idempotencyKey: 'invoice:conn-inv-1:order-1',
      });
      expect(outcome).toEqual({
        kind: 'none',
        enqueued: {
          connectionId: 'conn-inv-1',
          documentKind: 'invoice',
          idempotencyKey: 'invoice:conn-inv-1:order-1',
        },
      });
    });

    it.each([
      ['another connection', { connectionId: 'other-conn', documentKinds: ['invoice'] }],
      ['another kind', { connectionId: 'conn-inv-1', documentKinds: ['fiscal-receipt'] }],
    ])('batched: a run for %s leaves the order queued', async (_label, batchRun) => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);
      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        null,
        null,
        undefined,
        { batchRun },
      );
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'trigger-model-batched' } });
    });

    it('batched: a run reports an order that already carries a document, and enqueues nothing', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue({
        blocksIssuanceElsewhere: true,
      } as never);
      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(outcome).toEqual({ kind: 'none', alreadyDocumented: true });
    });

    // One connection per case: with two candidates and no primary the router
    // would refuse for an unrelated reason, making the assertion pass without
    // exercising the trigger-model default at all.
    it.each([
      ['unset', undefined],
      ['unrecognized', 'nonsense'],
    ])('%s triggerModel defaults to manual (no enqueue)', async (_label, model) => {
      connectionPort.list.mockResolvedValue([
        makeConnection(model, { id: 'c-default' }),
      ]);
      await service.onOrderTransition(
        makeOrder({ status: 'shipped', paymentStatus: 'paid' }),
        'src-1',
      );
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });
  });

  // #4472: an automation step is the instruction to issue now, so `explicit`
  // skips the trigger model - and nothing else.
  describe('explicit issue from an automation step (#4472)', () => {
    const explicit = (order: Order): Promise<unknown> =>
      service.onOrderTransition(order, 'src-1', undefined, null, null, undefined, { explicit: true });

    it.each([
      ['manual', makeOrder({ paymentStatus: 'paid' })],
      ['auto-on-paid', makeOrder({ paymentStatus: 'awaiting' })],
      ['batched', makeOrder({ paymentStatus: 'paid' })],
      ['auto-on-shipped', makeOrder({ status: 'processing' })],
    ])('%s: issues when explicit and waits when not', async (model, order) => {
      connectionPort.list.mockResolvedValue([makeConnection(model)]);

      await service.onOrderTransition(order, 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();

      await explicit(order);
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('invoicing.issue');
    });

    it('still refuses when routing cannot decide', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('manual', { id: 'conn-a' }),
        makeConnection('manual', { id: 'conn-b' }),
      ]);
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'ambiguous-connection-no-primary',
      });

      const outcome = await explicit(makeOrder({ paymentStatus: 'paid' }));

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'unresolved-routing' } });
    });

    it('still refuses an order that already carries a document', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue({ blocksIssuanceElsewhere: true } as never);

      const outcome = await explicit(makeOrder({ paymentStatus: 'paid' }));

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({ kind: 'none', alreadyDocumented: true });
    });

    it('fiscal receipt: issues when explicit, and refuses an order already registered elsewhere', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('manual')]);
      const order = makeOrder({ paymentStatus: 'paid' });
      const getByOrderId = jest.fn().mockResolvedValue([{ blocksFurtherRegistration: false }]);
      registerOnlyFiscalService({ getByOrderId });

      await explicit(order);
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('fiscalization.register');

      syncJobs.schedule.mockClear();
      getByOrderId.mockResolvedValue([{ blocksFurtherRegistration: true }]);

      expect(await explicit(order)).toEqual({ kind: 'none', alreadyDocumented: true });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });
  });

  // #3582: each kind reads its own trigger model, with the legacy key as the
  // fallback. Both map entries are set on single-kind connections, so a gate
  // that read the wrong kind's entry would fail these, not pass by accident.
  describe('kind-scoped trigger model (#3582)', () => {
    const both = { invoice: 'batched', 'fiscal-receipt': 'auto-on-paid' };

    it('registers a receipt at once while invoices on the same config are batched', async () => {
      connectionPort.list.mockResolvedValue([
        makeFiscalConnection(undefined, {
          config: { salesDocument: { documentKind: 'fiscal-receipt', triggerModels: both } },
        }),
      ]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('fiscalization.register');
    });

    it('holds an invoice for the batch while receipts on the same config issue at once', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection(undefined, {
          config: { salesDocument: { documentKind: 'invoice', triggerModels: both } },
        }),
      ]);

      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: { reason: 'trigger-model-batched', documentKind: 'invoice' },
      });
    });

    it('lets the kind-scoped value override the legacy key for that kind only', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection(undefined, {
          config: {
            invoicing: { triggerModel: 'manual' },
            salesDocument: { documentKind: 'invoice', triggerModels: { invoice: 'auto-on-paid' } },
          },
        }),
      ]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('invoicing.issue');
    });

    it('falls back to the legacy key when the kind-scoped value is unrecognised', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection(undefined, {
          config: {
            invoicing: { triggerModel: 'auto-on-paid' },
            salesDocument: { documentKind: 'invoice', triggerModels: { invoice: 'nonsense' } },
          },
        }),
      ]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('keeps a legacy-only config issuing the receipt kind exactly as before the split', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('fiscalization.register');
    });
  });

  describe('cross-capability connection discovery (#2156)', () => {
    it('excludes connections without Invoicing or Fiscalization capability', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'no-cap', enabledCapabilities: ['OrderSource'] }),
      ]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('queries only ACTIVE connections (D8 — active-only)', async () => {
      connectionPort.list.mockResolvedValue([]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(connectionPort.list).toHaveBeenCalledWith({ status: 'active' });
    });

    it('a connection with ONLY Fiscalization enabled is discovered and can win the routing decision', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('fiscalization.register');
    });

    it('a connection carrying no config.salesDocument.documentKind is NOT a routing candidate, and says so', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'unconfigured', config: { invoicing: { triggerModel: 'auto-on-paid' } } }),
      ]);
      const outcome = await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      // Zero eligible candidates still short-circuits before the resolver, so
      // there is no spurious "ambiguous" reason - but since #3365 the exit is
      // REPORTED rather than silent, because the remedy is one operator
      // action on a screen that exists.
      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: { unresolvedReason: 'no-connection-declares-document-kind' },
      });
    });
  });

  describe('idempotency / payload (F4)', () => {
    it('schedules with deterministic idempotencyKey `invoice:{connId}:{orderId}` threaded twice', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'conn-X' })]);
      await service.onOrderTransition(makeOrder({ id: 'order-Z', paymentStatus: 'paid' }), 'src-1');
      const input = syncJobs.schedule.mock.calls[0][0];
      expect(input.idempotencyKey).toBe('invoice:conn-X:order-Z');
      expect((input.payload as { idempotencyKey: string }).idempotencyKey).toBe(
        'invoice:conn-X:order-Z',
      );
    });

    it('scheduled job carries maxAttempts === AUTO_ISSUE_RETRY_BUDGET and a present runAfter Date', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const input = syncJobs.schedule.mock.calls[0][0];
      expect(input.maxAttempts).toBe(AUTO_ISSUE_RETRY_BUDGET);
      expect(input.runAfter).toBeInstanceOf(Date);
    });
  });

  describe('command composition fidelity (invoice)', () => {
    it('payload buyer carries the REAL billing name+address (not redacted)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const buyer = (syncJobs.schedule.mock.calls[0][0].payload as { buyer: { name: string; address: { line1: string } } }).buyer;
      expect(buyer.name).toBe('Jan Kowalski');
      expect(buyer.address.line1).toBe('ul. Testowa 1');
    });

    it('payload buyer is a PLAIN object (no BuyerProfile prototype / isCompany getter) (#12)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const buyer = (syncJobs.schedule.mock.calls[0][0].payload as { buyer: object }).buyer;
      expect(buyer).not.toBeInstanceOf(BuyerProfile);
      expect((buyer as { isCompany?: unknown }).isCompany).toBeUndefined();
    });

    it('payload carries saleDate from order.placedAt (P_6 seam, #1525)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid', placedAt: new Date('2026-06-19T14:30:00.000Z') }),
        'src-1',
      );
      const payload = syncJobs.schedule.mock.calls[0][0].payload as { saleDate?: string };
      expect(payload.saleDate).toBe('2026-06-19');
    });

    it('payload omits saleDate entirely when the order has no placedAt', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const payload = syncJobs.schedule.mock.calls[0][0].payload;
      expect('saleDate' in payload).toBe(false);
    });

    it('payload buyer carries order.customerEmail (#1797)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid', customerEmail: 'buyer@example.com' }),
        'src-1',
      );
      const buyer = (syncJobs.schedule.mock.calls[0][0].payload as { buyer: { email?: string | null } })
        .buyer;
      expect(buyer.email).toBe('buyer@example.com');
    });

    it('payload buyer.email is null when the order has no customerEmail (#1797)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const buyer = (syncJobs.schedule.mock.calls[0][0].payload as { buyer: { email?: string | null } })
        .buyer;
      expect(buyer.email).toBeNull();
    });

    it('no buyerTaxId ⇒ buyer type "private" (B2C-only MVP)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const buyer = (syncJobs.schedule.mock.calls[0][0].payload as { buyer: { type: string; taxId: unknown } }).buyer;
      expect(buyer.type).toBe('private');
      expect(buyer.taxId).toBeNull();
    });

    // ---------------------------------------------------------------------
    // #3224 — the buyer tax number on an AUTO-ISSUED invoice.
    //
    // #3187 threaded the persisted three-state `order_records.buyerTaxId`
    // into the fiscal-receipt branch only. The invoice branch took no such
    // argument, so every auto-issued invoice went out with `taxId: null` and
    // `type: 'private'` — including the ones a routing rule had selected
    // *because* the buyer has a tax number. This path decides, unattended,
    // what a paid order gets, so both arms are pinned.
    // ---------------------------------------------------------------------
    function issuedBuyer(): { type: string; taxId: { scheme?: string; value: string } | null } {
      return (
        syncJobs.schedule.mock.calls[0][0].payload as {
          buyer: { type: string; taxId: { scheme?: string; value: string } | null };
        }
      ).buyer;
    }

    it('a known buyer tax number reaches the auto-issued invoice (#3224)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        undefined,
        '5213796333',
      );

      const buyer = issuedBuyer();
      expect(buyer.taxId).toEqual({ value: '5213796333' });
      expect(buyer.type).toBe('company');
    });

    // ADR-073 decision 1: every `scheme` in the tree is produced by an adapter
    // or an HTTP caller, never by core. Minting one here would make core name a
    // country's identifier system, and a mis-set default silently mislabels
    // every document.
    it('core mints NO scheme for the auto-issued invoice (#3224, ADR-073 decision 1)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        undefined,
        '5213796333',
      );

      expect(issuedBuyer().taxId?.scheme).toBeUndefined();
    });

    // The column's three states collapse to two on a document: only a real
    // number is something to send. "Asserted none" and "not asserted" differ
    // for ROUTING (they decide which document is issued) and are identical
    // once the document is being composed.
    it('an asserted-none buyer tax id issues as B2C, exactly like not-asserted (#3224)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        undefined,
        '',
      );

      const buyer = issuedBuyer();
      expect(buyer.taxId).toBeNull();
      expect(buyer.type).toBe('private');
    });

    it('a blank buyer tax id column issues as B2C rather than an empty identifier (#3224)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        undefined,
        '   ',
      );

      expect(issuedBuyer().taxId).toBeNull();
    });
  });

  describe('shipping-line label wiring (#1562, invoice kind)', () => {
    // Order with a gross shipping cost so the mapper appends a shipping line.
    const paidShippingOrder = (): Order =>
      makeOrder({
        paymentStatus: 'paid',
        items: [
          { id: 'i1', productId: 'p1', quantity: 1, price: 100, name: 'Widget', taxRate: '23' },
        ],
        totals: {
          subtotal: 100,
          tax: 0,
          shipping: 10,
          total: 110,
          currency: 'PLN',
          taxTreatment: 'inclusive',
        },
      });

    const shippingLineName = (): string => {
      const lines = (
        syncJobs.schedule.mock.calls[0][0].payload as { lines: Array<{ name: string }> }
      ).lines;
      return lines[lines.length - 1].name;
    };

    it("threads config.invoicing.shippingLineName into the payload's shipping line", async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', {
          config: {
            invoicing: { triggerModel: 'auto-on-paid', shippingLineName: 'Koszt wysyłki' },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
      ]);
      await service.onOrderTransition(paidShippingOrder(), 'src-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(shippingLineName()).toBe('Koszt wysyłki');
    });

    it('falls back to the neutral default label when no shippingLineName is configured', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(paidShippingOrder(), 'src-1');
      expect(shippingLineName()).toBe('Shipping');
    });

    it('ignores a blank shippingLineName and uses the neutral default', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', {
          config: {
            invoicing: { triggerModel: 'auto-on-paid', shippingLineName: '   ' },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
      ]);
      await service.onOrderTransition(paidShippingOrder(), 'src-1');
      expect(shippingLineName()).toBe('Shipping');
    });
  });

  describe('fiscal-receipt dispatch (#2156)', () => {
    it('auto-on-paid: paid order enqueues exactly one fiscalization.register job', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      const input = syncJobs.schedule.mock.calls[0][0];
      expect(input.jobType).toBe('fiscalization.register');
      expect(input.connectionId).toBe('conn-fiscal-1');
    });

    it('takes 0.01 from a paid line for a gift when show is chosen and the Fiscalization adapter refuses zero (#3930)', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(
        makeConnection('auto-on-paid', {
          id: 'src-1',
          config: { giftOnDocuments: { form: 'show' } },
        }),
      );
      integrations.getCapabilityAdapter.mockResolvedValue({ acceptsZeroValueLine: () => false });
      await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          items: [
            { id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget', taxRate: '23' },
            {
              id: 'i2',
              productId: 'p2',
              quantity: 1,
              price: 0,
              name: 'Spoon',
              taxRate: '23',
              gift: { source: 'channel' },
            },
          ],
        }),
        'src-1',
      );
      expect(integrations.getCapabilityAdapter).toHaveBeenCalledWith('conn-fiscal-1', 'Fiscalization');
      const lines = syncJobs.schedule.mock.calls[0][0].payload.lines as {
        unitPriceGross: number;
        quantity: number;
      }[];
      expect(lines).toHaveLength(3);
      expect(lines.at(-1)?.unitPriceGross).toBeCloseTo(0.01);
      const total = lines.reduce((n, l) => n + Math.round(l.quantity * l.unitPriceGross * 100), 0);
      expect(total).toBe(2000);
    });

    it('manual: enqueues ZERO jobs', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('manual')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('reports missing-tax-rate instead of enqueueing, when the switch is on (#2252)', async () => {
      // The receipt route runs the same gate as the invoice route, in the same
      // position. Without it the job enqueued and could only fail at the write
      // gate, with no reason persisted for the operator.
      const previous = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      process.env['OL_TAX_RATE_STRICT_ENABLED'] = 'true';
      try {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);

        const outcome = await service.onOrderTransition(
          makeOrder({
            paymentStatus: 'paid',
            items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget' }],
            // Totals kept consistent with the single line, or the compose step
            // fails its own sum check and the outcome is `indeterminate` rather
            // than the block this test is about.
            totals: {
              subtotal: 10,
              tax: 0,
              shipping: 0,
              total: 10,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          'src-1',
        );

        expect(outcome).toMatchObject({
          kind: 'blocked',
          block: { reason: 'missing-tax-rate', params: { taxRateScope: 'lines' } },
        });
        expect(syncJobs.schedule).not.toHaveBeenCalled();
      } finally {
        if (previous === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previous;
      }
    });

    it('enqueues a rate-less order with the switch off - the default', async () => {
      const previous = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
      try {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);

        const outcome = await service.onOrderTransition(
          makeOrder({
            paymentStatus: 'paid',
            items: [{ id: 'i1', productId: 'p1', quantity: 1, price: 10, name: 'Widget' }],
            totals: {
              subtotal: 10,
              tax: 0,
              shipping: 0,
              total: 10,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          'src-1',
        );

        expect(outcome).toMatchObject({ kind: 'none' });
        expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      } finally {
        if (previous === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previous;
      }
    });

    it('schedules with deterministic idempotencyKey `fiscal:{connId}:{orderId}` threaded twice', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ id: 'order-Z', paymentStatus: 'paid' }), 'src-1');
      const input = syncJobs.schedule.mock.calls[0][0];
      expect(input.idempotencyKey).toBe('fiscal:conn-fiscal-1:order-Z');
      expect((input.payload as { idempotencyKey: string }).idempotencyKey).toBe(
        'fiscal:conn-fiscal-1:order-Z',
      );
    });

    it('payload carries lines/currency/totalGross composed from the order, no buyer field at all', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const payload = syncJobs.schedule.mock.calls[0][0].payload;
      expect(payload.currency).toBe('PLN');
      expect(payload.totalGross).toBe(20);
      expect(Array.isArray(payload.lines)).toBe(true);
      expect('buyer' in payload).toBe(false);
    });

    it("carries the order's tax-rate era into the payload (#2260 review)", async () => {
      // The gate is era-aware; the write gate in `FiscalRegistrationService` is
      // too. The marker has to survive the hop or the two disagree, and the
      // refusal lands with no persisted reason behind it.
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        undefined,
        'pre-rollout',
      );
      const payload = syncJobs.schedule.mock.calls[0][0].payload;
      expect(payload.taxRateEra).toBe('pre-rollout');
    });

    it('omits the era from the payload for an ordinary order (#2260 review)', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const payload = syncJobs.schedule.mock.calls[0][0].payload;
      expect('taxRateEra' in payload).toBe(false);
    });

    describe("the buyer's tax number (#3187, ADR-073 decision 1)", () => {
      it("carries the order's persisted buyer tax id into the payload", async () => {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
        await service.onOrderTransition(
          makeOrder({ paymentStatus: 'paid' }),
          'src-1',
          undefined,
          null,
          '5213796333',
        );
        const payload = syncJobs.schedule.mock.calls[0][0].payload;
        expect(payload.buyerTaxId).toBe('5213796333');
      });

      it('omits the field from the payload for an ordinary order (not asserted)', async () => {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
        await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
        const payload = syncJobs.schedule.mock.calls[0][0].payload;
        expect('buyerTaxId' in payload).toBe(false);
      });

      it('omits the field for the "asserted none" state (an empty-string column)', async () => {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
        await service.onOrderTransition(
          makeOrder({ paymentStatus: 'paid' }),
          'src-1',
          undefined,
          null,
          '',
        );
        const payload = syncJobs.schedule.mock.calls[0][0].payload;
        expect('buyerTaxId' in payload).toBe(false);
      });
    });

    it('enqueues a rate-less PRE-ROLLOUT order with the switch ON (#2260 review)', async () => {
      // Both gates exempt it, so the job is enqueued and the registration goes
      // through exactly as it did before the epic.
      const previous = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      process.env['OL_TAX_RATE_STRICT_ENABLED'] = 'true';
      try {
        connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);

        const outcome = await service.onOrderTransition(
          makeOrder({
            paymentStatus: 'paid',
            items: [{ id: 'i1', productId: 'p1', quantity: 1, price: 10, name: 'Widget' }],
            totals: {
              subtotal: 10,
              tax: 0,
              shipping: 0,
              total: 10,
              currency: 'PLN',
              taxTreatment: 'inclusive',
            },
          }),
          'src-1',
          undefined,
          'pre-rollout',
        );

        expect(outcome).toMatchObject({ kind: 'none' });
        expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      } finally {
        if (previous === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previous;
      }
    });

    it('does NOT call the Invoicing capability-adapter check for a fiscal-receipt candidate', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(integrations.getCapabilityAdapter).not.toHaveBeenCalledWith(expect.anything(), 'Invoicing');
    });

    it('a net-priced order surfaces UnsupportedFiscalPriceTreatmentError, caught + logged, no enqueue', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid', totals: { ...makeOrder().totals, taxTreatment: 'exclusive' } }),
        'src-1',
      );
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      expect(warnSpy.mock.calls[0][0]).toContain('UnsupportedFiscalPriceTreatmentError');
    });
  });

  describe('decision-7 deeper capability check (invoice kind, #2156)', () => {
    it('skips dispatch when the Invoicing adapter does not list "invoice" as a supported document type', async () => {
      integrations.getCapabilityAdapter.mockResolvedValue({
        getSupportedDocumentTypes: () => ['credit-note'],
      });
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
      expect(errorSpy.mock.calls[0][0]).toContain('does not list');
    });

    it('fails closed (skips) when the adapter cannot be resolved at all', async () => {
      integrations.getCapabilityAdapter.mockRejectedValue(new Error('connection disabled'));
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  // #2047/#2155: one sale is one document. The gate resolves EXACTLY ONE
  // (documentKind, connectionId) pair - since #4488 from the rule engine alone,
  // across BOTH kinds (ADR-041 decision 3a: invoice XOR receipt, never both).
  describe('single-connection resolution (#2047/#2155/#2156/#4488)', () => {
    it('should hold the order when no rule or default routes it, even with a connection marked primary (#4488)', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'conn-a' }),
        makeConnection('auto-on-paid', {
          id: 'conn-b',
          config: {
            invoicing: { triggerModel: 'auto-on-paid', isPrimary: true },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
      ]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        'evt-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: { reason: 'unresolved-routing', unresolvedReason: 'no-configuration-for-country' },
      });
    });

    // #4521 review: the retire migration made the old primary the '*' default,
    // so a country-less order (pickup, digital, POS) must still reach it.
    it('should route an order with no delivery country through Rest of world (#4488)', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', {
          id: 'conn-b',
          config: {
            invoicing: { triggerModel: 'auto-on-paid', isPrimary: true },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
      ]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid', shippingAddress: undefined }),
        'src-1',
      );

      expect(salesDocumentRules.resolveRouting).toHaveBeenCalledWith(
        expect.objectContaining({ country: '*' }),
      );
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].connectionId).toBe('conn-b');
      expect(outcome).not.toMatchObject({ kind: 'blocked' });
    });

    it('should keep issuing on the lone connection even when it is not marked primary', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'only' })]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].connectionId).toBe('only');
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('should not log an ambiguity error when no connection has Invoicing or Fiscalization', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'x', enabledCapabilities: [] }),
      ]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    // Selection resolves the winner BEFORE the trigger model is read, so a
    // rule naming a `manual` connection turns auto-issue off for those orders. That is a legitimate operator choice, but it must not be
    // indistinguishable from "the trigger never fired".
    it('should warn once when the chosen winner is manual while sibling candidates exist', async () => {
      const connections = [
        makeConnection('manual', {
          id: 'conn-primary',
          config: {
            invoicing: { triggerModel: 'manual', isPrimary: true },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
        makeConnection('auto-on-paid', { id: 'conn-sibling' }),
      ];
      connectionPort.list.mockResolvedValue(connections);
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-primary',
      });

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      const manualWarnings = warnSpy.mock.calls.filter(([message]) =>
        message.includes('triggerModel=manual'),
      );
      expect(manualWarnings).toHaveLength(1);
      expect(manualWarnings[0][0]).toContain('conn-primary');
    });

    it('should not warn about a manual connection when it is the only candidate', async () => {
      // With one candidate there is no sibling being passed over, so the manual
      // setting is simply the operator invoicing by hand — nothing to diagnose.
      connectionPort.list.mockResolvedValue([makeConnection('manual', { id: 'only' })]);

      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(
        warnSpy.mock.calls.filter(([message]) => message.includes('triggerModel=manual')),
      ).toHaveLength(0);
    });
  });


  describe('reported block outcome (#2100, ADR-041 decision 11)', () => {
    function twoCandidates(): void {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'conn-a' }),
        makeConnection('auto-on-paid', { id: 'conn-b' }),
      ]);
    }

    it('should report the routing-unresolved bridge value with its own reason when routing is ambiguous', async () => {
      twoCandidates();
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'ambiguous-connection-no-primary',
      });

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
        'evt-1',
      );

      // ADR-041 §107: ambiguity is a ROUTING-vocabulary fact, so the gate records
      // the bridge value and carries the routing reason alongside it. #4488:
      // `isPrimary` is not read, so the params carry no primary count.
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'unresolved-routing',
          unresolvedReason: 'ambiguous-connection-no-primary',
          detail:
            '2 invoicing connections, an invoice and a receipt default with no rule to choose',
          params: { eligibleCount: 2, poolKind: 'invoice' },
        },
      });
    });

    it('should report trigger-model-manual', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toEqual({ kind: 'blocked', block: { reason: 'trigger-model-manual' } });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('should report missing-tax-rate, and report it INSTEAD of trigger-model-manual', async () => {
      // The ordering is the point (#2248). On a `manual` connection both apply,
      // and they say different things: `trigger-model-manual` means "waiting for
      // a human" and keeps a working CTA, while this one means no human can
      // issue it either. Reporting the weaker reason leaves the operator
      // clicking a button that refuses.
      //
      // The gate only fires where the deployment opted in (#2245 review), so
      // the switch is set here explicitly. The default is covered below.
      const previousStrict = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      process.env['OL_TAX_RATE_STRICT_ENABLED'] = 'true';
      try {
        connectionPort.list.mockResolvedValue([makeConnection('manual')]);

        const outcome = await service.onOrderTransition(
          makeOrder({
            paymentStatus: 'paid',
            items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget' }],
          }),
          'src-1',
        );

        expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'missing-tax-rate' } });
        expect(syncJobs.schedule).not.toHaveBeenCalled();
      } finally {
        if (previousStrict === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previousStrict;
      }
    });

    it('should NOT block a rate-less order with no switch set - that is the default', async () => {
      // Coverage is zero on deploy, so the refusal ships off. If this ever goes
      // red, the default flipped and every uninvoiced order on every existing
      // install just became blocked.
      const previousStrict = process.env['OL_TAX_RATE_STRICT_ENABLED'];
      delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
      try {
        connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

        const outcome = await service.onOrderTransition(
          makeOrder({
            paymentStatus: 'paid',
            items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Widget' }],
          }),
          'src-1',
        );

        expect(outcome).toMatchObject({ kind: 'none' });
        expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      } finally {
        if (previousStrict === undefined) delete process.env['OL_TAX_RATE_STRICT_ENABLED'];
        else process.env['OL_TAX_RATE_STRICT_ENABLED'] = previousStrict;
      }
    });

    it("should NOT block on '0' - a zero rate is an answer, not a gap", async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          items: [
            { id: 'i1', productId: 'p1', quantity: 2, price: 10, name: 'Book', taxRate: '0' },
          ],
        }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'none' });
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
    });

    it('should report trigger-model-batched with its queue target (#3583)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('batched')]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'trigger-model-batched',
          connectionId: 'conn-inv-1',
          documentKind: 'invoice',
        },
      });
    });

    it('should report `none` when the job is enqueued — this is what clears a stale reason', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'none' });
    });

    it('should report `none` for an unmet auto-on-paid condition — waiting is not blocked', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'awaiting' }),
        'src-1',
      );

      // An unpaid order is early in its lifecycle, not misconfigured. Badging it
      // would put a permanent warning on every order that has not been paid yet.
      expect(outcome).toMatchObject({ kind: 'none' });
    });

    it('should report `none` for an unmet auto-on-shipped condition', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-shipped')]);

      const outcome = await service.onOrderTransition(
        makeOrder({ status: 'processing' }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'none' });
    });

    it('should report `none` when no connection has the Invoicing capability', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { enabledCapabilities: ['OrderSource'] }),
      ]);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // Nothing for an operator to unblock ON THIS ORDER — an install that simply
      // does not do invoicing must not badge every order it ingests.
      expect(outcome).toMatchObject({ kind: 'none' });
      // No document read is needed to answer that, so none is made.
      expect(invoices.getLatestInvoiceForOrder).not.toHaveBeenCalled();
    });

    // A REAL InvoiceRecord, so these exercise the domain's own
    // `blocksIssuanceElsewhere` getter rather than a hand-stubbed boolean that
    // could agree with a wrong implementation.
    const record = (
      status: InvoiceStatus,
      failureMode: InvoiceFailureMode | null = null,
    ): InvoiceRecord =>
      new InvoiceRecord(
        'inv-1',
        'conn-1',
        'order-1',
        'infakt',
        'invoice',
        status,
        null,
        null,
        'not-applicable',
        null,
        null,
        null,
        null,
        null,
        new Date('2026-08-01T10:00:00Z'),
        new Date('2026-08-01T10:00:00Z'),
        failureMode,
      );

    it('should SUPPRESS a block when the order already carries a document', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue(record('issued'));

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // The decisive case: `manual` is true forever, so without this the gate
      // re-blocked an order the operator had already invoiced by hand — making the
      // aggregate count wrong and the timeline contradict the invoice panel.
      expect(outcome).toMatchObject({ kind: 'none' });
      expect(invoices.getLatestInvoiceForOrder).toHaveBeenCalledWith('order-1');
    });

    it('should suppress on an in-flight record, not only an issued one', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue(record('pending'));

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // Issuance is under way and visible on its own terms; re-labelling the order
      // "blocked" adds nothing.
      expect(outcome).toMatchObject({ kind: 'none' });
    });

    it('should NOT suppress on a terminal REJECTED failure — the config problem is still real', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'conn-a' }),
        makeConnection('auto-on-paid', { id: 'conn-b' }),
      ]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue(record('failed', 'rejected'));
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'ambiguous-connection-no-primary',
      });

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // The provider is known to have created nothing, so clearing here would
      // strip the routing block from an order whose only remaining signal is a
      // failure that says nothing about the ambiguity that caused it.
      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: { unresolvedReason: 'ambiguous-connection-no-primary' },
      });
    });

    it('should SUPPRESS on an in-doubt failure — a document may exist at the provider', async () => {
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', { id: 'conn-a' }),
        makeConnection('auto-on-paid', { id: 'conn-b' }),
      ]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue(record('failed', 'in-doubt'));

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // The fiscally dangerous direction: `failed` alone does NOT mean "nothing was
      // issued". An `in-doubt` failure means we do not know whether the provider
      // created a document, so recording "no fiscal document was issued" against it
      // is a claim OL cannot support. This is why the check delegates to
      // `blocksIssuanceElsewhere` instead of testing `status !== 'failed'`.
      expect(outcome).toMatchObject({ kind: 'none' });
    });

    it('should SUPPRESS a block when the order already has a blocking fiscal-registration record (review finding 6)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      invoices.getLatestInvoiceForOrder.mockResolvedValue(null);
      const fiscalRegistrations = {
        getByOrderId: jest.fn().mockResolvedValue([
          new FiscalRegistrationRecord(
            'freg-1',
            'conn-fiscal',
            'order-1',
            'eparagony',
            'idem-1',
            'registered',
            null,
            null,
            null,
            new Date('2026-08-01T10:00:00Z'),
            null,
            [],
            null,
            null,
            null,
            null,
            new Date('2026-08-01T10:00:00Z'),
            new Date('2026-08-01T10:00:00Z'),
          ),
        ]),
      };
      registerOnlyFiscalService(fiscalRegistrations);

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // Without checking the fiscal-registration side too, a `manual` connection
      // would keep re-reporting `trigger-model-manual` on an order that already
      // has a registered receipt from a DIFFERENT connection.
      expect(outcome).toMatchObject({ kind: 'none' });
      expect(fiscalRegistrations.getByOrderId).toHaveBeenCalledWith('order-1');
    });

    // #3365. The refusal was already correct and already invisible: the error
    // reached the catch below and returned `indeterminate`, which deliberately
    // leaves the persisted reason untouched - so the operator got no invoice,
    // no job, no badge and one log line. The condition is a fact about the
    // order's own numbers and throws identically on every future transition, so
    // it earns a persisted reason.
    it('should BLOCK with line-total-mismatch when the order contradicts its own total', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 50, name: 'Widget' }],
          // 2 x 50 = 100 of lines against a total of 95: the shape an
          // Allegro-side coupon produces.
          totals: {
            subtotal: 100,
            tax: 0,
            shipping: 0,
            total: 95,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'line-total-mismatch' } });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    // ADR-083: a set whose components carry different rates is presented as
    // its components, and when a component's rate is unknown nothing is
    // guessed - the document is HELD with a named reason.
    it('should BLOCK with bundle-split-unknown when a set component has no known tax rate', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          items: [{ id: 'i1', productId: 'p1', quantity: 1, price: 100, name: 'Set', taxRate: '23' }],
          totals: {
            subtotal: 100,
            tax: 0,
            shipping: 0,
            total: 100,
            currency: 'PLN',
            taxTreatment: 'inclusive',
          },
        }),
        'src-1',
        undefined,
        undefined,
        undefined,
        {
          byLineId: {
            i1: [
              { lineId: 'i1~c:a', variantId: 'a', productId: 'pa', name: 'A', quantity: 1, unitPriceGross: 60, taxRate: '23' },
              { lineId: 'i1~c:b', variantId: 'b', productId: 'pb', name: 'B', quantity: 1, unitPriceGross: 40 },
            ],
          },
        },
      );

      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'bundle-split-unknown' } });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    // The whole point of populating `discountTotal` upstream: the block an
    // operator reads must say WHY, not merely that two numbers differ.
    it('should name the discount in the block detail when it accounts for the gap', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);

      const outcome = await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          items: [{ id: 'i1', productId: 'p1', quantity: 2, price: 50, name: 'Widget' }],
          totals: {
            subtotal: 100,
            tax: 0,
            shipping: 0,
            total: 95,
            currency: 'PLN',
            taxTreatment: 'inclusive',
            discountTotal: 5,
          },
        }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'blocked', block: { reason: 'line-total-mismatch' } });
      const detail = (outcome as { block: { detail?: string } }).block.detail ?? '';
      expect(detail).toContain('whole-order discount');
      expect(detail).toContain('5.00');
    });

    it('should report `indeterminate` when the document read fails — never a clear', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('manual')]);
      invoices.getLatestInvoiceForOrder.mockRejectedValue(new Error('db down'));

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toEqual({ kind: 'indeterminate' });
      expect(warnSpy.mock.calls.map((c) => c[0]).join('\n')).toContain(
        'leaving the persisted reason untouched',
      );
    });

    it('should report `indeterminate`, NOT a clear, when composing the payload fails', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      syncJobs.schedule.mockRejectedValueOnce(new Error('redis down'));

      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid' }),
        'src-1',
      );

      // Clearing here would erase a reason the operator had just fixed and put
      // nothing in its place: no invoice, no badge, no count, no job row — the
      // exact silent decline ADR-041 §54 forbids.
      expect(outcome).toEqual({ kind: 'indeterminate' });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('should keep every reported detail PII-free', async () => {
      twoCandidates();

      const outcome = await service.onOrderTransition(
        makeOrder({
          paymentStatus: 'paid',
          billingAddress: {
            firstName: 'Jan',
            lastName: 'Kowalski',
            address1: 'ul. Testowa 1',
            city: 'Poznań',
            postalCode: '60-001',
            country: 'PL',
          },
        }),
        'src-1',
      );

      // The detail is rendered verbatim to an operator, so buyer fields must never
      // reach it — a count and neutral vocabulary only.
      const detail = outcome.kind === 'blocked' ? (outcome.block.detail ?? '') : '';
      expect(detail).not.toContain('Kowalski');
      expect(detail).not.toContain('Testowa');
      expect(detail).not.toContain('Poznań');
    });
  });

  describe('selected-connection isolation + PII-safe catch (F9/D11)', () => {
    it('a connection whose composition throws InvalidBuyerProfileError is skipped, and nothing escapes', async () => {
      // No buyer name ⇒ InvalidBuyerProfileError from the mapper. #4488: the
      // delivery address (country only) stays so the rule engine can route.
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'bad' })]);
      const badOrder = makeOrder({ paymentStatus: 'paid' });
      const noAddr = {
        ...badOrder,
        billingAddress: undefined,
        shippingAddress: { address1: 'x', city: 'y', postalCode: '1', country: 'PL' },
      } as Order;
      // #2100: the method now RESOLVES to an outcome. `InvalidBuyerProfileError` is
      // deterministic — it will throw identically on every future transition — so
      // the outcome is `indeterminate`, which tells the caller to leave any
      // persisted reason alone rather than erasing it.
      await expect(service.onOrderTransition(noAddr, 'src-1')).resolves.toEqual({
        kind: 'indeterminate',
      });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });

    it('the catch envelope contains error.name / connectionId / order.id / sourceEventId and NO correlationId key', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'cZ' })]);
      syncJobs.schedule.mockRejectedValue(new Error('transport down'));
      await service.onOrderTransition(makeOrder({ id: 'oZ', paymentStatus: 'paid' }), 'src-1', 'evt-9');
      const logged = warnSpy.mock.calls[0][0];
      expect(logged).toContain('Error');
      expect(logged).toContain('cZ');
      expect(logged).toContain('oZ');
      expect(logged).toContain('evt-9');
      expect(logged).not.toContain('correlationId');
    });

    it('an unexpected error whose message embeds a buyer name does NOT leak into the log (non-allow-listed)', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      syncJobs.schedule.mockRejectedValue(new Error('failed for buyer Jan Kowalski'));
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      const logged = warnSpy.mock.calls[0][0];
      expect(logged).not.toContain('Jan Kowalski');
    });

    it('envelope is well-formed when sourceEventId is undefined', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      syncJobs.schedule.mockRejectedValue(new Error('x'));
      await service.onOrderTransition(makeOrder({ paymentStatus: 'paid' }), 'src-1');
      expect(warnSpy.mock.calls[0][0]).toContain('sourceEventId=n/a');
    });
  });

  // #2173: AutoIssueTriggerService now consults the country-agnostic rule
  // engine BEFORE the single-primary resolver, with a precise fallback
  // precedence — these tests exercise that wiring directly (the
  // rule-engine call itself is mocked; the pure evaluator has its own spec).
  describe('rule-engine-first precedence (#2173, ADR-041 decision 5)', () => {
    it('feeds the rule engine order facts built from the DELIVERY address, carrying the buyer tax id when the source asserted one', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }, 'DE'),
        'src-1',
      );

      expect(salesDocumentRules.resolveRouting).toHaveBeenCalledTimes(1);
      const [facts] = salesDocumentRules.resolveRouting.mock.calls[0];
      expect(facts).toMatchObject({
        country: 'DE',
        totalGross: 20,
        currency: 'PLN',
        taxTreatment: 'inclusive',
        buyerHasTaxId: undefined,
        // #4437: the order's own source connection reaches the facts.
        sourceConnectionId: 'src-1',
      });
    });

    it('asks the rule engine about Rest of world when the order carries no delivery address at all', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      const outcome = await service.onOrderTransition(
        makeOrder({ paymentStatus: 'paid', shippingAddress: undefined }),
        'src-1',
      );

      // A country-less order reads as '*', so Rest of world decides it.
      expect(salesDocumentRules.resolveRouting).toHaveBeenCalledTimes(1);
      expect(salesDocumentRules.resolveRouting).toHaveBeenCalledWith(
        expect.objectContaining({ country: '*' }),
      );
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].connectionId).toBe('conn-inv-1');
      expect(outcome).not.toMatchObject({ kind: 'blocked' });
    });

    it('routes to the rule engine\'s decision, even when the winning connection has no config.salesDocument.documentKind set', async () => {
      // No `salesDocument.documentKind` in config — NOT an operator-configured
      // candidate at all (eligibleCount would be 0 for it), yet the rule
      // engine can still name it directly (e.g. a country default authored
      // via the new rule-engine UI).
      const conn = makeConnection('auto-on-paid', {
        id: 'conn-rule-routed',
        config: { invoicing: { triggerModel: 'auto-on-paid' } },
      });
      connectionPort.list.mockResolvedValue([conn]);
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-rule-routed',
      } satisfies SalesDocumentDecision);

      await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].connectionId).toBe('conn-rule-routed');
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('invoicing.issue');
    });

    it('holds the order when the rule engine reports no-configuration-for-country (#4488)', async () => {
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'no-configuration-for-country',
      });
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'legacy-conn' })]);

      await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(salesDocumentRules.resolveRouting).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    it('never falls back on a DIFFERENT unresolved reason — surfaces it via SalesDocumentBlockOutcome instead', async () => {
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'threshold-currency-mismatch',
      });
      // A legacy operator-configured primary exists too — must NOT be consulted.
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', {
          id: 'legacy-primary',
          config: {
            invoicing: { triggerModel: 'auto-on-paid', isPrimary: true },
            salesDocument: { documentKind: 'invoice' },
          },
        }),
      ]);

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'unresolved-routing',
          unresolvedReason: 'threshold-currency-mismatch',
          detail: expect.stringContaining('threshold-currency-mismatch') as unknown as string,
          params: { eligibleCount: expect.any(Number) as unknown as number },
        },
      });
    });

    // #3365: this used to answer `{kind:'none'}` and persist nothing, so an
    // order reached its destination, carried no document, and no surface said
    // why. A connection that CAN issue but does not say WHICH kind is an
    // operator-fixable misconfiguration on this order, today - which is the
    // same test the zero-connections arm passes in the other direction.
    it('reports a block when the rule engine has nothing AND no connection declares a document kind', async () => {
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'no-configuration-for-country',
      });
      // No config.salesDocument.documentKind ⇒ zero eligible operator-configured candidates.
      connectionPort.list.mockResolvedValue([
        makeConnection('auto-on-paid', {
          id: 'unconfigured',
          config: { invoicing: { triggerModel: 'auto-on-paid' } },
        }),
      ]);

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'unresolved-routing',
          unresolvedReason: 'no-connection-declares-document-kind',
          // The count an operator can act on is the pool they go and fix, not
          // the empty eligible set.
          detail: '1 capable connection, none declaring a document kind',
          params: { candidateCount: 1 },
        },
      });
    });
  });

  // A rule's connection is a persisted value checked only when the rule is
  // saved. Disabling, removing or stripping that connection afterwards used to
  // reach a branch the gate called unreachable and answered `indeterminate`,
  // so the order got no document, no job and no badge.
  describe('a rule routing to a connection that cannot issue (routed-connection-unavailable)', () => {
    const disabledSubiekt = (): Connection =>
      makeConnection('auto-on-paid', { id: 'conn-disabled', status: 'disabled' });

    const issuedInvoice = (): InvoiceRecord =>
      new InvoiceRecord(
        'inv-1',
        'conn-disabled',
        'order-1',
        'subiekt-gt',
        'invoice',
        'issued',
        null,
        null,
        'not-applicable',
        null,
        null,
        null,
        null,
        null,
        new Date('2026-08-01T10:00:00Z'),
        new Date('2026-08-01T10:00:00Z'),
        null,
      );

    function routeTo(
      documentKind: 'invoice' | 'fiscal-receipt',
      connectionId: string,
      // `null` = a country default routed it, so no rule id travels along.
      ruleId: string | null = 'rule-1',
    ): void {
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'route',
        documentKind,
        connectionId,
        ...(ruleId === null ? {} : { ruleId }),
      } satisfies SalesDocumentDecision);
    }

    it('reports a persisted block naming the connection when the rule targets a disabled invoicing connection', async () => {
      // Another connection is active, so the gate reaches the dispatch step -
      // the shape of the live report.
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(disabledSubiekt());
      routeTo('invoice', 'conn-disabled');

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(connectionPort.get).toHaveBeenCalledWith('conn-disabled');
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'unresolved-routing',
          unresolvedReason: 'routed-connection-unavailable',
          detail: "Rule rule-1 routes this order's invoice to connection conn-disabled, which is disabled",
          params: {
            connectionId: 'conn-disabled',
            connectionState: 'disabled',
            ruleId: 'rule-1',
            documentKind: 'invoice',
          },
        },
        matchedRuleId: 'rule-1',
      });
    });

    it('reports the block for a fiscal-receipt rule whose connection no longer exists', async () => {
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid')]);
      connectionPort.get.mockRejectedValue(new ConnectionNotFoundException('conn-gone'));
      routeTo('fiscal-receipt', 'conn-gone', null);

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({
        kind: 'blocked',
        block: {
          reason: 'unresolved-routing',
          unresolvedReason: 'routed-connection-unavailable',
          detail: "Routing sends this order's receipt to connection conn-gone, which no longer exists",
          params: {
            connectionId: 'conn-gone',
            connectionState: 'not-found',
            documentKind: 'fiscal-receipt',
          },
        },
      });
    });

    it('reports the block, and enqueues nothing, for a fiscal-receipt rule whose active connection lost Fiscalization', async () => {
      // Active and still an Invoicing candidate, so it IS in `connections` -
      // the check has to be about the capability, not only about presence.
      connectionPort.list.mockResolvedValue([makeConnection('auto-on-paid', { id: 'conn-inv' })]);
      routeTo('fiscal-receipt', 'conn-inv');

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(connectionPort.get).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: {
          unresolvedReason: 'routed-connection-unavailable',
          detail: "Rule rule-1 routes this order's receipt to connection conn-inv, which does not have Fiscalization enabled",
          params: {
            connectionState: 'missing-capability',
            missingCapabilities: ['Fiscalization'],
          },
        },
      });
    });

    it('names the missing capability when the connection is active but carries neither sales-document capability', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(
        makeConnection('auto-on-paid', { id: 'conn-stripped', enabledCapabilities: ['OrderSource'] }),
      );
      routeTo('invoice', 'conn-stripped');

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toMatchObject({
        block: {
          unresolvedReason: 'routed-connection-unavailable',
          detail: expect.stringContaining('which does not have Invoicing enabled') as unknown as string,
        },
      });
    });

    it('still blocks when the connection cannot be read back - only the detail gets vaguer', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      connectionPort.get.mockRejectedValue(new Error('db unavailable'));
      routeTo('invoice', 'conn-disabled');

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toMatchObject({
        kind: 'blocked',
        block: {
          unresolvedReason: 'routed-connection-unavailable',
          detail: expect.stringContaining(
            'which is not an active connection that can issue it',
          ) as unknown as string,
          params: { connectionState: 'unreadable' },
        },
      });
    });

    it('reports none when the order already carries a document - the block is about configuration, which stays true after issuance', async () => {
      connectionPort.list.mockResolvedValue([makeFiscalConnection('auto-on-paid')]);
      connectionPort.get.mockResolvedValue(disabledSubiekt());
      invoices.getLatestInvoiceForOrder.mockResolvedValue(issuedInvoice());
      routeTo('invoice', 'conn-disabled');

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(outcome).toMatchObject({ kind: 'none', matchedRuleId: 'rule-1' });
      expect(syncJobs.schedule).not.toHaveBeenCalled();
    });

    describe('when no active connection can issue at all', () => {
      it('still reports the block when a rule routes the order to the disabled connection', async () => {
        // The only invoicing connection was disabled, so the active list is
        // empty - which used to answer `none` before the rules were consulted.
        connectionPort.list.mockResolvedValue([]);
        connectionPort.get.mockResolvedValue(disabledSubiekt());
        routeTo('invoice', 'conn-disabled');

        const outcome = await service.onOrderTransition(
          makeOrderWithDelivery({ paymentStatus: 'paid' }),
          'src-1',
        );

        expect(outcome).toMatchObject({
          kind: 'blocked',
          block: { unresolvedReason: 'routed-connection-unavailable' },
          matchedRuleId: 'rule-1',
        });
      });

      it('keeps reporting none when the rules route nowhere', async () => {
        connectionPort.list.mockResolvedValue([]);

        const outcome = await service.onOrderTransition(
          makeOrderWithDelivery({ paymentStatus: 'paid' }),
          'src-1',
        );

        expect(salesDocumentRules.resolveRouting).toHaveBeenCalledTimes(1);
        expect(outcome).toMatchObject({ kind: 'none' });
      });

      it('consults Rest of world for an order with no delivery country', async () => {
        connectionPort.list.mockResolvedValue([]);

        const outcome = await service.onOrderTransition(
          makeOrder({ paymentStatus: 'paid', shippingAddress: undefined }),
          'src-1',
        );

        expect(salesDocumentRules.resolveRouting).toHaveBeenCalledWith(
          expect.objectContaining({ country: '*' }),
        );
        expect(outcome).toMatchObject({ kind: 'none' });
      });

      it('leaves the persisted reason alone when the rules cannot be read', async () => {
        connectionPort.list.mockResolvedValue([]);
        salesDocumentRules.resolveRouting.mockRejectedValue(new Error('db unavailable'));

        const outcome = await service.onOrderTransition(
          makeOrderWithDelivery({ paymentStatus: 'paid' }),
          'src-1',
        );

        expect(outcome).toEqual({ kind: 'indeterminate' });
      });
    });
  });

  describe('a dual-role connection issuing both kinds (#3195)', () => {
    /** A connection enabled for BOTH capabilities, configured `documentKind: 'both'`. */
    function makeBothConnection(overrides: Partial<Connection> = {}): Connection {
      return makeConnection('auto-on-paid', {
        id: 'conn-both',
        enabledCapabilities: ['Invoicing', 'Fiscalization'],
        config: {
          invoicing: { triggerModel: 'auto-on-paid' },
          salesDocument: { documentKind: 'both' },
        },
        ...overrides,
      });
    }

    it('dispatches invoicing.issue for one order and fiscalization.register for another, on the SAME connection, per the rule engine\'s own per-order decision', async () => {
      connectionPort.list.mockResolvedValue([makeBothConnection()]);
      salesDocumentRules.resolveRouting.mockResolvedValueOnce({
        kind: 'route',
        documentKind: 'invoice',
        connectionId: 'conn-both',
      } satisfies SalesDocumentDecision);

      const outcomeA = await service.onOrderTransition(
        makeOrderWithDelivery({ id: 'order-A', paymentStatus: 'paid' }, 'PL'),
        'src-1',
      );

      expect(outcomeA).toMatchObject({ kind: 'none' });
      expect(syncJobs.schedule).toHaveBeenCalledTimes(1);
      expect(syncJobs.schedule.mock.calls[0][0].connectionId).toBe('conn-both');
      expect(syncJobs.schedule.mock.calls[0][0].jobType).toBe('invoicing.issue');

      salesDocumentRules.resolveRouting.mockResolvedValueOnce({
        kind: 'route',
        documentKind: 'fiscal-receipt',
        connectionId: 'conn-both',
      } satisfies SalesDocumentDecision);

      const outcomeB = await service.onOrderTransition(
        makeOrderWithDelivery({ id: 'order-B', paymentStatus: 'paid' }, 'DE'),
        'src-2',
      );

      expect(outcomeB).toMatchObject({ kind: 'none' });
      expect(syncJobs.schedule).toHaveBeenCalledTimes(2);
      expect(syncJobs.schedule.mock.calls[1][0].connectionId).toBe('conn-both');
      expect(syncJobs.schedule.mock.calls[1][0].jobType).toBe('fiscalization.register');
    });

    it('holds a dual-role connection on no-configuration-for-country rather than picking one of its kinds (#4488)', async () => {
      salesDocumentRules.resolveRouting.mockResolvedValue({
        kind: 'unresolved',
        reason: 'no-configuration-for-country',
      });
      connectionPort.list.mockResolvedValue([makeBothConnection()]);

      const outcome = await service.onOrderTransition(
        makeOrderWithDelivery({ paymentStatus: 'paid' }),
        'src-1',
      );

      expect(syncJobs.schedule).not.toHaveBeenCalled();
      expect(outcome).toEqual({
        kind: 'blocked',
        block: expect.objectContaining({
          reason: 'unresolved-routing',
          unresolvedReason: 'no-configuration-for-country',
        }) as unknown,
      });
    });
  });

  it('is defined', () => {
    expect(AutoIssueTriggerService).toBeDefined();
  });
});
