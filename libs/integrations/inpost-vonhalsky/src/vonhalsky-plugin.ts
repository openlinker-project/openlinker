/**
 * InPost Von Halsky Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for InPost Von Halsky (InPost Buy), the
 * marketplace inside the InPost Mobile app. It registers the connection
 * tester, both shape validators and both error classifiers.
 *
 * The manifest advertises no capability. A name enters it together with the
 * adapter that delivers it.
 *
 * No `defaultRateLimit`: InPost publishes no numbers, and a guessed limit would
 * slow every call for nothing. The transport honours `Retry-After`, and an
 * operator can set `config.rateLimit`.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';

import { VonHalskyAuthFailureClassifierAdapter } from './infrastructure/adapters/vonhalsky-auth-failure-classifier.adapter';
import { VonHalskyConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/vonhalsky-connection-config-shape-validator.adapter';
import { VonHalskyConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/vonhalsky-connection-credentials-shape-validator.adapter';
import { VonHalskyConnectionTesterAdapter } from './infrastructure/adapters/vonhalsky-connection-tester.adapter';
import { VonHalskyRetryClassifierAdapter } from './infrastructure/adapters/vonhalsky-retry-classifier.adapter';
import { VONHALSKY_ADAPTER_KEY, VONHALSKY_BRAND, VONHALSKY_PLATFORM_TYPE } from './vonhalsky.constants';

/** Static plugin manifest (#575); `createVonHalskyPlugin().manifest` is this same reference. */
export const vonHalskyAdapterManifest: AdapterMetadata = {
  adapterKey: VONHALSKY_ADAPTER_KEY,
  platformType: VONHALSKY_PLATFORM_TYPE,
  supportedCapabilities: [],
  displayName: VONHALSKY_BRAND,
  version: '1.0.0',
  isDefault: true,
};

export function createVonHalskyPlugin(): AdapterPlugin {
  return {
    manifest: vonHalskyAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        VONHALSKY_ADAPTER_KEY,
        new VonHalskyConnectionTesterAdapter(host.http),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        VONHALSKY_ADAPTER_KEY,
        new VonHalskyConnectionConfigShapeValidatorAdapter(),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        VONHALSKY_ADAPTER_KEY,
        new VonHalskyConnectionCredentialsShapeValidatorAdapter(),
      );
      host.retryClassifierRegistry.register(
        VONHALSKY_ADAPTER_KEY,
        new VonHalskyRetryClassifierAdapter(),
      );
      host.authFailureClassifierRegistry.register(
        VONHALSKY_ADAPTER_KEY,
        new VonHalskyAuthFailureClassifierAdapter(),
      );
    },

    // `async`, so an unsupported capability rejects instead of throwing.
    // eslint-disable-next-line @typescript-eslint/require-await -- nothing to await until a capability exists
    async createCapabilityAdapter<T>(_connection: Connection, capability: string): Promise<T> {
      return dispatchCapability<T>(capability, {}, VONHALSKY_BRAND);
    },
  };
}
