/**
 * Sales-document rule re-evaluation service (#4488)
 *
 * See the interface for the contract. Reads the waiting orders in keyset pages,
 * asks the rule engine for every page at once (`resolveRoutingBatch`), and runs
 * the ordinary auto-issue gate only for the orders whose decision names the
 * rule - the same gate ingestion calls, so the trigger model, the tax-rate gate
 * and the one-document-per-order guard all apply unchanged. The outcome is
 * persisted the way the batch service persists it: level-triggered, and an
 * `indeterminate` outcome writes nothing.
 *
 * @module libs/core/src/orders/application/services
 */
import { Inject, Injectable } from '@nestjs/common';
import { AUTO_ISSUE_TRIGGER_SERVICE_TOKEN, IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  SalesDocumentRuleNotFoundException,
  type ISalesDocumentRulesService,
  type SalesDocumentDecision,
  type SalesDocumentOrderFacts,
  type SalesDocumentRule,
  type SalesDocumentRulePreviewCandidate,
} from '@openlinker/core/sales-documents';
import {
  JOB_ENQUEUE_TOKEN,
  type JobEnqueuePort,
  type SalesDocumentRulesReevaluatePayloadV1,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';
import {
  ORDER_RECORD_REPOSITORY_TOKEN,
  ORDER_RECORD_SERVICE_TOKEN,
  SALES_DOCUMENT_BATCH_RUN_REPOSITORY_TOKEN,
} from '../../orders.tokens';
import { orderFromReadySnapshot } from '../../domain/order-from-ready-snapshot';
import type { OrderRecord } from '../../domain/entities/order-record.entity';
import { OrderRecordRepositoryPort } from '../../domain/ports/order-record-repository.port';
import { SalesDocumentBatchRunRepositoryPort } from '../../domain/ports/sales-document-batch-run-repository.port';
import { IOrderRecordService } from '../interfaces/order-record.service.interface';
import {
  SALES_DOCUMENT_REEVALUATION_PAGE_SIZE,
  SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS,
  SALES_DOCUMENT_RULE_PREVIEW_CAP,
  SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE,
  type ISalesDocumentRuleReevaluationService,
  type RequeueRetiredUnresolvedResult,
  type SalesDocumentRulePreview,
  type SalesDocumentRuleReevaluationResult,
} from '../interfaces/sales-document-rule-reevaluation.service.interface';
import { toOrderFacts } from './sales-document-view.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const REST_OF_WORLD = '*';

/** Unresolved reasons the engine no longer produces; their holds are re-decided once. */
const RETIRED_UNRESOLVED_REASONS: readonly string[] = ['threshold-currency-mismatch'];

/** Re-decided per `requeueRetiredUnresolvedReasons` call. */
export const RETIRED_UNRESOLVED_REQUEUE_LIMIT = 500;

/** The scope the waiting-order read is narrowed to: the rule's country, or every country for `*`. */
interface RuleScope {
  readonly country: string;
  readonly effectiveFrom: Date;
}

export function buildRuleReevaluationKey(rule: Pick<SalesDocumentRule, 'id' | 'updatedAt'>): string {
  return `sd-reeval:${rule.id}:${rule.updatedAt.toISOString()}`;
}

@Injectable()
export class SalesDocumentRuleReevaluationService implements ISalesDocumentRuleReevaluationService {
  private readonly logger = new Logger(SalesDocumentRuleReevaluationService.name);

  constructor(
    @Inject(SALES_DOCUMENT_BATCH_RUN_REPOSITORY_TOKEN)
    private readonly queue: SalesDocumentBatchRunRepositoryPort,
    @Inject(ORDER_RECORD_REPOSITORY_TOKEN)
    private readonly orderRecordRepository: OrderRecordRepositoryPort,
    @Inject(ORDER_RECORD_SERVICE_TOKEN)
    private readonly orderRecords: IOrderRecordService,
    @Inject(SALES_DOCUMENT_RULES_SERVICE_TOKEN)
    private readonly rules: ISalesDocumentRulesService,
    @Inject(AUTO_ISSUE_TRIGGER_SERVICE_TOKEN)
    private readonly autoIssueTrigger: IAutoIssueTriggerService,
    @Inject(JOB_ENQUEUE_TOKEN)
    private readonly jobEnqueue: JobEnqueuePort,
  ) {}

  async previewRule(
    candidate: SalesDocumentRulePreviewCandidate,
    now: Date = new Date(),
  ): Promise<SalesDocumentRulePreview> {
    let count = 0;
    const sample: string[] = [];
    for await (const page of this.matchingPages(candidate, now, SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID, candidate)) {
      for (const record of page) {
        count += 1;
        if (sample.length < SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE) sample.push(record.internalOrderId);
        if (count >= SALES_DOCUMENT_RULE_PREVIEW_CAP) {
          return { count, capped: true, sample };
        }
      }
    }
    return { count, capped: false, sample };
  }

  async requestRuleReevaluation(rule: SalesDocumentRule): Promise<void> {
    if (rule.status !== 'active') return;
    const payload: SalesDocumentRulesReevaluatePayloadV1 = { schemaVersion: 1, ruleId: rule.id };
    await this.jobEnqueue.enqueueJob({
      jobType: 'invoicing.salesDocumentRules.reevaluate',
      connectionId: rule.connectionId,
      payload: payload as unknown as Record<string, unknown>,
      idempotencyKey: buildRuleReevaluationKey(rule),
    });
  }

  async reevaluateRule(
    ruleId: string,
    now: Date = new Date(),
  ): Promise<SalesDocumentRuleReevaluationResult> {
    let rule: SalesDocumentRule;
    try {
      rule = await this.rules.getRule(ruleId);
    } catch (error) {
      if (error instanceof SalesDocumentRuleNotFoundException) {
        return { examined: 0, matched: 0, indeterminate: 0 };
      }
      throw error;
    }
    // Disabled since the job was enqueued: it routes nothing, so nothing to re-decide.
    if (rule.status !== 'active') {
      return { examined: 0, matched: 0, indeterminate: 0 };
    }

    const counters = { examined: 0, matched: 0, indeterminate: 0 };
    for await (const page of this.matchingPages(rule, now, rule.id, undefined, counters)) {
      for (const record of page) {
        counters.matched += 1;
        if (!(await this.reevaluateOrder(record))) counters.indeterminate += 1;
      }
    }
    this.logger.log(
      `Re-evaluated rule ${rule.id}: examined=${String(counters.examined)} ` +
        `matched=${String(counters.matched)} indeterminate=${String(counters.indeterminate)}`,
    );
    return counters;
  }

  async requeueRetiredUnresolvedReasons(): Promise<RequeueRetiredUnresolvedResult> {
    let evaluated = 0;
    let indeterminate = 0;
    for (const reason of RETIRED_UNRESOLVED_REASONS) {
      let afterOrderId: string | undefined;
      while (evaluated < RETIRED_UNRESOLVED_REQUEUE_LIMIT) {
        const ids = await this.queue.listByUnresolvedReason(reason, {
          afterOrderId,
          limit: Math.min(SALES_DOCUMENT_REEVALUATION_PAGE_SIZE, RETIRED_UNRESOLVED_REQUEUE_LIMIT - evaluated),
        });
        if (ids.length === 0) break;
        const records = await this.orderRecordRepository.findByIds(ids);
        for (const record of records) {
          evaluated += 1;
          if (!(await this.reevaluateOrder(record))) indeterminate += 1;
        }
        afterOrderId = ids[ids.length - 1];
      }
    }
    if (evaluated > 0) {
      this.logger.log(
        `Re-decided ${String(evaluated)} order(s) held under a retired routing reason; ` +
          `${String(indeterminate)} could not be decided and stay as they were`,
      );
    }
    return { evaluated, indeterminate };
  }

  /**
   * Pages of waiting orders whose routing decision names `matchRuleId`. The
   * window starts 30 days ago or at the rule's `effectiveFrom`, whichever is
   * later; a `*` rule reads every country and lets the engine decide which are
   * unconfigured.
   */
  private async *matchingPages(
    scope: RuleScope,
    now: Date,
    matchRuleId: string,
    candidate?: SalesDocumentRulePreviewCandidate,
    counters?: { examined: number },
  ): AsyncGenerator<OrderRecord[]> {
    const windowStart = new Date(now.getTime() - SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS * DAY_MS);
    const placedFrom = scope.effectiveFrom > windowStart ? scope.effectiveFrom : windowStart;
    const country = scope.country.trim().toUpperCase();
    let after: { placedAt: Date; orderId: string } | undefined;
    for (;;) {
      const page = await this.queue.listAwaitingSalesDocument({
        placedFrom,
        countries: country === REST_OF_WORLD ? undefined : [country],
        after,
        limit: SALES_DOCUMENT_REEVALUATION_PAGE_SIZE,
      });
      if (page.length === 0) return;
      const last = page[page.length - 1];
      after = { placedAt: last.placedAt, orderId: last.orderId };
      if (counters !== undefined) counters.examined += page.length;

      const records = await this.orderRecordRepository.findByIds(page.map((row) => row.orderId));
      const withFacts = records.flatMap((record) => {
        const facts = toOrderFacts(record);
        return facts === null ? [] : [{ record, facts }];
      });
      const decisions = await this.rules.resolveRoutingBatch(
        withFacts.map((entry): SalesDocumentOrderFacts => entry.facts),
        now,
        candidate,
      );
      yield withFacts
        .filter((_, index) => routesTo(decisions[index], matchRuleId))
        .map((entry) => entry.record);
      if (page.length < SALES_DOCUMENT_REEVALUATION_PAGE_SIZE) return;
    }
  }

  /** Re-run the gate for one order and persist what it says. `false` when undecided. */
  private async reevaluateOrder(record: OrderRecord): Promise<boolean> {
    try {
      const outcome = await this.autoIssueTrigger.onOrderTransition(
        orderFromReadySnapshot(record),
        record.sourceConnectionId,
        undefined,
        record.taxRateEra ?? null,
        record.buyerTaxId ?? null,
      );
      if (outcome.kind === 'indeterminate') return false;
      await this.orderRecords.markSalesDocumentBlock(
        record.internalOrderId,
        outcome.kind === 'blocked' ? outcome.block : null,
        { action: 'set', matchedRuleId: outcome.matchedRuleId ?? null },
      );
      return true;
    } catch (error) {
      // PII-safe: the error name and the order id only.
      const name = error instanceof Error ? error.name : 'UnknownError';
      this.logger.warn(`Could not re-evaluate order ${record.internalOrderId}: error=${name}`);
      return false;
    }
  }
}

function routesTo(decision: SalesDocumentDecision | undefined, ruleId: string): boolean {
  return decision?.kind === 'route' && decision.ruleId === ruleId;
}
