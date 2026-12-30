/**
 * Source Refund Feed Types (#4695)
 *
 * The refunds that a source paid out since the last poll, over all its orders.
 * An entry only says WHICH order to read again. The amount is read from the
 * order's own refunds (`RefundSourceReader`).
 *
 * @module domain/types
 */
export interface SourceRefundFeedItem {
  externalRefundId: string;
  externalOrderId: string;
  /** The source's own instant (ISO 8601), or `null`. */
  occurredAt: string | null;
}

export interface RefundFeedInput {
  /** Opaque and adapter-defined. `null` on the first poll. */
  fromCursor: string | null;
}

export interface RefundFeedOutput {
  items: SourceRefundFeedItem[];
  /** `null` keeps the saved position. */
  nextCursor: string | null;
}
