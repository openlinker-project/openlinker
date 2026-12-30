/**
 * InPost Von Halsky Refund Payments
 *
 * The payment behind a refund that InPost already accepted: its state, and one
 * more try after InPost declined it.
 *
 * InPost accepts a refund first and pays it later. The payment can be declined,
 * for example when the seller's InPost balance is too low. Then only
 * `POST /refunds/{id}/payments/retry` helps. The refund of a whole order has no
 * such try, so it is reported as not retryable.
 *
 * The retry moves money. InPost has no idempotency key, so the call is sent once
 * and is marked as not repeatable.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import {
  RefundPaymentRetryRefusedError,
  type SourceRefundPayment,
  type SourceRefundPaymentQuery,
  type SourceRefundPaymentState,
} from '@openlinker/core/orders';

import { parseVonHalskyClaimId } from '../../domain/policies/vonhalsky-claim-id.policy';
import { describeVonHalskyWriteRefusal } from '../../domain/policies/vonhalsky-write-refusal.policy';
import type { VonHalskyRefundPaymentStatus } from '../../domain/types/vonhalsky-order.types';
import { vonHalskyOrganizationPath, type IVonHalskyHttpClient } from '../http/vonhalsky-http-client.interface';
import type { VonHalskyClaimReader } from './vonhalsky-claim-reader';
import type { VonHalskyRefundReader } from './vonhalsky-refund-reader';
import type { VonHalskyReturnReader } from './vonhalsky-return-reader';

/** `PARTIALLY_REFUNDED` still waits for the rest. */
const PAYMENT_STATES: Readonly<Record<VonHalskyRefundPaymentStatus, SourceRefundPaymentState>> = {
  NEW: 'pending',
  PARTIALLY_REFUNDED: 'pending',
  REFUNDED: 'refunded',
  DECLINED: 'declined',
};

export async function readVonHalskyRefundPayment(
  query: SourceRefundPaymentQuery,
  returns: VonHalskyReturnReader,
  claims: VonHalskyClaimReader,
  refunds: VonHalskyRefundReader,
): Promise<SourceRefundPayment | null> {
  const fromReturn = query.externalReturnId !== null;
  const refundId = await findRefundId(query, returns, claims);
  if (refundId === null) {
    return null;
  }
  const refund = await refunds.readRefund(refundId);
  return {
    providerRefundId: refund.id,
    state: refund.paymentStatus === null ? 'pending' : PAYMENT_STATES[refund.paymentStatus],
    changedAt: refund.updatedAt === null ? null : new Date(refund.updatedAt),
    declineReason: refund.declineReason,
    retryable: fromReturn,
  };
}

async function findRefundId(
  { externalReturnId, providerRefundId }: SourceRefundPaymentQuery,
  returns: VonHalskyReturnReader,
  claims: VonHalskyClaimReader,
): Promise<string | null> {
  if (externalReturnId === null) {
    return providerRefundId;
  }
  const claim = parseVonHalskyClaimId(externalReturnId);
  return claim === null
    ? (await returns.readReturn(externalReturnId)).refundId
    : (await claims.readClaim(claim)).refundId;
}

export async function retryVonHalskyRefundPayment(
  organizationId: string,
  client: IVonHalskyHttpClient,
  refundId: string,
): Promise<void> {
  try {
    await client.post(
      vonHalskyOrganizationPath(
        organizationId,
        `/refunds/${encodeURIComponent(refundId)}/payments/retry`,
        'v2',
      ),
      undefined,
      { idempotent: false },
    );
  } catch (error) {
    const refusal = describeVonHalskyWriteRefusal(error);
    throw refusal === null ? error : new RefundPaymentRetryRefusedError(refundId, refusal);
  }
}
