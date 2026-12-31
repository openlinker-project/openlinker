/**
 * InPost Von Halsky Refunding Order Source Adapter
 *
 * The order source of a connection with `refundsThroughInpost: true`. Only this
 * class can move money. Core finds a refund executor by its method, so the
 * ordinary order source must not have it, not even one that refuses.
 *
 * @module libs/integrations/inpost-vonhalsky/src/infrastructure/adapters
 */
import type {
  ExecuteRefundCommand,
  RefundExecutionResult,
  RefundExecutor,
  RefundPaymentRetrier,
} from '@openlinker/core/orders';

import type { PayVonHalskyClaim } from './vonhalsky-claim-decider';
import { createVonHalskyClaimPayer } from './vonhalsky-claim-payer';
import { VonHalskyOrderSourceAdapter } from './vonhalsky-order-source.adapter';
import { VonHalskyRefundExecutor } from './vonhalsky-refund-executor';
import { retryVonHalskyRefundPayment } from './vonhalsky-refund-payments';

export class VonHalskyRefundingOrderSourceAdapter
  extends VonHalskyOrderSourceAdapter
  implements RefundExecutor, RefundPaymentRetrier
{
  protected override readonly payClaim: PayVonHalskyClaim = createVonHalskyClaimPayer(
    this.connectionId,
    this.organizationId,
    this.client,
    this.refunds,
  );

  executeRefund(command: ExecuteRefundCommand): Promise<RefundExecutionResult> {
    return new VonHalskyRefundExecutor(
      this.connectionId,
      this.organizationId,
      this.client,
      this.returns,
      this.refunds,
    ).executeRefund(command);
  }

  retryRefundPayment(input: { providerRefundId: string }): Promise<void> {
    return retryVonHalskyRefundPayment(this.organizationId, this.client, input.providerRefundId);
  }
}
