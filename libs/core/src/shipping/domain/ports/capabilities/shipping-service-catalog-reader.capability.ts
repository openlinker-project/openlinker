/**
 * Shipping Service Catalog Reader Capability
 *
 * Optional sub-capability of `ShippingProviderManagerPort` (#4497): a broker
 * connection lists the carrier services it can buy labels for, so a routing
 * rule can name one (`providerServiceId`). Own-contract carriers ship a single
 * service per method and do not implement it.
 *
 * Advertised-without-dispatch like the other shipping sub-capabilities: it is
 * resolved by narrowing the dispatched `ShippingProviderManager` adapter with
 * the guard below, never via `getCapabilityAdapter(..., 'ShippingServiceCatalogReader')`.
 *
 * @module libs/core/src/shipping/domain/ports/capabilities
 */

import type { ShippingServiceOption } from '../../types/shipping-service.types';

export interface ShippingServiceCatalogReader {
  listShippingServices(): Promise<ShippingServiceOption[]>;
}

export function isShippingServiceCatalogReader(
  adapter: unknown,
): adapter is ShippingServiceCatalogReader {
  return (
    typeof adapter === 'object' &&
    adapter !== null &&
    typeof (adapter as Partial<ShippingServiceCatalogReader>).listShippingServices === 'function'
  );
}
