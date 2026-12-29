/**
 * Order Pipeline Summary Types
 *
 * The Start page's "today's orders" strip (#4552): how many orders placed in a
 * window sit at each step from arrival to delivery, plus how many must ship
 * inside the window. One aggregate read, `IOrderRecordService.getOrderPipelineSummary`.
 *
 * The steps are mutually exclusive with a fixed precedence (failed, delivered,
 * shipped, packed, to pack, new), so a figure never counts one order twice.
 * They are NOT a partition: a `source_deleted` order that never shipped is in
 * no step. An order whose fulfillment rollup is `failed` has not shipped, so it
 * stays in new, to pack or packed.
 *
 * @module libs/core/src/orders/domain/types
 */

/** `[from, to)`. Both are instants; the caller passes the operator's local day. */
export interface OrderPipelineSummaryFilters {
  from: Date;
  to: Date;
}

export interface OrderPipelineSummary {
  /** Ready to process, not on the pack bench, not packed, not shipped. */
  new: number;
  /** On the pack bench (a live work whose box is not shut), not packed, not shipped. */
  toPack: number;
  /** `packedAt` set, not shipped yet. */
  packed: number;
  /** Fulfillment rollup `dispatched`. */
  shipped: number;
  /** Fulfillment rollup `delivered`. */
  delivered: number;
  /** `recordStatus = 'awaiting_mapping'` - the orders the failed-orders page lists. */
  failed: number;
  /**
   * Not shipped, ship-by deadline inside `[from, to)`, whatever the placement
   * date - an order placed yesterday that must leave today counts.
   */
  dueToday: number;
}
