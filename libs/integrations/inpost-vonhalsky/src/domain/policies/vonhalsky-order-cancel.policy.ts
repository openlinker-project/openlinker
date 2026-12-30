/**
 * InPost Von Halsky Order Cancel Policy
 *
 * Nobody can cancel a paid order in InPost. The seller refunds it, and the
 * order itself does not show the refund. So the refunds decide whether the
 * order may be closed in OpenLinker.
 *
 * Only the payment status proves that money moved. A refund case is `ACCEPTED`
 * from the start, so an accepted case without a payment status is a refund that
 * is still running. Asking for another one could pay the buyer twice.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
import type { OrderCancelPreflightAnswer } from '@openlinker/core/orders';

import { VonHalskyUnreadableAnswerException } from '../exceptions/vonhalsky-unreadable-answer.exception';
import {
  VonHalskyClosedOrderStatusValues,
  type VonHalskyOrder,
  type VonHalskyRefund,
} from '../types/vonhalsky-order.types';
import { toVonHalskyMinorUnits } from './vonhalsky-json.policy';

const CLOSED_STATUSES: ReadonlySet<string> = new Set(VonHalskyClosedOrderStatusValues);

export function isClosedVonHalskyOrderStatus(status: string): boolean {
  return CLOSED_STATUSES.has(status);
}

export function decideVonHalskyOrderCancel(
  order: Pick<VonHalskyOrder, 'status' | 'finalPrice'>,
  refunds: readonly VonHalskyRefund[],
): OrderCancelPreflightAnswer {
  if (isClosedVonHalskyOrderStatus(order.status)) {
    return { allowed: true };
  }
  const settled = refunds
    .filter((refund) => refund.paymentStatus === 'REFUNDED')
    .reduce((sum, refund) => sum + readSettledAmount(refund, order.finalPrice.currency), 0);
  if (settled >= toVonHalskyMinorUnits(order.finalPrice.amount)) {
    return { allowed: true };
  }
  const running = refunds.some(
    ({ caseStatus, paymentStatus }) =>
      paymentStatus === 'NEW' || (paymentStatus === null && caseStatus === 'ACCEPTED'),
  );
  return { allowed: false, reason: running ? 'refund-in-progress' : 'refund-required' };
}

/** A settled refund without a usable amount must not read as "refund it first". */
function readSettledAmount(refund: VonHalskyRefund, currency: string): number {
  if (refund.amount === null || refund.amount.currency !== currency) {
    throw new VonHalskyUnreadableAnswerException(`the refund ${refund.id} has no amount in ${currency}`);
  }
  return toVonHalskyMinorUnits(refund.amount.amount);
}
