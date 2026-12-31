/**
 * Sales-document rule re-evaluation service (#4488)
 *
 * See the interface for the contract. Reads the waiting orders in keyset pages,
 * asks the rule engine for every page at once (`resolveRoutingBatch`), and runs
 * the ordinary auto-issue gate for the orders the write may have changed - the
 * same gate ingestion calls, so the trigger model, the tax-rate gate and the
 * one-document-per-order guard all apply unchanged. The outcome is persisted
 * the way the batch service persists it: level-triggered, and an
 * `indeterminate` outcome writes nothing.
 *
 * @module libs/core/src/orders/application/services
 */
import { SALES_SPACE_SCOPE_SERVICE_TOKEN, ISalesSpaceScopeService } from '@openlinker/core/sales-spaces';
import { CONNECTION_PORT_TOKEN, ConnectionPort } from '@openlinker/core/identifier-mapping';
import { keepDecisionsWithinSalesSpaces, withChosenIssuers } from './sales-space-scoped-decisions';
import { Inject, Injectable } from '@nestjs/common';
import { AUTO_ISSUE_TRIGGER_SERVICE_TOKEN, IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import {
  SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID,
  SALES_DOCUMENT_RULES_SERVICE_TOKEN,
  SalesDocumentRuleNotFoundException,
  type ISalesDocumentRulesService,
  type SalesDocumentCountryDefault,
  type SalesDocumentDecision,
  type SalesDocumentRule,
  type SalesDocumentPreviewCandidate,
  type SalesDocumentRulePreviewCandidate,
  type SalesDocumentRuleSetCandidate,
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
  SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP,
  SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE,
  type ISalesDocumentRuleReevaluationService,
  type RequeueRetiredUnresolvedResult,
  type SalesDocumentRulePreview,
  type SalesDocumentRuleReevaluationResult,
  type SalesDocumentRuleSetPreview,
  type SalesDocumentRuleSetPreviewOutcome,
} from '../interfaces/sales-document-rule-reevaluation.service.interface';
import { toOrderFacts } from './sales-document-view.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const REST_OF_WORLD = '*';
const JOB_TYPE = 'invoicing.salesDocumentRules.reevaluate';
/** The nil-UUID system connection a job with no owning connection runs under. */
const SYSTEM_CONNECTION_ID = '00000000-0000-0000-0000-000000000000';

/** Unresolved reasons the engine no longer produces; their holds are re-decided once. */
const RETIRED_UNRESOLVED_REASONS: readonly string[] = ['threshold-currency-mismatch'];

/** Re-decided per `requeueRetiredUnresolvedReasons` call and reason: one page, inside the tick. */
export const RETIRED_UNRESOLVED_REQUEUE_LIMIT = 50;

/** Which waiting orders a pass reads: one country or every country (`*`), from `placedFrom`. */
interface WaitingScope {
  readonly country: string;
  readonly placedFrom?: Date;
}

interface DecidedOrder {
  readonly record: OrderRecord;
  readonly decision: SalesDocumentDecision;
}

export function buildRuleReevaluationKey(rule: Pick<SalesDocumentRule, 'id' | 'updatedAt'>): string {
  return `sd-reeval:${rule.id}:${rule.updatedAt.toISOString()}`;
}

@Injectable()
export class SalesDocumentRuleReevaluationService implements ISalesDocumentRuleReevaluationService {
  private readonly logger = new Logger(SalesDocumentRuleReevaluationService.name);

  /**
   * Where the next retired-reason drain resumes, per reason. In memory on
   * purpose: losing it on a restart only means the next call starts at the
   * head once more, and it advances from there.
   */
  private readonly retiredDrainAfter = new Map<string, string>();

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
    @Inject(CONNECTION_PORT_TOKEN)
    private readonly connections: ConnectionPort,
    @Inject(SALES_SPACE_SCOPE_SERVICE_TOKEN)
    private readonly salesSpaceScope: ISalesSpaceScopeService,
  ) {}

  async previewRule(
    candidate: SalesDocumentRulePreviewCandidate,
    now: Date = new Date(),
  ): Promise<SalesDocumentRulePreview> {
    let count = 0;
    const sample: string[] = [];
    const counters = { examined: 0 };
    // The rule's own date only narrows the read: the engine enforces it either
    // way, so the count equals what the job's `matched` counts.
    const scope = { country: candidate.country, placedFrom: candidate.effectiveFrom };
    for await (const page of this.decidedPages(scope, now, candidate, counters)) {
      for (const { record, decision } of page) {
        if (!routesTo(decision, SALES_DOCUMENT_DRY_RUN_CANDIDATE_RULE_ID)) continue;
        count += 1;
        if (sample.length < SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE) sample.push(record.internalOrderId);
        if (count >= SALES_DOCUMENT_RULE_PREVIEW_CAP) return { count, capped: true, sample };
      }
      if (counters.examined >= SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP) {
        return { count, capped: true, sample };
      }
    }
    return { count, capped: false, sample };
  }

  async previewRuleSet(
    candidate: SalesDocumentRuleSetCandidate,
    now: Date = new Date(),
  ): Promise<SalesDocumentRuleSetPreview> {
    const buckets = new Map<string, { outcome: SalesDocumentRuleSetPreviewOutcome; sample: string[] }>();
    let total = 0;
    let capped = false;
    const counters = { examined: 0 };
    for await (const page of this.decidedPages({ country: candidate.country }, now, candidate, counters)) {
      for (const { record, decision } of page) {
        const outcome = toPreviewOutcome(decision);
        const key = `${outcome.outcome}:${outcome.documentKind ?? outcome.reason ?? ''}`;
        const bucket = buckets.get(key) ?? { outcome, sample: [] };
        bucket.outcome = { ...bucket.outcome, count: bucket.outcome.count + 1 };
        if (bucket.sample.length < SALES_DOCUMENT_RULE_PREVIEW_SAMPLE_SIZE) bucket.sample.push(record.internalOrderId);
        buckets.set(key, bucket);
        total += 1;
      }
      if (counters.examined >= SALES_DOCUMENT_RULE_PREVIEW_EXAMINE_CAP) {
        capped = true;
        break;
      }
    }
    const outcomes = [...buckets.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, bucket]) => ({ ...bucket.outcome, sample: bucket.sample }));
    return { total, capped, outcomes };
  }

  async requestRuleReevaluation(
    rule: SalesDocumentRule,
    options: { wasActive?: boolean } = {},
  ): Promise<void> {
    if (rule.status === 'active') {
      await this.enqueue({ schemaVersion: 1, ruleId: rule.id }, rule.connectionId, buildRuleReevaluationKey(rule));
      return;
    }
    if (options.wasActive === true) {
      await this.enqueue(
        { schemaVersion: 1, country: rule.country },
        rule.connectionId,
        `sd-reeval:disabled:${rule.id}:${rule.updatedAt.toISOString()}`,
      );
    }
  }

  async requestDeletedRuleReevaluation(rule: SalesDocumentRule): Promise<void> {
    if (rule.status !== 'active') return;
    await this.enqueue(
      { schemaVersion: 1, country: rule.country },
      rule.connectionId,
      `sd-reeval:deleted:${rule.id}`,
    );
  }

  async requestCountryDefaultReevaluation(
    countryDefault: SalesDocumentCountryDefault,
    change: 'set' | 'deleted',
  ): Promise<void> {
    // An `inherit` / `hold` last row (#4507) names no connection; the job only
    // scopes its lane by it, so it runs under the system connection.
    await this.enqueue(
      { schemaVersion: 1, country: countryDefault.country },
      countryDefault.connectionId ?? SYSTEM_CONNECTION_ID,
      change === 'set'
        ? `sd-reeval:default:${countryDefault.country}:${countryDefault.documentKind ?? countryDefault.mode}:${countryDefault.updatedAt.toISOString()}`
        : `sd-reeval:default-deleted:${countryDefault.id}`,
    );
  }

  async requestAccountReevaluation(connectionId: string): Promise<void> {
    await this.enqueue(
      { schemaVersion: 1, country: '*' },
      connectionId,
      `sd-reeval:account:${connectionId}:${new Date().toISOString()}`,
    );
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
        return { examined: 0, matched: 0, redecided: 0, indeterminate: 0 };
      }
      throw error;
    }
    // Disabled since the job was enqueued: the disable enqueued its own country pass.
    if (rule.status !== 'active') {
      return { examined: 0, matched: 0, redecided: 0, indeterminate: 0 };
    }
    // No `placedFrom` from the rule: an edit that moved its date later must
    // still re-decide the orders it used to route.
    const result = await this.reevaluate({ country: rule.country }, now, (decided) =>
      routesTo(decided.decision, rule.id) ? 'matched' : decisionMayHaveChanged(decided) ? 'redecided' : null,
    );
    this.logger.log(`Re-evaluated rule ${rule.id}: ${describe(result)}`);
    return result;
  }

  async reevaluateCountry(
    country: string,
    now: Date = new Date(),
  ): Promise<SalesDocumentRuleReevaluationResult> {
    const result = await this.reevaluate({ country }, now, (decided) =>
      decisionMayHaveChanged(decided) ? 'redecided' : null,
    );
    this.logger.log(`Re-evaluated waiting orders in ${country}: ${describe(result)}`);
    return result;
  }

  async requeueRetiredUnresolvedReasons(): Promise<RequeueRetiredUnresolvedResult> {
    let evaluated = 0;
    let indeterminate = 0;
    for (const reason of RETIRED_UNRESOLVED_REASONS) {
      const ids = await this.queue.listByUnresolvedReason(reason, {
        afterOrderId: this.retiredDrainAfter.get(reason),
        limit: RETIRED_UNRESOLVED_REQUEUE_LIMIT,
      });
      // A short page reached the end: the next call starts over at the head,
      // where only the orders that could not be decided are left.
      if (ids.length < RETIRED_UNRESOLVED_REQUEUE_LIMIT) {
        this.retiredDrainAfter.delete(reason);
      } else {
        this.retiredDrainAfter.set(reason, ids[ids.length - 1]);
      }
      if (ids.length === 0) continue;
      const records = await this.orderRecordRepository.findByIds(ids);
      for (const record of records) {
        evaluated += 1;
        if (!(await this.reevaluateOrder(record))) indeterminate += 1;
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

  private async enqueue(
    payload: SalesDocumentRulesReevaluatePayloadV1,
    connectionId: string,
    idempotencyKey: string,
  ): Promise<void> {
    await this.jobEnqueue.enqueueJob({
      jobType: JOB_TYPE,
      connectionId,
      payload: payload as unknown as Record<string, unknown>,
      idempotencyKey,
    });
  }

  /** Re-run the gate for every order `pick` selects, counting under the bucket it names. */
  private async reevaluate(
    scope: WaitingScope,
    now: Date,
    pick: (decided: DecidedOrder) => 'matched' | 'redecided' | null,
  ): Promise<SalesDocumentRuleReevaluationResult> {
    const counters = { examined: 0, matched: 0, redecided: 0, indeterminate: 0 };
    for await (const page of this.decidedPages(scope, now, undefined, counters)) {
      for (const decided of page) {
        const bucket = pick(decided);
        if (bucket === null) continue;
        counters[bucket] += 1;
        if (!(await this.reevaluateOrder(decided.record))) counters.indeterminate += 1;
      }
    }
    return counters;
  }

  /**
   * Pages of waiting orders with their batched routing decision. The window
   * starts 30 days ago or at `scope.placedFrom`, whichever is later; a `*`
   * scope reads every country and lets the engine decide which are
   * unconfigured.
   */
  private async *decidedPages(
    scope: WaitingScope,
    now: Date,
    candidate: SalesDocumentPreviewCandidate | undefined,
    counters: { examined: number },
  ): AsyncGenerator<DecidedOrder[]> {
    const windowStart = new Date(now.getTime() - SALES_DOCUMENT_REEVALUATION_WINDOW_DAYS * DAY_MS);
    const placedFrom =
      scope.placedFrom !== undefined && scope.placedFrom > windowStart ? scope.placedFrom : windowStart;
    const country = scope.country.trim().toUpperCase();
    let after: { placedAtKey: string; orderId: string } | undefined;
    for (;;) {
      const page = await this.queue.listAwaitingSalesDocument({
        placedFrom,
        countries: country === REST_OF_WORLD ? undefined : [country],
        after,
        limit: SALES_DOCUMENT_REEVALUATION_PAGE_SIZE,
      });
      if (page.length === 0) return;
      const last = page[page.length - 1];
      after = { placedAtKey: last.placedAtKey, orderId: last.orderId };
      counters.examined += page.length;

      const records = await this.orderRecordRepository.findByIds(page.map((row) => row.orderId));
      const withFacts = records.flatMap((record) => {
        const facts = toOrderFacts(record);
        return facts === null ? [] : [{ record, facts }];
      });
      const decisions = await this.rules.resolveRoutingBatch(
        await withChosenIssuers(
          this.salesSpaceScope,
          withFacts.map(({ record, facts }) => ({
            sourceConnectionId: record.sourceConnectionId,
            facts,
          })),
        ),
        now,
        candidate,
      );
      const kept = await keepDecisionsWithinSalesSpaces(
        { salesSpaceScope: this.salesSpaceScope, connections: this.connections },
        withFacts.map(({ record }, index) => ({
          sourceConnectionId: record.sourceConnectionId,
          decision: decisions[index],
        })),
      );
      yield withFacts.map((entry, index) => ({ record: entry.record, decision: kept[index] }));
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

/** A decision as a preview outcome, counted from zero. */
function toPreviewOutcome(decision: SalesDocumentDecision): SalesDocumentRuleSetPreviewOutcome {
  if (decision.kind === 'unresolved') {
    return { outcome: 'held', documentKind: null, reason: decision.reason, count: 0, sample: [] };
  }
  // The rule engine never aggregates; an aggregate is counted as a document
  // with no kind rather than dropped.
  const documentKind = decision.kind === 'route' ? decision.documentKind : null;
  return { outcome: 'document', documentKind, reason: null, count: 0, sample: [] };
}

function routesTo(decision: SalesDocumentDecision | undefined, ruleId: string): boolean {
  return decision?.kind === 'route' && decision.ruleId === ruleId;
}

/**
 * `false` only when the decision is provably the one already persisted: the
 * same unresolved reason, or a route by the same rule on an order that is not
 * held. A route by a country default or an aggregate cannot be compared - the
 * record does not keep the connection it was routed to - so it is re-decided.
 */
function decisionMayHaveChanged({ record, decision }: DecidedOrder): boolean {
  if (decision.kind === 'unresolved') {
    return record.salesDocumentUnresolvedReason !== decision.reason;
  }
  return !(
    decision.kind === 'route' &&
    decision.ruleId !== undefined &&
    record.salesDocumentUnresolvedReason === null &&
    record.salesDocumentMatchedRuleId === decision.ruleId
  );
}

function describe(result: SalesDocumentRuleReevaluationResult): string {
  return (
    `examined=${String(result.examined)} matched=${String(result.matched)} ` +
    `redecided=${String(result.redecided)} indeterminate=${String(result.indeterminate)}`
  );
}
