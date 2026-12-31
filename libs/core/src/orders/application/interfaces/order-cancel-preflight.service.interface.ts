/**
 * Order Cancel Preflight Service Interface
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { OrderCancelPreflightVerdict } from '../../domain/types/order-cancel-preflight.types';

export interface OrderCancelPreflightInput {
  readonly internalOrderId: string;
  readonly sourceConnectionId: string;
}

export interface IOrderCancelPreflightService {
  /**
   * Ask the order's source whether the seller may cancel the order now.
   *
   * Writes nothing. A source that declares no rule is `allowed` without a call
   * to the channel. A source that declares one and cannot be asked is `unknown`,
   * or `not-ready` when its connection must be fixed first, never `allowed`. Bounded by `ORDER_CANCEL_PREFLIGHT_BUDGET_MS`.
   */
  check(input: OrderCancelPreflightInput): Promise<OrderCancelPreflightVerdict>;
}
