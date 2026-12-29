/**
 * Order Cancel Preflight Capability
 *
 * Optional sub-capability of `OrderSourcePort`: the channel has a rule about
 * when the SELLER may cancel an order, and the adapter can answer it. Core asks
 * before it changes anything, because a cancel voids the bought label first and
 * a void cannot be undone.
 *
 * It answers "may this order be cancelled in OpenLinker now?". It cancels
 * nothing: a channel that also has a cancel call declares `OrderStatusWriteback`
 * for that. The capability exists for a channel with NO cancel call, where core
 * would otherwise read "nobody can refuse" as "the channel agrees".
 *
 * Contract:
 * - Answer from the channel's current state, never from a cached or stored one.
 * - THROW when the channel cannot be asked or its answer is unreadable. Core
 *   then refuses the cancel and changes nothing.
 * - `refund-in-progress` is not `refund-required`: an operator told to refund an
 *   order whose refund is still being paid could pay the buyer twice.
 *
 * **Advertised-without-dispatch**: the manifest MUST list
 * {@link ORDER_CANCEL_PREFLIGHT_CAPABILITY} in `supportedCapabilities`. Core
 * reads that declaration first, so a connection that cannot build its adapter
 * (disabled, lost credentials) is still known to have a rule, and a channel
 * without one costs no adapter. The method itself is reached by narrowing the
 * dispatched `OrderSource` adapter with {@link isOrderCancelPreflight}, never by
 * name through the registry.
 *
 * @module libs/core/src/orders/domain/ports/capabilities
 * @see {@link IOrderCancelPreflightService} for the caller
 */
import type { OrderCancelPreflightAnswer } from '../../types/order-cancel-preflight.types';

/** The name an adapter manifest lists in `supportedCapabilities`. */
export const ORDER_CANCEL_PREFLIGHT_CAPABILITY = 'OrderCancelPreflight';

export interface OrderCancelPreflight {
  checkOrderCancel(input: { externalOrderId: string }): Promise<OrderCancelPreflightAnswer>;
}

export function isOrderCancelPreflight<T extends object>(
  adapter: T
): adapter is T & OrderCancelPreflight {
  return typeof (adapter as Partial<OrderCancelPreflight>).checkOrderCancel === 'function';
}
