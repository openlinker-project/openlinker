/**
 * Return Refund Payment Service Interface (#4695)
 *
 * @module libs/core/src/returns/application/services
 */
export const ReturnRefundPaymentStatusValues = [
  /** The source has no separate refund payment, or the connection cannot be asked. */
  'unsupported',
  /** The source holds no refund for this return. */
  'none',
  /** The source did not answer. Nothing is known about the payment. */
  'unreadable',
  'pending',
  'refunded',
  'declined',
] as const;
export type ReturnRefundPaymentStatus = (typeof ReturnRefundPaymentStatusValues)[number];

export const ReturnRefundPaymentRetryValues = [
  /** An operator may try the payment again. */
  'available',
  /** A retry was sent, and the source did not report a new result yet. */
  'sent',
  'unavailable',
] as const;
export type ReturnRefundPaymentRetry = (typeof ReturnRefundPaymentRetryValues)[number];

export interface ReturnRefundPaymentView {
  status: ReturnRefundPaymentStatus;
  retry: ReturnRefundPaymentRetry;
  providerRefundId: string | null;
  /** The source's own instant. */
  changedAt: Date | null;
  /** The source's own code. */
  declineReason: string | null;
}

export interface IReturnRefundPaymentService {
  /** Asks the source about the payment of this return's refund. Changes nothing. */
  getRefundPayment(returnId: string): Promise<ReturnRefundPaymentView>;

  /**
   * Asks the source to try a declined payment again. **This moves money**, so
   * only an operator's click may start it, never a read, a job or a retry loop.
   *
   * The state is read first, and only `declined` goes on. Each decline is
   * retried at most once, by a claim that is written before the call.
   *
   * @throws ReturnRefundPaymentRetryError
   */
  retryRefundPayment(returnId: string, actorUserId: string): Promise<ReturnRefundPaymentView>;
}
