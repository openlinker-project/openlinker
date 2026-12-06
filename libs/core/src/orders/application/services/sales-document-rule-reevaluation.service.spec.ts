/**
 * SalesDocumentRuleReevaluationService - unit spec (#4488)
 *
 * The 30-day window, the rule-scoped selection, the preview cap, the
 * idempotency key, and the one-off drain of holds under a retired reason. The
 * rule engine and the auto-issue gate are mocked: whether an order issues is
 * the gate's (and its trigger model's) decision, asserted in its own spec.
 */
import type { IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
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
import { SALES_DOCUMENT_RULE_PREVIEW_CAP } from '../interfaces/sales-document-rule-reevaluation.service.interface';
import {
  buildRuleReevaluationKey,
  SalesDocumentRuleReevaluationService,
} from './sales-document-rule-reevaluation.service';

jest.mock('../../domain/order-from-ready-snapshot', () => ({
  orderFromReadySnapshot: (record: OrderRecord): unknown => ({ id: record.internalOrderId }),
}));

const NOW = new Date('2026-12-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function record(id: string): OrderRecord {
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
      Promise<Array<{ orderId: string; placedAt: Date }>>,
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
      .mockResolvedValueOnce(ids.map((orderId) => ({ orderId, placedAt: NOW })))
      .mockResolvedValue([]);
  }

  /** The engine answers `routedIds` as routed by `ruleId`, everything else held. */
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
      findByIds: jest.fn((ids: string[]) => Promise.resolve(ids.map((id) => record(id)))),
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

    it('should start at the rule date when it is inside the window', async () => {
      const effectiveFrom = new Date(NOW.getTime() - 3 * DAY);
      rules.getRule.mockResolvedValue(rule({ effectiveFrom }));
      waiting([]);
      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledWith(
        expect.objectContaining({ placedFrom: effectiveFrom }),
      );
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

      expect(result).toEqual({ examined: 3, matched: 1, indeterminate: 0 });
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
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAt: NOW }));
      queue.listAwaitingSalesDocument.mockResolvedValueOnce(page).mockResolvedValue([]);
      routes('rule-1', []);

      await service.reevaluateRule('rule-1', NOW);

      expect(queue.listAwaitingSalesDocument).toHaveBeenCalledTimes(2);
      expect(queue.listAwaitingSalesDocument.mock.calls[1][0].after).toEqual({
        placedAt: NOW,
        orderId: 'o199',
      });
    });

    it('should re-evaluate nothing for a draft or a deleted rule', async () => {
      rules.getRule.mockResolvedValueOnce(rule({ status: 'draft' }));
      await expect(service.reevaluateRule('rule-1', NOW)).resolves.toEqual({
        examined: 0,
        matched: 0,
        indeterminate: 0,
      });
      rules.getRule.mockRejectedValueOnce(new SalesDocumentRuleNotFoundException('rule-1'));
      await expect(service.reevaluateRule('rule-1', NOW)).resolves.toMatchObject({ examined: 0 });
      expect(queue.listAwaitingSalesDocument).not.toHaveBeenCalled();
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
      const page = Array.from({ length: 200 }, (_, i) => ({ orderId: `o${String(i)}`, placedAt: NOW }));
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

    it('should enqueue nothing for a draft', async () => {
      await service.requestRuleReevaluation(rule({ status: 'draft' }));
      expect(jobEnqueue.enqueueJob).not.toHaveBeenCalled();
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
