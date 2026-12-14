/**
 * Pickup Window Proposer Capability (#831)
 *
 * Optional: the carrier offers windows to choose from (Allegro, DHL,
 * Furgonetka). A carrier without it picks the time itself (InPost), and the
 * booking then goes with `window: null`. The adapter returns only windows
 * valid for EVERY given parcel; core never sees per-parcel lists.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */
import type { ShippingProviderManagerPort } from '../shipping-provider-manager.port';
import type { ListPickupWindowsInput, PickupWindow } from '../../types/courier-pickup.types';

export interface PickupWindowProposer {
  listPickupWindows(input: ListPickupWindowsInput): Promise<readonly PickupWindow[]>;
}

export function isPickupWindowProposer(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupWindowProposer {
  return typeof (adapter as Partial<PickupWindowProposer>).listPickupWindows === 'function';
}
