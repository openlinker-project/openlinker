/**
 * Drop-off shipping methods (#831)
 *
 * A carrier account may declare that, for some shipping methods, no courier
 * collects the parcel: the seller takes it to a locker or a point themselves
 * (an InPost Paczkomat label is posted with `sending_method = parcel_locker`).
 * Such parcels are handed over without a courier booking and without a
 * protocol, and the courier-pickup screen lists them apart.
 *
 * Optional and probed (the ADR-046 shape): an adapter that declares nothing
 * means "a courier collects every parcel", which is the pre-#831 behaviour.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */
import type { ShippingMethod } from '../../types/shipping-method.types';

export interface DropOffMethodsReader {
  /** The shipping methods whose parcels the seller drops off at a locker or point. */
  dropOffShippingMethods(): readonly ShippingMethod[];
}

/** The adapter's drop-off methods, or none when it declares nothing. */
export function dropOffShippingMethodsOf(adapter: unknown): readonly ShippingMethod[] {
  const reader = adapter as Partial<DropOffMethodsReader> | null;
  return typeof reader?.dropOffShippingMethods === 'function' ? reader.dropOffShippingMethods() : [];
}
