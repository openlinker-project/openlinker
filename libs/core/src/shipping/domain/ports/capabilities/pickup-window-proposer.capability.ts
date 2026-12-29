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
  /**
   * Optional: whether, for this carrier, a day with no window can still be
   * booked for the day alone, the carrier setting the hour (InPost on Allegro,
   * Furgonetka). Absent or false means no window = no pickup that day (DHL, DPD).
   * Probed, not trusted: an adapter compiled before this member reads as false.
   */
  acceptsDayOnlyPickup?(carrier: string | null): boolean;
}

/** Whether the adapter takes a day-only booking for this carrier. */
export function acceptsDayOnlyPickup(adapter: PickupWindowProposer, carrier: string | null): boolean {
  return typeof adapter.acceptsDayOnlyPickup === 'function' && adapter.acceptsDayOnlyPickup(carrier) === true;
}

export function isPickupWindowProposer(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupWindowProposer {
  return typeof (adapter as Partial<PickupWindowProposer>).listPickupWindows === 'function';
}
