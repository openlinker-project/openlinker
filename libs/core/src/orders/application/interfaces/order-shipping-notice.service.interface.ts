/**
 * Order Shipping Notice Service interface (#4384)
 *
 * Remembers, per connection, what each one answered when OpenLinker told it an
 * order shipped. Display state only (see `shipping-notice.types.ts`): it is not
 * a claim and not a retry gate. Every method is best effort and never throws,
 * so recording can never change a relay result or a relay claim.
 *
 * @module libs/core/src/orders/application/interfaces
 */
import type { ShippingNoticeEntry } from '../../domain/types/shipping-notice.types';
import type { OrderLifecycleRelayTargetResult } from './order-lifecycle-relay.service.interface';

export interface IOrderShippingNoticeService {
  /** The relay is about to write to these connections: show "sending". */
  markPending(internalOrderId: string, connectionIds: readonly string[]): Promise<void>;

  /**
   * Store what each target answered. `withoutTracking` marks the `ok` entries
   * of a notice that carried no tracking number (#4465).
   */
  recordResults(
    internalOrderId: string,
    targets: readonly OrderLifecycleRelayTargetResult[],
    options?: { withoutTracking?: boolean }
  ): Promise<void>;

  /** Every participant failed transiently and the relay claim was released: the sweep will retry. */
  markRetrying(internalOrderId: string, connectionIds: readonly string[]): Promise<void>;

  /**
   * Store what a channel that links parcels by itself shows for the order
   * (#4692). Wins over whatever a relay wrote for the connection.
   */
  recordParcelLink(
    internalOrderId: string,
    connectionId: string,
    entry: ShippingNoticeEntry
  ): Promise<void>;
}
