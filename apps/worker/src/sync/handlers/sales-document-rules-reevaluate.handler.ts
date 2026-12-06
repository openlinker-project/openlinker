/**
 * Sales-document rules re-evaluate handler (#4488)
 *
 * Handles `invoicing.salesDocumentRules.reevaluate`: re-decides the orders
 * still waiting for a document that the named rule now covers, through
 * `ISalesDocumentRuleReevaluationService.reevaluateRule` - the same gate
 * ingestion calls, so only a connection whose trigger model issues on its own
 * issues anything.
 *
 * Outcomes (ADR-007): an unreadable payload is a terminal `business_failure`
 * (retrying reads the same payload); everything else is `ok` - a rule deleted
 * or disabled since the job was enqueued re-evaluates nothing, and an order the
 * gate could not decide stays as it was and is re-decided on its next
 * transition. A failure to read the rules or orders throws and is retried.
 *
 * `bulk` lane: a local read plus enqueues of the ordinary issuance jobs, which
 * stay on `fiscal`.
 *
 * @module apps/worker/src/sync/handlers
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN,
  type ISalesDocumentRuleReevaluationService,
} from '@openlinker/core/orders';
import type {
  SyncJobHandler,
  SyncJobHandlerResult,
  SyncJob as SyncJobEntity,
} from '@openlinker/core/sync';
import { Logger } from '@openlinker/shared/logging';

type SyncJob = SyncJobEntity;

@Injectable()
export class SalesDocumentRulesReevaluateHandler implements SyncJobHandler {
  private readonly logger = new Logger(SalesDocumentRulesReevaluateHandler.name);

  constructor(
    @Inject(SALES_DOCUMENT_RULE_REEVALUATION_SERVICE_TOKEN)
    private readonly reevaluation: ISalesDocumentRuleReevaluationService,
  ) {}

  async execute(job: SyncJob): Promise<SyncJobHandlerResult> {
    const ruleId = readRuleId(job.payload);
    if (ruleId === null) {
      this.logger.error(
        `invoicing.salesDocumentRules.reevaluate ${job.id}: unreadable payload, nothing re-evaluated`,
      );
      return { outcome: 'business_failure' };
    }
    await this.reevaluation.reevaluateRule(ruleId);
    return { outcome: 'ok' };
  }
}

function readRuleId(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const ruleId = (payload as { ruleId?: unknown }).ruleId;
  return typeof ruleId === 'string' && ruleId.length > 0 ? ruleId : null;
}
