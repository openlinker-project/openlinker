/**
 * A5 / A6 — Hold Executor (#4472)
 *
 * "Hold the order" and "Release the hold". Both delegate to the shipped
 * `IOrderHoldService` (#2339): the same seam an operator's click on the order
 * page uses, so a hold an automation places is indistinguishable from one a
 * person places, except that it records the automation as its placer.
 *
 * **The placer is the service `automation`.** §6.4's release policy keys on it:
 * this executor may release only a hold an automation placed, never a person's
 * (`HoldReleaseNotPermittedError`), and a person may release an automation's
 * hold with a note. A refused release is reported as `nothing-to-do`, naming who
 * placed the hold, because it is the policy working rather than a failure.
 *
 * **A release resumes provisioning.** `IOrderHoldService.release` documents the
 * obligation on every caller: the hold was suppressing a provisioning run that
 * nothing re-delivers, so the release is followed by
 * `IOrderProvisioningResumeService.resume`, and a resume that could not enqueue
 * fails the step (the hold IS released; the order still needs a retry).
 *
 * Both services are reached through `AutomationDelegateResolverService` for the
 * cycle reason documented there; the orders contracts are imported TYPE-ONLY.
 *
 * @module libs/core/src/automation/application/services/executors
 * @implements {AutomationActionExecutorPort}
 */
import { Injectable } from '@nestjs/common';
import { Logger } from '@openlinker/shared/logging';

import type { IOrderHoldService, IOrderProvisioningResumeService } from '@openlinker/core/orders';

import type {
  AutomationActionExecutionInput,
  AutomationActionExecutorPort,
} from '../../../domain/ports/automation-action-executor.port';
import { ATTRIBUTION_OPENLINKER } from '../../../domain/types/automation-step-result.types';
import type { AutomationStepResult } from '../../../domain/types/automation-step-result.types';
import { AutomationDelegateResolverService } from '../automation-delegate-resolver.service';

/** The service name an automation places and releases holds under. */
export const AUTOMATION_HOLD_SERVICE = 'automation';

const ORDERS_BARREL = '@openlinker/core/orders';

@Injectable()
export class HoldExecutorService implements AutomationActionExecutorPort {
  private readonly logger = new Logger(HoldExecutorService.name);

  constructor(private readonly delegates: AutomationDelegateResolverService) {}

  async execute(input: AutomationActionExecutionInput): Promise<AutomationStepResult> {
    const action = input.action;
    if (action.action !== 'place-hold' && action.action !== 'release-hold') {
      throw new Error(`HoldExecutorService cannot run "${action.action}"`);
    }
    const step = { stepIndex: input.stepIndex, action: action.action } as const;

    if (input.facts.subjectKind !== 'order') {
      return {
        ...step,
        status: 'nothing-to-do',
        reasonCode: 'hold-not-for-return',
        detail: `Nothing to hold: this automation fired about a ${input.facts.subjectKind}, and holds are kept on orders.`,
      };
    }

    const holds = this.delegates.resolve<IOrderHoldService>({
      barrel: ORDERS_BARREL,
      tokenName: 'ORDER_HOLD_SERVICE_TOKEN',
    });
    if (!holds) return unavailable(step, 'Order holds are not available in this process, so nothing was changed.');

    const orderId = input.facts.subjectId;
    try {
      if (action.action === 'place-hold') {
        await holds.place({
          internalOrderId: orderId,
          reason: action.reason,
          note: action.note,
          placedBy: { kind: 'service', service: AUTOMATION_HOLD_SERVICE },
        });
        return { ...step, status: 'done', reasonCode: 'hold-placed', detail: `Put the order on hold (${action.reason}).` };
      }

      const open = await holds.getOpenHold(orderId);
      if (!open) {
        return { ...step, status: 'nothing-to-do', reasonCode: 'hold-none-open', detail: 'The order is not on hold.' };
      }
      if (action.holdReason !== null && open.reason !== action.holdReason) {
        return {
          ...step,
          status: 'nothing-to-do',
          reasonCode: 'hold-other-reason',
          detail: `The order is on hold for "${open.reason}", not "${action.holdReason}", so it stays on hold.`,
        };
      }
      await holds.release({
        holdId: open.id,
        note: action.note,
        releasedBy: { kind: 'service', service: AUTOMATION_HOLD_SERVICE },
      });

      const resume = this.delegates.resolve<IOrderProvisioningResumeService>({
        barrel: ORDERS_BARREL,
        tokenName: 'ORDER_PROVISIONING_RESUME_SERVICE_TOKEN',
      });
      const resumed = resume ? await resume.resume(orderId) : null;
      if (resumed === null || resumed.status === 'failed') {
        const message =
          'Released the hold, but could not restart sending the order on. Retry it from the order page.';
        return { ...step, status: 'failed', reasonCode: 'hold-resume-failed', detail: message, report: { attributedTo: ATTRIBUTION_OPENLINKER, message } };
      }
      return { ...step, status: 'done', reasonCode: 'hold-released', detail: 'Released the hold.' };
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const message = error instanceof Error ? error.message : String(error);
      if (name === 'OrderAlreadyOnHoldError') {
        return { ...step, status: 'nothing-to-do', reasonCode: 'hold-already-open', detail: 'The order is already on hold.' };
      }
      if (name === 'HoldReleaseNotPermittedError') {
        return {
          ...step,
          status: 'nothing-to-do',
          reasonCode: 'hold-placed-by-person',
          detail: 'A person put this order on hold, so only a person can release it.',
        };
      }
      if (name === 'HoldAlreadyReleasedError') {
        return { ...step, status: 'nothing-to-do', reasonCode: 'hold-none-open', detail: 'The order is not on hold.' };
      }
      this.logger.warn(
        `Automation "${input.rule.name}" (${input.rule.id}) ${action.action} failed for order ${orderId}: ${message}`,
      );
      return {
        ...step,
        status: 'failed',
        reasonCode: 'hold-failed',
        detail: `Changing the hold failed: ${message}`,
        report: { attributedTo: ATTRIBUTION_OPENLINKER, message },
      };
    }
  }
}

function unavailable(
  step: { stepIndex: number; action: 'place-hold' | 'release-hold' },
  message: string,
): AutomationStepResult {
  return {
    ...step,
    status: 'failed',
    reasonCode: 'hold-unavailable',
    detail: message,
    report: { attributedTo: ATTRIBUTION_OPENLINKER, message },
  };
}
