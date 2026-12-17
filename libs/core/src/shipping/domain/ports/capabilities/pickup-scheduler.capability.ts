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
  PickupAddress,
  PickupBookingSnapshot,
  PickupContactFields,
  PickupProviderRef,
} from '../../types/courier-pickup.types';

export interface PickupScheduler {
  bookPickup(input: BookPickupInput): Promise<PickupBookingSnapshot>;
  getPickupStatus(input: { ref: PickupProviderRef }): Promise<PickupBookingSnapshot>;
  /**
   * The address the courier comes to, from the connection's own settings, so
   * the operator sees it before booking (#831). Null when the settings lack it;
   * an adapter that does not answer shows no address.
   */
  pickupAddress?(): PickupAddress | null;
  /** Which of a phone and a note this carrier passes to its courier (#831). Absent: neither. */
  pickupContactFields?(): PickupContactFields;
}

/** The contact fields an adapter takes, probed rather than trusted (ADR-046). */
export function pickupContactFieldsOf(adapter: ShippingProviderManagerPort): PickupContactFields {
  if (!isPickupScheduler(adapter) || typeof adapter.pickupContactFields !== 'function') {
    return { phone: false, note: false };
  }
  return adapter.pickupContactFields();
}

/** The pickup address an adapter declares, probed rather than trusted (ADR-046). */
export function pickupAddressOf(adapter: ShippingProviderManagerPort): PickupAddress | null {
  if (!isPickupScheduler(adapter) || typeof adapter.pickupAddress !== 'function') return null;
  return adapter.pickupAddress();
}

export function isPickupScheduler(
  adapter: ShippingProviderManagerPort,
): adapter is ShippingProviderManagerPort & PickupScheduler {
  return typeof (adapter as Partial<PickupScheduler>).bookPickup === 'function';
}
