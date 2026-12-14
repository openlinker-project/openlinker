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
}

export function isPickupCanceller(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupCanceller {
  return typeof (adapter as Partial<PickupCanceller>).cancelPickup === 'function';
}
