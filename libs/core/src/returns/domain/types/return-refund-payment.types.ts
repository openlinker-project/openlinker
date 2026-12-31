/**
 * Return Refund Payment Types (#4695)
 *
 * What OpenLinker itself knows about the payment of a return's refund. The state
 * of the payment is not here: it is the source's, and it is read when needed.
 *
 * @module libs/core/src/returns/domain/types
 */
export interface ReturnRefundPaymentTrace {
  /** The source's id of the refund that OpenLinker sent for this return. */
  providerRefundId: string | null;
  /** The decline that was retried last: the refund and the instant of the decline. */
  retriedDeclineRef: string | null;
  retriedAt: Date | null;
}

export interface RefundPaymentRetryClaim {
  declineRef: string;
  at: Date;
  /** The claim is refused when another retry was sent after this instant. */
  notSince: Date;
}
