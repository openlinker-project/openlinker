/**
 * InPost Von Halsky Refund Mapper
 *
 * Reads a refund, from the list or by its id, and turns a settled refund into
 * core's observation. A payment status that this plugin does not know throws: a cancel
 * decision depends on it, and a guess could make the seller pay the buyer twice.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/mappers
 */
import type { SourceRefundObservation } from '@openlinker/core/orders';

import { VonHalskyUnreadableAnswerException } from '../../domain/exceptions/vonhalsky-unreadable-answer.exception';
import {
  readJsonInstant,
  readJsonMoney,
  readJsonObject,
  readJsonText,
} from '../../domain/policies/vonhalsky-json.policy';
import {
  VonHalskyRefundPaymentStatusValues,
  type VonHalskyRefund,
  type VonHalskyRefundDetail,
  type VonHalskyRefundPaymentStatus,
} from '../../domain/types/vonhalsky-order.types';

export function readVonHalskyRefund(answer: unknown): VonHalskyRefund {
  const source = readJsonObject(answer);
  const id = readJsonText(source?.id);
  if (id === null) {
    throw new VonHalskyUnreadableAnswerException('a refund has no id');
  }
  // It could belong to another order, and counting it could allow a wrong cancel.
  const orderId =
    readJsonText(source?.orderId) ?? readJsonText(readJsonObject(source?.order)?.orderId);
  if (orderId === null) {
    throw new VonHalskyUnreadableAnswerException(`the refund ${id} has no order id`);
  }
  return {
    id,
    orderId,
    caseStatus: readJsonText(source?.status),
    paymentStatus: readPaymentStatus(id, source?.refundPaymentStatus),
    amount: readJsonMoney(source?.refundAmount),
    submittedAt: readJsonInstant(source?.dateSubmitted),
    updatedAt: readJsonInstant(source?.updatedAt),
  };
}

export function readVonHalskyRefundDetail(answer: unknown): VonHalskyRefundDetail {
  return {
    ...readVonHalskyRefund(answer),
    declineReason: readJsonText(readJsonObject(answer)?.paymentDeclinedReason),
  };
}

/** InPost documents null as a value: no payment was started. */
function readPaymentStatus(id: string, value: unknown): VonHalskyRefundPaymentStatus | null {
  if (value === null || value === undefined) {
    return null;
  }
  const known = VonHalskyRefundPaymentStatusValues.find((status) => status === value);
  if (known === undefined) {
    throw new VonHalskyUnreadableAnswerException(`the refund ${id} has an unknown payment status`);
  }
  return known;
}

/** Null for a refund that moved no money yet, or whose amount InPost did not state. */
export function toVonHalskyRefundObservation(
  refund: VonHalskyRefund,
): SourceRefundObservation | null {
  if (refund.paymentStatus !== 'REFUNDED' || refund.amount === null) {
    return null;
  }
  const occurredAt = refund.updatedAt ?? refund.submittedAt;
  return {
    externalRefundId: refund.id,
    amount: refund.amount.amount.toFixed(2),
    currency: refund.amount.currency,
    occurredAt: occurredAt === null ? null : new Date(occurredAt),
  };
}
