/**
 * Order Refund Feed Service Interface (#4695)
 *
 * @module application/interfaces
 */
export const RefundFeedSkipReasonValues = ['observation-off', 'unsupported', 'locked'] as const;
export type RefundFeedSkipReason = (typeof RefundFeedSkipReasonValues)[number];

export interface RefundFeedPollResult {
  skipped: RefundFeedSkipReason | null;
  /** Refunds that the source reported. */
  reported: number;
  /** Order syncs that were enqueued. A repeat of a known refund counts here too. */
  enqueued: number;
  /** Refunds of orders that OpenLinker does not have. They are left out. */
  unknownOrders: number;
}

export interface IOrderRefundFeedService {
  /**
   * Reads which orders the source refunded since the last poll, and starts an
   * order sync for each. The order sync then records the refund
   * (`IOrderRefundObservationService`). Does nothing while that observation is
   * off.
   */
  pollSourceRefunds(connectionId: string, cursorKey: string): Promise<RefundFeedPollResult>;
}
