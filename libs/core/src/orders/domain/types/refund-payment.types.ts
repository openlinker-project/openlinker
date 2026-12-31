/**
 * Refund Payment Types (#4695)
 *
 * The payment behind a refund that the source already accepted. Some sources
 * accept a refund first and pay it later, and that payment can be declined.
 *
 * @module domain/types
 * @see docs/architecture/adrs/056-refund-and-fiscal-authority-never-leave-ol.md
 */

export const SourceRefundPaymentStateValues = ['pending', 'refunded', 'declined'] as const;
export type SourceRefundPaymentState = (typeof SourceRefundPaymentStateValues)[number];

/** Which refund is meant. The source's own ids only. */
export interface SourceRefundPaymentQuery {
  /** The source's return, or `null` for a return that was recorded in OpenLinker. */
  externalReturnId: string | null;
  externalOrderId: string | null;
  /** The refund that the source named when OpenLinker sent it, when OpenLinker sent it. */
  providerRefundId: string | null;
}

export interface SourceRefundPayment {
  providerRefundId: string;
  state: SourceRefundPaymentState;
  /** The source's own instant of the last change, or `null`. Never OL's clock. */
  changedAt: Date | null;
  /** The source's own code for a declined payment. */
  declineReason: string | null;
  /** The source can try this payment again. */
  retryable: boolean;
}
