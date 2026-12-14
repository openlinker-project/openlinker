/**
 * Pickup Scheduler Capability (#831)
 *
 * Optional sub-capability of `ShippingProviderManagerPort`: the adapter can
 * book a courier visit for a batch of its parcels and read the booking back.
 * Guard-only, like every shipping sub-capability: narrow the dispatched
 * adapter with `isPickupScheduler`, never resolve it by name.
 *
 * A carrier "no" throws `ShippingProviderRejectionException`. An answer that
 * is still pending returns `status: 'requested'`; the worker re-reads it.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */
import type { ShippingProviderManagerPort } from '../shipping-provider-manager.port';
import type {
  BookPickupInput,
  PickupBookingSnapshot,
  PickupProviderRef,
} from '../../types/courier-pickup.types';

export interface PickupScheduler {
  bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot>;
  getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot>;
}

export function isPickupScheduler(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupScheduler {
  return typeof (adapter as Partial<PickupScheduler>).bookPickup === 'function';
}
