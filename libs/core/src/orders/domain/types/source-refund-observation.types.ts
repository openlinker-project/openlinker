/**
 * Source Refund Observation
 *
 * The neutral shape of a payment refund a source channel reports about an
 * order it sold. It is an OBSERVATION of money that already moved on the
 * channel; OpenLinker never moves it (ADR-056).
 *
 * @module domain/types
 */

export interface SourceRefundObservation {
  /** The channel's own refund id. The idempotency key is derived from it. */
  externalRefundId: string;
  /** Decimal string (e.g. "317.22"), the refund's total value as the channel states it. */
  amount: string;
  /** ISO 4217, 3-letter. */
  currency: string;
  /** The channel's own instant, or null when it reports none (never OL's clock). */
  occurredAt: Date | null;
  /**
   * The order lines the refund covers, by the source's own line id, when the
   * channel says (#4624 E2). Lets a return be settled by order line, never by
   * amount alone. Absent: the channel did not say, so no return is settled.
   *
   * `quantity` is the positive number of units refunded on that line, when the
   * channel states one. Absent means the channel named the line without units,
   * which settles at most one return line for it (see `settleChannelRefunds`).
   */
  lines?: ReadonlyArray<{ sourceOrderLineId: string; quantity?: number }>;
}
