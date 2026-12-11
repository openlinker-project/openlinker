/**
 * shoperPlugin smoke tests
 *
 * Asserts the plugin's static surface (identity, the guided setup route, the
 * setup card) and that the live plugin registry includes it. Behavioural
 * coverage lives in `shoper-setup-form.test.tsx`.
 *
 * @module plugins/shoper
 */
import { describe, expect, it } from 'vitest';

import { plugins } from '../index';
import { shoperPlugin } from './index';

describe('shoperPlugin', () => {
  it('has the stable id and matching platformType', () => {
    expect(shoperPlugin.id).toBe('shoper');
    expect(shoperPlugin.platformType).toBe('shoper');
  });

  it('contributes the guided setup route', () => {
    const paths = (shoperPlugin.build?.routes ?? []).map((route) => route.path);
    expect(paths).toContain('connections/new/shoper');
  });

  it('declares the display name and a setup card pointing at the wizard', () => {
    expect(shoperPlugin.platform?.displayName).toBe('Shoper');
    expect(shoperPlugin.platform?.setupCard?.to).toBe('/connections/new/shoper');
  });

  it('contributes the API-token panel and its re-authentication label (#4447)', () => {
    expect(shoperPlugin.platform?.CredentialsPanel).toBeDefined();
    expect(shoperPlugin.platform?.reauthActionLabel).toBe('Paste a new token');
  });

  it('is registered in the live plugin registry', () => {
    expect(plugins).toContain(shoperPlugin);
  });

  it('contributes the shipping-notice status picker (#4465)', () => {
    expect(typeof shoperPlugin.platform?.shippingNoticeEffect).toBe('function');
  });

  it('contributes the order defaults section together with its config contribution', () => {
    expect(shoperPlugin.platform?.StructuredConfigSection).toBeDefined();
    expect(Object.keys(shoperPlugin.platform?.connectionConfig?.schemaShape ?? {}).sort()).toEqual([
      'shoperCancelledStatusId',
      'shoperDispatchedStatusId',
      'shoperInProgressStatusId',
      'shoperParcelShippingId',
      'shoperPaymentId',
      'shoperShippingId',
      'shoperStatusId',
    ]);
  });
});
