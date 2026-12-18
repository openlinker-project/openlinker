/**
 * Unmatched Line Acceptance (#4461)
 *
 * An operator's decision to process ONE order line that matches no catalogue
 * product, the per-order counterpart of the connection-wide orders-only mode
 * (#4280, `catalogueMode: 'none'`). While a row exists for a line, ingestion
 * accepts that line as an unmatched one (`unmatched:<connection>:<offer>`
 * product id) instead of holding the order as `awaiting_mapping`.
 *
 * `taxRate` is the operator's rate code and is set only when the channel
 * reported none for the line; `null` means "use the channel's rate".
 *
 * @module libs/core/src/orders/domain/types
 */

export interface UnmatchedLineAcceptance {
  readonly internalOrderId: string;
  /** The order line id (`IncomingOrderItem.id`). */
  readonly lineId: string;
  /** Operator rate code (`23`, `8`, `zw`, ...); `null` = the channel's rate is used. */
  readonly taxRate: string | null;
  readonly acceptedByUserId: string | null;
  readonly acceptedAt: Date;
}

/** One order line that resolves to no catalogue product (`missing_mapping`). */
export interface UnmatchedOrderLine {
  readonly lineId: string;
  readonly name: string | null;
  readonly sku: string | null;
  readonly quantity: number;
  /** The channel's offer id, when the line references an offer. */
  readonly externalOfferId: string | null;
  /** The rate code the channel reported for the line, if any. */
  readonly channelTaxRate: string | null;
}
