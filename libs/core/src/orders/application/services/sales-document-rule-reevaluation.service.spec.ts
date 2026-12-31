/**
 * SalesDocumentRuleReevaluationService - unit spec (#4488)
 *
 * The 30-day window, the rule and country selections, the preview caps, the
 * idempotency keys, and the one-off drain of holds under a retired reason. The
 * auto-issue gate is mocked: whether an order issues is the gate's (and its
 * trigger model's) decision, asserted in its own spec. One preview case runs
 * the real rule engine, so the candidate threading is proved end to end.
 */
import { singleSalesSpaceScopeService } from '@openlinker/core/sales-spaces/testing';
import type { ConnectionPort } from '@openlinker/core/identifier-mapping';
import type { IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  SalesDocumentCountryDefault,
  SalesDocumentRule,
  SalesDocumentRuleNotFoundException,
  type ISalesDocumentRulesService,
  type SalesDocumentDecision,
} from '@openlinker/core/sales-documents';
import type { JobEnqueuePort } from '@openlinker/core/sync';
import { OrderRecord } from '../../domain/entities/order-record.entity';
import type { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import type { SalesDocumentBatchRunRepositoryPort } from '../../domain/ports/sales-document-batch-run-repository.port';
import type { IOrderRecordService } from '../interfaces/order-record.service.interface';
import {
  SALES_DOCUMENT_RULE_PREVIEW_CAP,
  SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP,
} from '../interfaces/sales-document-rule-reevaluation.service.interface';
import {
  buildRuleReevaluationKey,
  SalesDocumentRuleReevaluationService,
} from './sales-document-rule-reevaluation.service';

jest.mock('../../domain/order-from-ready-snapshot', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../domain/order-from-ready-snapshot'),
  orderFromReadySnapshot: (record: OrderRecord): unknown => ({ id: record.internalOrderId }),
}));

