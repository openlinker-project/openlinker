/**
 * Order Activity
 *
 * How busy one account is, for the connections page (ADR-093).
 *
 * @module libs/core/src/orders/domain/types
 */
export interface OrderActivity {
  /** Placed since midnight in the time zone asked for. */
  readonly today: number;
  readonly lastOrderAt: Date;
}
