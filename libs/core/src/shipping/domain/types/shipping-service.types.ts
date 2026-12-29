/**
 * Shipping Service Types
 *
 * One entry of a shipping-provider connection's service catalog (#4497). A
 * broker connection (e.g. Furgonetka) resells many carrier services - DPD
 * courier, InPost locker, ORLEN point - and a routing rule names the one an
 * order should ship with by `id`. Own-contract carriers expose no catalog.
 *
 * @module libs/core/src/shipping/domain/types
 */

import type { ShippingMethod } from './shipping-method.types';

export interface ShippingServiceOption {
  /** Provider-side service id; opaque to core, sent back as
   * `GenerateLabelCommand.providerServiceId`. */
  id: string;
  /** Operator-facing service name, as the provider names it. */
  name: string;
  /** Canonical kebab-case carrier the service ships with (`'dpd'`, `'inpost'`),
   * or null when the provider does not say. */
  carrier: string | null;
  /** The shipping methods this service can fulfil. */
  methods: ShippingMethod[];
}
