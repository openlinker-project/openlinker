/**
 * InPost Von Halsky Refund Executor
 *
 * Pays the buyer back. It runs only on a connection with
 * `refundsThroughInpost: true`, and only when an operator confirms a refund.
 *
 *   - A return that came from InPost: `POST /returns/{id}/accept`. This accepts
 *     the return and creates the refund in one call.
 *   - A return recorded in OpenLinker: `POST /orders/{id}/refund`.
 *
 * InPost has no idempotency key, so each call is sent once and is marked as not
 * repeatable. Core claims the attempt before this runs and blocks a second one
 * after a throw. The outcomes:
 *
 *   - `denied`: nothing was sent, or InPost refused it, or the payment of an
 *     order refund was declined (InPost cannot repeat that payment, so the
 *     operator starts a new refund);
 *   - `accepted`: InPost took the refund and did not pay it out yet. A declined
 *     payment of a return stays here too, because only
 *     `/refunds/{id}/payments/retry` can repeat it;
 *   - `refunded`: InPost shows the refund as `REFUNDED`. The time is the
 *     refund's last change, because InPost states no payment time;
 *   - a throw: anything else.
 *
 * Before it sends money it reads what InPost already holds: the state of the
 * return, and the refunds of the order. A failure of these reads is `denied`,
 * because nothing was sent.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type { ExecuteRefundCommand, RefundExecutionResult } from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { VonHalskyRefundInDoubtException } from '../../domain/exceptions/vonhalsky-refund-in-doubt.exception';
import { parseVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
import { readJsonObject, readJsonText, toVonHalskyMinorUnits } from '../../domain/policies/vonhalsky-json.policy';
import { describeVonHalskyWriteRefusal } from '../../domain/policies/vonhalsky-write-refusal.policy';
import type { VonHalskyMoney, VonHalskyRefundDetail } from '../../domain/types/vonhalsky-order.types';
import type { VonHalskyReturn } from '../../domain/types/vonhalsky-return.types';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import {
  findVonHalskyOverpayment,
  formatVonHalskyMinorUnits,
  readVonHalskyRefundAmount,
} from './vonhalsky-refund-limit';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';
import type { VonHalskyReturnReader } from './vonhalsky-return-reader';

/** On Stage an order refund was paid about 10 seconds after the call. */
export const VONHALSKY_REFUND_READ_BACK_DELAYS_MS: readonly number[] = [2_000, 3_000, 3_000, 4_000];

/** One write for each kind of refund. Never repeated: a second one could pay the buyer twice. */
const ONCE = { idempotent: false } as const;

type RefundTarget = 'return' | 'order';

export class VonHalskyRefundExecutor {
  private readonly logger = new Logger(VonHalskyRefundExecutor.name);

  constructor(
    private readonly connectionId: string,
    private readonly organizationId: string,
    private readonly client: IVonHalskyHttpClient,
    private readonly returns: VonHalskyReturnReader,
    private readonly refunds: VonHalskyRefundReader,
    private readonly readBackDelaysMs: readonly number[] = VONHALSKY_REFUND_READ_BACK_DELAYS_MS,
  ) {}

  async executeRefund(command: ExecuteRefundCommand): Promise<RefundExecutionResult> {
    const amount = readVonHalskyRefundAmount(command);
    if (amount === null) {
      return denied(`${command.amount} ${command.currency} is not an amount that InPost can refund`);
    }
    if (command.externalReturnId !== null && parseVonHalskyClaimId(command.externalReturnId) !== null) {
      return denied('InPost pays a claim with the decision about the claim. Nothing was sent');
    }
    if (command.externalReturnId !== null) {
      return this.refundReturn(command.externalReturnId, amount);
    }
    if (command.externalOrderId !== null) {
      return this.refundOrder(command.externalOrderId, amount);
    }
    return denied('The return names no InPost order, so nothing was sent');
  }

  private async refundReturn(
    returnId: string,
    amount: VonHalskyMoney,
  ): Promise<RefundExecutionResult> {
    let state: VonHalskyReturn;
    try {
      state = await this.returns.readReturn(returnId);
      if (state.status === 'NEW' && state.orderId !== null) {
        const problem = await this.findOverpayment(state.orderId, amount);
        if (problem !== null) {
          return denied(problem);
        }
      }
    } catch (error) {
      return notSent(error);
    }
    if (state.status !== 'NEW') {
      return this.answerFromDecidedReturn(state, amount);
    }

    let answer: unknown;
    try {
      answer = await this.client.post(
        this.path(`/returns/${encodeURIComponent(returnId)}/accept`),
        { refundAmount: amount },
        ONCE,
      );
    } catch (error) {
      const refusal = describeVonHalskyWriteRefusal(error);
      if (refusal === null) {
        throw error;
      }
      // A refusal can also mean that somebody decided the return a moment ago.
      const current = await this.returns.readReturn(returnId).catch(() => null);
      return current === null || current.status === 'NEW'
        ? denied(refusal)
        : this.answerFromDecidedReturn(current, amount);
    }
    const refundId =
      readJsonText(readJsonObject(answer)?.refundId) ??
      (await this.returns.readReturn(returnId)).refundId;
    if (refundId === null) {
      throw new VonHalskyRefundInDoubtException('the return was accepted, but it names no refund');
    }
    return this.settle(refundId, 'return');
  }

