/**
 * Pickup Canceller Capability (#831)
 *
 * Optional: the carrier lets a booked courier visit be called off (InPost
 * while the order is still `new`). Allegro has no such endpoint, so the UI
 * says the visit cannot be cancelled from OpenLinker.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */
import type { ShippingProviderManagerPort } from '../shipping-provider-manager.port';
import type { PickupProviderRef } from '../../types/courier-pickup.types';

export interface PickupCanceller {
  cancelPickup(input: { ref: PickupProviderRef }): Promise<void>;
  /**
   * Optional, probed: whether a booking the carrier already confirmed can still
   * be called off. Furgonetka and InPost only drop an order still waiting in
   * their queue; once it is confirmed the courier is called off with the
   * carrier itself. Absent means yes.
   */
  cancelsConfirmedPickup?(): boolean;
}

export function isPickupCanceller(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupCanceller {
  return typeof (adapter as Partial<PickupCanceller>).cancelPickup === 'function';
}

/** Whether a confirmed booking can be called off through this adapter. */
export function cancelsConfirmedPickup(adapter: ShippingProviderManagerPort): boolean {
  if (!isPickupCanceller(adapter)) return false;
  return typeof adapter.cancelsConfirmedPickup === 'function' ? adapter.cancelsConfirmedPickup() : true;
}
