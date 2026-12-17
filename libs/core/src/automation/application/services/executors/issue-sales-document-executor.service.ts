/**
 * A1 — Issue Sales Document Executor (#4472)
 *
 * "Issue the sales document". Runs the SAME gate order ingestion runs
 * (`IAutoIssueTriggerService.onOrderTransition`), so routing, the one-document-
 * per-order guard, tax checks and idempotency all apply unchanged: the step
 * decides WHEN, never which document or where.
 *
 * Two things differ from ingestion, both deliberate:
 *
 * - **The order is rebuilt from its stored snapshot** with
 *   `orderFromReadySnapshot` (the reader the batch run uses), never cast from
 *   the jsonb: a cast type-checks and silently carries `placedAt` as a string.
 * - **`explicit: true`** — a rule step IS the instruction to issue, so the
 *   connection's trigger model ("manual", "on paid", "batched") does not hold
 *   it back. Everything after the trigger model still decides.
 *
 * The gate's verdict is written to the order exactly as ingestion writes it
 * (`markSalesDocumentBlock`), so the order page shows why nothing was issued.
 *
 * @module libs/core/src/automation/application/services/executors
 * @implements {AutomationActionExecutorPort}
 */
import { Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';

import type { IAutoIssueTriggerService } from '@openlinker/core/invoicing';
import type { IOrderRecordService, orderFromReadySnapshot } from '@openlinker/core/orders';

import type {
  AutomationActionExecutionInput,
  AutomationActionExecutorPort,
} from '../../../domain/ports/automation-action-executor.port';
import {
  ATTRIBUTION_OPENLINKER,
  type AutomationStepReasonCode,
  type AutomationStepResult,
} from '../../../domain/types/automation-step-result.types';
import { AutomationDelegateResolverService } from '../automation-delegate-resolver.service';

@Injectable()
export class IssueSalesDocumentExecutorService implements AutomationActionExecutorPort {
  private readonly logger = new Logger(IssueSalesDocumentExecutorService.name);

  constructor(private readonly delegates: AutomationDelegateResolverService) {}

  async execute(input: AutomationActionExecutionInput): Promise<AutomationStepResult> {
    const step = { stepIndex: input.stepIndex, action: 'issue-sales-document' } as const;
    if (input.facts.subjectKind !== 'order') {
      return {
        ...step,
        status: 'nothing-to-do',
        reasonCode: 'document-not-for-return',
        detail: `Nothing to issue: this automation fired about a ${input.facts.subjectKind}.`,
      };
    }

    const records = this.delegates.resolve<IOrderRecordService>({
      barrel: '@openlinker/core/orders',
      tokenName: 'ORDER_RECORD_SERVICE_TOKEN',
    });
    const gate = this.delegates.resolve<IAutoIssueTriggerService>({
      barrel: '@openlinker/core/invoicing',
      tokenName: 'AUTO_ISSUE_TRIGGER_SERVICE_TOKEN',
    });
    const fromSnapshot = this.delegates.resolveExport<typeof orderFromReadySnapshot>(
      '@openlinker/core/orders',
      'orderFromReadySnapshot',
    );
    if (!records || !gate || !fromSnapshot) {
      return failed(step, 'document-unavailable', 'Sales documents are not available in this process, so nothing was issued.');
    }

    const orderId = input.facts.subjectId;
    try {
      const record = await records.getOrderRecord(orderId);
      if (record === null) return failed(step, 'document-order-missing', 'The order could not be found, so nothing was issued.');
      const outcome = await gate.onOrderTransition(
        fromSnapshot(record),
        record.sourceConnectionId,
        undefined,
        record.taxRateEra ?? null,
        record.buyerTaxId ?? null,
        undefined,
        { explicit: true },
      );
      if (outcome.kind !== 'indeterminate') {
        await records.markSalesDocumentBlock(orderId, outcome.kind === 'blocked' ? outcome.block : null, {
          action: 'set',
          matchedRuleId: outcome.matchedRuleId ?? null,
        });
      }
      switch (outcome.kind) {
        case 'none':
          if (outcome.alreadyDocumented) {
            return { ...step, status: 'nothing-to-do', reasonCode: 'document-already-issued', detail: 'The order already has a sales document.' };
          }
          // The enqueue is idempotent per order and document, so a document issued before is not issued again.
          if (outcome.enqueued) {
            return { ...step, status: 'done', reasonCode: 'document-sent', detail: `Sent the order to ${outcome.enqueued.documentKind} issuing (an order is never issued twice).` };
          }
          return { ...step, status: 'nothing-to-do', reasonCode: 'document-not-routed', detail: 'No sales document applies to this order.' };
        case 'blocked': {
          const message = `No sales document was issued: ${outcome.block.reason}.`;
          return { ...step, status: 'failed', reasonCode: 'document-blocked', detail: message, report: { attributedTo: ATTRIBUTION_OPENLINKER, message } };
        }
        case 'indeterminate':
          return failed(step, 'document-indeterminate', 'Could not decide whether to issue a sales document. Try again from the order page.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Automation "${input.rule.name}" (${input.rule.id}) issue-sales-document failed for order ${orderId}: ${message}`);
      return failed(step, 'document-failed', `Issuing the sales document failed: ${message}`);
    }
  }
}

function failed(
  step: { stepIndex: number; action: 'issue-sales-document' },
  reasonCode: AutomationStepReasonCode,
  message: string,
): AutomationStepResult {
  return { ...step, status: 'failed', reasonCode, detail: message, report: { attributedTo: ATTRIBUTION_OPENLINKER, message } };
}