  private async refundOrder(
    orderId: string,
    amount: VonHalskyMoney,
  ): Promise<RefundExecutionResult> {
    try {
      const problem = await this.findOverpayment(orderId, amount);
      if (problem !== null) {
        return denied(problem);
      }
    } catch (error) {
      return notSent(error);
    }

    let answer: unknown;
    try {
      answer = await this.client.post(
        this.path(`/orders/${encodeURIComponent(orderId)}/refund`),
        { amount },
        ONCE,
      );
    } catch (error) {
      const refusal = describeVonHalskyWriteRefusal(error);
      if (refusal === null) {
        throw error;
      }
      return denied(refusal);
    }
    const source = readJsonObject(answer);
    const refundId = readJsonText(source?.refundId);
    const status = readJsonText(source?.status);
    if (refundId === null) {
      throw new VonHalskyRefundInDoubtException('the answer names no refund');
    }
    if (status === 'FAILED') {
      return this.answerFromFailedRefund(refundId);
    }
    if (status !== 'PENDING' && status !== 'SUCCESS') {
      throw new VonHalskyRefundInDoubtException(`the refund ${refundId} has no known status`);
    }
    return this.settle(refundId, 'order');
  }

  private findOverpayment(orderId: string, amount: VonHalskyMoney): Promise<string | null> {
    return findVonHalskyOverpayment(this.organizationId, this.client, this.refunds, orderId, amount);
  }

  /** The return was decided before this call: in the Merchant Portal, or by a call whose answer got lost. */
  private answerFromDecidedReturn(
    state: VonHalskyReturn,
    amount: VonHalskyMoney,
  ): RefundExecutionResult | Promise<RefundExecutionResult> {
    if (state.status === 'REJECTED') {
      return denied('This return is already rejected in InPost. Nothing was sent');
    }
    if (state.status !== 'ACCEPTED' || state.refundId === null) {
      return denied(`InPost shows this return as "${state.status}". Nothing was sent`);
    }
    const accepted = state.refundAmount;
    if (
      accepted !== null &&
      accepted.currency === amount.currency &&
      toVonHalskyMinorUnits(accepted.amount) === toVonHalskyMinorUnits(amount.amount)
    ) {
      this.logger.warn(
        `The InPost Von Halsky return ${state.id} was already accepted with this amount, so its ` +
          `refund is taken over [connectionId=${this.connectionId}, refundId=${state.refundId}]`,
      );
      return this.settle(state.refundId, 'return');
    }
    const sum =
      accepted === null
        ? 'another amount'
        : `${formatVonHalskyMinorUnits(toVonHalskyMinorUnits(accepted.amount))} ${accepted.currency}`;
    return denied(`This return is already accepted in InPost with a refund of ${sum}. Nothing was sent`);
  }

  /** `FAILED` closes the matter only when the refund itself agrees. */
  private async answerFromFailedRefund(refundId: string): Promise<RefundExecutionResult> {
    const refund = await this.refunds.readRefund(refundId);
    if (refund.paymentStatus !== 'DECLINED') {
      throw new VonHalskyRefundInDoubtException(
        `the refund ${refundId} was reported as failed, but its payment is not declined`,
      );
    }
    return { ...denied(describeDecline(refund)), providerRefundId: refundId };
  }

  /** Waits a short time for the payment. The refund exists by now, so nothing here may throw. */
  private async settle(refundId: string, target: RefundTarget): Promise<RefundExecutionResult> {
    for (const delayMs of this.readBackDelaysMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      let refund: VonHalskyRefundDetail;
      try {
        refund = await this.refunds.readRefund(refundId);
      } catch (error) {
        this.logger.warn(
          `The InPost Von Halsky refund ${refundId} was created, but it cannot be read back ` +
            `[connectionId=${this.connectionId}]: ${error instanceof Error ? error.message : String(error)}`,
        );
        break;
      }
      if (refund.paymentStatus === 'REFUNDED') {
        return {
          outcome: 'refunded',
          providerRefundId: refundId,
          refundedAt: refund.updatedAt === null ? null : new Date(refund.updatedAt),
          providerMessage: null,
        };
      }
      if (refund.paymentStatus === 'DECLINED') {
        const message = describeDecline(refund);
        return target === 'order'
          ? { ...denied(message), providerRefundId: refundId }
          : accepted(refundId, message);
      }
    }
    return accepted(refundId, 'InPost took the refund, but it did not confirm the payment yet');
  }

  private path(suffix: string): string {
    return vonHalskyOrganizationPath(this.organizationId, suffix, 'v2');
  }
}

function describeDecline({ declineReason }: VonHalskyRefundDetail): string {
  switch (declineReason) {
    case 'MERCHANT_INSUFFICIENT_BALANCE':
      return 'InPost declined the payment: there is not enough money on your InPost balance';
    case 'TOTAL_ORDER_REFUNDS_AMOUNT_EXCEEDED':
      return 'InPost declined the payment: the refunds of this order are higher than its value';
    default:
      return `InPost declined the payment${declineReason === null ? '' : `: ${declineReason}`}`;
  }
}

function denied(message: string): RefundExecutionResult {
  return { outcome: 'denied', providerRefundId: null, refundedAt: null, providerMessage: message };
}

function accepted(refundId: string, message: string): RefundExecutionResult {
  return { outcome: 'accepted', providerRefundId: refundId, refundedAt: null, providerMessage: message };
}

function notSent(error: unknown): RefundExecutionResult {
  const detail = error instanceof Error ? error.message : String(error);
  return denied(`InPost could not be asked about this order, so nothing was sent. ${detail}`);
}