const NOW = new Date('2026-12-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

const KEY = '2026-12-01T12:00:00.000123Z';

function record(id: string, overrides: Partial<OrderRecord> = {}): OrderRecord {
  const base = new OrderRecord(
    id,
    null,
    'conn-source',
    null,
    { shippingAddress: { country: 'PL' } },
    [],
    'ready',
    NOW,
    NOW,
    [],
  );
  return Object.assign(Object.create(OrderRecord.prototype) as OrderRecord, base, {
    totalAmount: 100,
    currency: 'PLN',
    taxTreatment: 'inclusive',
    ...overrides,
  });
}

function rule(overrides: Partial<SalesDocumentRule> = {}): SalesDocumentRule {
  const base = new SalesDocumentRule(
    'rule-1',
    'PL',
    [],
    'hash',
    'invoice',
    'conn-inv',
    new Date('2020-01-01T00:00:00.000Z'),
    null,
    null,
    NOW,
    new Date('2026-12-01T11:00:00.000Z'),
    'active',
  );
  return Object.assign(Object.create(SalesDocumentRule.prototype) as SalesDocumentRule, base, overrides);
}

describe('SalesDocumentRuleReevaluationService', () => {
  let queue: {
    listAwaitingSalesDocument: jest.Mock<
      Promise<Array<{ orderId: string; placedAtKey: string }>>,
      Parameters<SalesDocumentBatchRunRepositoryPort['listAwaitingSalesDocument']>
    >;
    listByUnresolvedReason: jest.Mock;
  };
  let orderRecordRepository: { findByIds: jest.Mock<Promise<OrderRecord[]>, [string[]]> };
  let orderRecords: { markSalesDocumentBlock: jest.Mock };
  let rules: { getRule: jest.Mock; resolveRoutingBatch: jest.Mock };
  let autoIssueTrigger: { onOrderTransition: jest.Mock };
  let jobEnqueue: { enqueueJob: jest.Mock };
  let service: SalesDocumentRuleReevaluationService;

  /** Serve `ids` as one page of waiting orders, then nothing. */
  function waiting(ids: string[]): void {
    queue.listAwaitingSalesDocument
      .mockResolvedValueOnce(ids.map((orderId) => ({ orderId, placedAtKey: KEY })))
      .mockResolvedValue([]);
  }

  /**
   * The engine answers `routedIds` as routed by `ruleId`, everything else held
   * as `no-matching-rule`. The records persist that same hold (see
   * `findByIds` in `beforeEach`), so only a routed order's decision changed.
   */
  function routes(ruleId: string, routedIds: string[]): void {
    rules.resolveRoutingBatch.mockImplementation(
      (facts: unknown[]): Promise<SalesDocumentDecision[]> => {
        const ids = orderRecordRepository.findByIds.mock.calls.at(-1)?.[0] ?? [];
        return Promise.resolve(
          facts.map((_, index): SalesDocumentDecision =>
            routedIds.includes(ids[index])
              ? { kind: 'route', documentKind: 'invoice', connectionId: 'conn-inv', ruleId }
              : { kind: 'unresolved', reason: 'no-matching-rule' },
          ),
        );
      },
    );
  }

  beforeEach(() => {
    queue = { listAwaitingSalesDocument: jest.fn(), listByUnresolvedReason: jest.fn() };
    orderRecordRepository = {
      findByIds: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => record(id, { salesDocumentUnresolvedReason: 'no-matching-rule' }))),
      ),
    };
    orderRecords = { markSalesDocumentBlock: jest.fn().mockResolvedValue(undefined) };
    rules = { getRule: jest.fn().mockResolvedValue(rule()), resolveRoutingBatch: jest.fn() };
    autoIssueTrigger = { onOrderTransition: jest.fn().mockResolvedValue({ kind: 'none' }) };
    jobEnqueue = { enqueueJob: jest.fn().mockResolvedValue({ jobId: 'j', isExisting: false }) };
    service = new SalesDocumentRuleReevaluationService(
      queue as unknown as SalesDocumentBatchRunRepositoryPort,
      orderRecordRepository as unknown as OrderRecordRepositoryPort,
      orderRecords as unknown as IOrderRecordService,
      rules as unknown as ISalesDocumentRulesService,
      autoIssueTrigger as unknown as IAutoIssueTriggerService,
      jobEnqueue as unknown as JobEnqueuePort,
      { list: () => Promise.resolve([]) } as unknown as ConnectionPort,
      singleSalesSpaceScopeService(),
    );
  });

  describe('reevaluateRule', () => {
    it('should read only the last 30 days, in the rule country', async () => {
      waiting([]);
      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledWith(
        expect.objectContaining({ placedFrom: new Date(NOW.getTime() - 30 * DAY), countries: ['PL'] }),
      );
    });

    it('should read the whole window even when the rule starts inside it, so orders it used to route are re-decided', async () => {
      const effectiveFrom = new Date(NOW.getTime() - 3 * DAY);
      rules.getRule.mockResolvedValue(rule({ effectiveFrom }));
      waiting([]);
      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledWith(
        expect.objectContaining({ placedFrom: new Date(NOW.getTime() - 30 * DAY) }),
      );
    });

    it('should also re-decide an order the rule used to route and no longer does', async () => {
      waiting(['o1', 'o2']);
      orderRecordRepository.findByIds.mockResolvedValueOnce([
        record('o1', { salesDocumentMatchedRuleId: 'rule-1' }),
        record('o2', { salesDocumentUnresolvedReason: 'no-matching-rule' }),
      ]);
      routes('rule-1', []);

      const result = await service.reevaluateRule('rule-1', NOW);

      expect(result).toEqual({ examined: 2, matched: 0, redecided: 1, indeterminate: 0 });
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledWith({ id: 'o1' }, 'conn-source', undefined, null, null);
    });

    it('should read every country for a Rest of world rule', async () => {
      rules.getRule.mockResolvedValue(rule({ country: '*' }));
      waiting([]);
      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument.mock.calls[0][0].countries).toBeUndefined();
    });

    it('should run the gate only for the orders the rule now routes, and persist the outcome', async () => {
      waiting(['o1', 'o2', 'o3']);
      routes('rule-1', ['o2']);
      autoIssueTrigger.onOrderTransition.mockResolvedValue({
        kind: 'blocked',
        block: { reason: 'trigger-model-manual' },
        matchedRuleId: 'rule-1',
      });

      const result = await service.reevaluateRule('rule-1', NOW);

      expect(result).toEqual({ examined: 3, matched: 1, redecided: 0, indeterminate: 0 });
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(1);
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledWith({ id: 'o2' }, 'conn-source', undefined, null, null);
      expect(orderRecords.markSalesDocumentBlock).toHaveBeenCalledWith(
        'o2',
        { reason: 'trigger-model-manual' },
        { action: 'set', matchedRuleId: 'rule-1' },
      );
    });

    it('should leave an order the gate could not decide untouched', async () => {
      waiting(['o1']);
      routes('rule-1', ['o1']);
      autoIssueTrigger.onOrderTransition.mockResolvedValue({ kind: 'indeterminate' });

      const result = await service.reevaluateRule('rule-1', NOW);

      expect(result.indeterminate).toBe(1);
      expect(orderRecords.markSalesDocumentBlock).not.toHaveBeenCalled();
    });

    it('should page by the last row of a full page', async () => {
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAtKey: KEY }));
      queue.listAwaitingSalesDocument.mockResolvedValueOnce(page).mockResolvedValue([]);
      routes('rule-1', []);

      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledTimes(2);
      // The exact instant, microseconds included, never a millisecond `Date`.
      expect(queue.listAwaitingSalesDocument.mock.calls[1][0].after).toEqual({
        placedAtKey: KEY,
        orderId: 'o199',
      });
    });

    it('should re-evaluate nothing for a draft or a deleted rule', async () => {
      rules.getRule.mockResolvedValueOnce(rule({ status: 'draft' }));
      await expect(service.reevaluateRule('rule-1', NOW)).resolves.toEqual({
        examined: 0,
        matched: 0,
        redecided: 0,
        indeterminate: 0,
      });
      rules.getRule.mockRejectedValueOnce(new SalesDocumentRuleNotFoundException('rule-1'));
      await expect(service.reevaluateRule('rule-1', NOW)).resolves.toMatchObject({ examined: 0 });
      expect(queue.listAwaitingSalesDocument).not.toHaveBeenCalled();
    });
  });

  describe('reevaluateCountry', () => {
    it('should re-decide a held order whose decision changed and skip one provably unchanged', async () => {
      waiting(['held', 'same', 'rule-same']);
      orderRecordRepository.findByIds.mockResolvedValueOnce([
        record('held', { salesDocumentUnresolvedReason: 'conflicting-rules-equal-priority' }),
        record('same', { salesDocumentUnresolvedReason: 'no-configuration-for-country' }),
        record('rule-same', { salesDocumentMatchedRuleId: 'rule-b' }),
      ]);
      rules.resolveRoutingBatch.mockResolvedValue([
        { kind: 'route', documentKind: 'invoice', connectionId: 'conn-inv', ruleId: 'rule-b' },
        { kind: 'unresolved', reason: 'no-configuration-for-country' },
        { kind: 'route', documentKind: 'invoice', connectionId: 'conn-inv', ruleId: 'rule-b' },
      ]);

      const result = await service.reevaluateCountry('pl', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledWith(
        expect.objectContaining({ countries: ['PL'], placedFrom: new Date(NOW.getTime() - 30 * DAY) }),
      );
      expect(result).toEqual({ examined: 3, matched: 0, redecided: 1, indeterminate: 0 });
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledWith({ id: 'held' }, 'conn-source', undefined, null, null);
    });

    it('should always re-decide an order a country default routes, whose connection the record does not keep', async () => {
      waiting(['o1']);
      orderRecordRepository.findByIds.mockResolvedValueOnce([record('o1')]);
      rules.resolveRoutingBatch.mockResolvedValue([
        { kind: 'route', documentKind: 'invoice', connectionId: 'conn-new' },
      ]);

      const result = await service.reevaluateCountry('*', NOW);

      expect(queue.listAwaitingSalesDocument.mock.calls[0][0].countries).toBeUndefined();
      expect(result.redecided).toBe(1);
    });
  });

  describe('previewRule', () => {
    const candidate = {
      country: 'PL',
      conditions: [],
      documentKind: 'invoice',
      connectionId: 'conn-inv',
      effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
      effectiveTo: null,
    };

    it('should count the orders the draft routes, with up to five samples', async () => {
      const ids = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7'];
      waiting(ids);
      routes(SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID, ids.slice(0, 6));

      const preview = await service.previewRule(candidate, NOW);

      expect(preview).toEqual({ count: 6, capped: false, sample: ['o1', 'o2', 'o3', 'o4', 'o5'] });
      expect(rules.resolveRoutingBatch).toHaveBeenCalledWith(expect.any(Array), NOW, candidate);
      expect(autoIssueTrigger.onOrderTransition).not.toHaveBeenCalled();
    });

    it('should stop at the cap and say so', async () => {
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAtKey: KEY }));
      queue.listAwaitingSalesDocument.mockResolvedValue(page);
      rules.resolveRoutingBatch.mockImplementation((facts: unknown[]) =>
        Promise.resolve(
          facts.map(() => ({
            kind: 'route',
            documentKind: 'invoice',
            connectionId: 'conn-inv',
            ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
          })),
        ),
      );

      const preview = await service.previewRule(candidate, NOW);

      expect(preview).toMatchObject({ count: SALES_DOCUMENT_RULE_PREVIEW_CAP, capped: true });
    });

    it('should stop reading after the examine cap even when nothing matches', async () => {
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAtKey: KEY }));
      queue.listAwaitingSalesDocument.mockResolvedValue(page);
      routes('another-rule', []);

      const preview = await service.previewRule(candidate, NOW);

      expect(preview).toEqual({ count: 0, capped: true, sample: [] });
      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledTimes(SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP / 200);
    });

    it('should count a non-zero preview only because the candidate reaches the engine', async () => {
      // The engine names the sentinel only when handed the candidate - what the
      // pre-fix `traceRoutingBatch` dropped, answering 0 for every preview.
      rules.resolveRoutingBatch.mockImplementation(
        (facts: unknown[], _now: Date, passed?: unknown): Promise<SalesDocumentDecision[]> =>
          Promise.resolve(
            facts.map((): SalesDocumentDecision =>
              passed === undefined
                ? { kind: 'unresolved', reason: 'no-matching-rule' }
                : {
                    kind: 'route',
                    documentKind: 'invoice',
                    connectionId: 'conn-inv',
                    ruleId: SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
                  },
            ),
          ),
      );
      waiting(['o1', 'o2']);

      const preview = await service.previewRule(candidate, NOW);

      expect(preview).toEqual({ count: 2, capped: false, sample: ['o1', 'o2'] });
    });
  });

  describe('previewRuleSet (#4507)', () => {
    const candidate = {
      country: 'PL',
      rules: [{ conditions: [], documentKind: 'fiscal-receipt', connectionId: 'conn-rcpt' }],
      lastRow: { mode: 'hold' as const, documentKind: null, connectionId: null },
    };

    it('should count per outcome with up to five samples each, and re-decide nothing', async () => {
      const ids = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8', 'o9'];
      waiting(ids);
      const answers: SalesDocumentDecision[] = [
        ...Array.from({ length: 6 }, (): SalesDocumentDecision => ({
          kind: 'route',
          documentKind: 'fiscal-receipt',
          connectionId: 'conn-rcpt',
        })),
        { kind: 'route', documentKind: 'invoice', connectionId: 'conn-inv' },
        { kind: 'unresolved', reason: 'conflicting-rules-equal-priority' },
        { kind: 'unresolved', reason: 'country-set-to-hold' },
      ];
      rules.resolveRoutingBatch.mockResolvedValue(answers);

      const preview = await service.previewRuleSet(candidate, NOW);

      expect(preview).toEqual({
        total: 9,
        capped: false,
        outcomes: [
          {
            outcome: 'document',
            documentKind: 'fiscal-receipt',
            reason: null,
            count: 6,
            sample: ['o1', 'o2', 'o3', 'o4', 'o5'],
          },
          { outcome: 'document', documentKind: 'invoice', reason: null, count: 1, sample: ['o7'] },
          {
            outcome: 'held',
            documentKind: null,
            reason: 'conflicting-rules-equal-priority',
            count: 1,
            sample: ['o8'],
          },
          { outcome: 'held', documentKind: null, reason: 'country-set-to-hold', count: 1, sample: ['o9'] },
        ],
      });
      expect(rules.resolveRoutingBatch).toHaveBeenCalledWith(expect.any(Array), NOW, candidate);
      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledWith(
        expect.objectContaining({ countries: ['PL'], placedFrom: new Date(NOW.getTime() - 30 * DAY) }),
      );
      expect(autoIssueTrigger.onOrderTransition).not.toHaveBeenCalled();
      expect(orderRecords.markSalesDocumentBlock).not.toHaveBeenCalled();
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should stop reading after the examine cap and say so', async () => {
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAtKey: KEY }));
      queue.listAwaitingSalesDocument.mockResolvedValue(page);
      routes('any', []);

      const preview = await service.previewRuleSet(candidate, NOW);

      expect(preview.capped).toBe(true);
      expect(preview.total).toBe(SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP);
      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledTimes(SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP / 200);
    });
  });

  describe('requestRuleReevaluation', () => {
    it('should enqueue the job once per saved version of an active rule', async () => {
      const saved = rule();
      await service.requestRuleReevaluation(saved);

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'invoicing.salesDocumentRules.reevaluate',
        connectionId: 'conn-inv',
        payload: { schemaVersion: 1, ruleId: 'rule-1' },
        idempotencyKey: 'sd-reeval:rule-1:2026-12-01T11:00:00.000Z',
      });
      expect(buildRuleReevaluationKey(saved)).toBe('sd-reeval:rule-1:2026-12-01T11:00:00.000Z');
    });

    it('should enqueue nothing for a draft that was not active', async () => {
      await service.requestRuleReevaluation(rule({ status: 'draft' }));
      await service.requestRuleReevaluation(rule({ status: 'draft' }), { wasActive: false });
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
    });

    it('should enqueue a country pass for a rule that was just disabled', async () => {
      await service.requestRuleReevaluation(rule({ status: 'draft' }), { wasActive: true });

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'invoicing.salesDocumentRules.reevaluate',
        connectionId: 'conn-inv',
        payload: { schemaVersion: 1, country: 'PL' },
        idempotencyKey: 'sd-reeval:disabled:rule-1:2026-12-01T11:00:00.000Z',
      });
    });

    it('should enqueue a country pass for a deleted active rule and nothing for a deleted draft', async () => {
      await service.requestDeletedRuleReevaluation(rule({ status: 'draft' }));
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();

      await service.requestDeletedRuleReevaluation(rule());
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: { schemaVersion: 1, country: 'PL' },
          idempotencyKey: 'sd-reeval:deleted:rule-1',
        }),
      );
    });

    it('should key a country-default pass per set and per delete', async () => {
      const countryDefault = new SalesDocumentCountryDefault(
        'def-1',
        '*',
        'invoice',
        'conn-inv',
        NOW,
        new Date('2026-12-01T11:30:00.000Z'),
      );

      await service.requestCountryDefaultReevaluation(countryDefault, 'set');
      await service.requestCountryDefaultReevaluation(countryDefault, 'deleted');

      expect(jobEnqueue.enqueueJob.mock.calls.map(([job]: [{ idempotencyKey: string }]) => job.idempotencyKey)).toEqual([
        'sd-reeval:default:*:invoice:2026-12-01T11:30:00.000Z',
        'sd-reeval:default-deleted:def-1',
      ]);
      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith(
        expect.objectContaining({ payload: { schemaVersion: 1, country: '*' } }),
      );
    });

    it('should run a hold last row under the system connection and key it by mode (#4507)', async () => {
      const holdRow = new SalesDocumentCountryDefault(
        'def-2',
        'PL',
        null,
        null,
        NOW,
        new Date('2026-12-01T11:30:00.000Z'),
        'hold',
      );

      await service.requestCountryDefaultReevaluation(holdRow, 'set');

      expect(jobEnqueue.enqueueJob).toHaveBeenCalledWith({
        jobType: 'invoicing.salesDocumentRules.reevaluate',
        connectionId: '00000000-0000-0000-0000-000000000000',
        payload: { schemaVersion: 1, country: 'PL' },
        idempotencyKey: 'sd-reeval:default:PL:hold:2026-12-01T11:30:00.000Z',
      });
    });
  });

  describe('requeueRetiredUnresolvedReasons', () => {
    it('should re-decide the orders held as threshold-currency-mismatch', async () => {
      queue.listByUnresolvedReason.mockResolvedValueOnce(['o1', 'o2']).mockResolvedValue([]);

      const result = await service.requeueRetiredUnresolvedReasons();

      expect(queue.listByUnresolvedReason).toHaveBeenCalledWith(
        'threshold-currency-mismatch',
        expect.objectContaining({ afterOrderId: undefined }),
      );
      expect(autoIssueTrigger.onOrderTransition).toHaveBeenCalledTimes(2);
      expect(orderRecords.markSalesDocumentBlock).toHaveBeenCalledWith('o1', null, {
        action: 'set',
        matchedRuleId: null,
      });
      expect(result).toEqual({ evaluated: 2, indeterminate: 0 });
    });

    it('should resume after the last order read, so undecidable orders at the head cannot starve the rest', async () => {
      const first = Array.from({ length: 50 }, (_, i) => `o${String(i).padStart(3, '0')}`);
      queue.listByUnresolvedReason
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(['o999'])
        .mockResolvedValue([]);
      autoIssueTrigger.onOrderTransition.mockResolvedValue({ kind: 'indeterminate' });

      await service.requeueRetiredUnresolvedReasons();
      await service.requeueRetiredUnresolvedReasons();
      await service.requeueRetiredUnresolvedReasons();

      const afters = queue.listByUnresolvedReason.mock.calls.map(
        ([, page]: [string, { afterOrderId?: string }]) => page.afterOrderId,
      );
      // Second call resumes after the first page; a short page wraps to the head.
      expect(afters).toEqual([undefined, 'o049', undefined]);
    });

    it('should be a single empty read once the backlog has drained', async () => {
      queue.listByUnresolvedReason.mockResolvedValue([]);

      await expect(service.requeueRetiredUnresolvedReasons()).resolves.toEqual({
        evaluated: 0,
        indeterminate: 0,
      });
      expect(queue.listByUnresolvedReason).toHaveBeenCalledTimes(1);
    });
  });
});
