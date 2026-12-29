/**
 * dhlPlugin smoke tests
 *
 * Pins the DHL plugin's static surface: identity, the guided setup route and
 * the carrier-only platform contributions.
 *
 * @module plugins/dhl
 */
import { describe, expect, it } from 'vitest';

import { plugins } from '../index';
import { dhlPlugin } from './index';

describe('dhlPlugin', () => {
  it('should declare the dhl id and platformType', () => {
    expect(dhlPlugin.id).toBe('dhl');
    expect(dhlPlugin.platformType).toBe('dhl');
  });

  it('should be registered in the plugin list', () => {
    expect(plugins).toContain(dhlPlugin);
  });

  it('should contribute the guided setup route and card', () => {
    const paths = (dhlPlugin.build?.routes ?? []).map((route) => route.path);
    expect(paths).toContain('connections/new/dhl');
    expect(dhlPlugin.platform?.setupCard?.to).toBe('/connections/new/dhl');
    expect(dhlPlugin.platform?.displayName).toBe('DHL Parcel Polska');
  });

  it('should contribute config editing, credentials and shipment details', () => {
    expect(dhlPlugin.platform?.StructuredConfigSection).toBeDefined();
    expect(dhlPlugin.platform?.connectionConfig).toBeDefined();
    expect(dhlPlugin.platform?.CredentialsPanel).toBeDefined();
    expect(dhlPlugin.platform?.shipmentDetailsSection).toBeDefined();
    expect(dhlPlugin.platform?.ConnectionActions).toBeDefined();
  });

  it('should contribute no marketplace slots', () => {
    expect(dhlPlugin.build?.apiNamespaces).toBeUndefined();
    expect(dhlPlugin.platform?.supportsListingEdit).toBeUndefined();
    expect(dhlPlugin.platform?.pickupPointResolvesAsync).toBeUndefined();
  });
});
