/**
 * Fakturownia Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for Fakturownia. One capability,
 * `Invoicing`; corrections, KSeF status, documents and bank accounts are
 * sub-capabilities found by type guards on the adapter. Fakturownia sends to
 * KSeF itself, the same model as inFakt.
 *
 * @module libs/integrations/fakturownia/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import { Logger } from '@openlinker/shared/logging';
import { FakturowniaAdapterFactory } from './application/fakturownia-adapter.factory';
import { FakturowniaConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/fakturownia-connection-config-shape-validator.adapter';
import { FakturowniaConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/fakturownia-connection-credentials-shape-validator.adapter';
import { FakturowniaConnectionTesterAdapter } from './infrastructure/adapters/fakturownia-connection-tester.adapter';
import { FakturowniaRetryClassifierAdapter } from './infrastructure/adapters/fakturownia-retry-classifier.adapter';

/** No `defaultRateLimit`: a shared SaaS that publishes no limit (#1810). */
export const fakturowniaAdapterManifest: AdapterMetadata = {
  adapterKey: 'fakturownia.api.v1',
  platformType: 'fakturownia',
  supportedCapabilities: ['Invoicing'],
  displayName: 'Fakturownia',
  version: '1.0.0',
  isDefault: true,
};

const BRAND = 'Fakturownia';

export function createFakturowniaPlugin(): AdapterPlugin {
  const { adapterKey } = fakturowniaAdapterManifest;
  const factory = new FakturowniaAdapterFactory();
  return {
    manifest: fakturowniaAdapterManifest,

    register(host: HostServices): void {
      host.connectionConfigShapeValidatorRegistry.register(
        adapterKey,
        new FakturowniaConnectionConfigShapeValidatorAdapter(BRAND)
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        adapterKey,
        new FakturowniaConnectionCredentialsShapeValidatorAdapter(BRAND)
      );
      host.retryClassifierRegistry.register(adapterKey, new FakturowniaRetryClassifierAdapter());
      host.connectionTesterRegistry.register(
        adapterKey,
        new FakturowniaConnectionTesterAdapter(factory, host.http)
      );
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices
    ): Promise<T> {
      const invoicing = await factory.createInvoicingAdapter(
        connection,
        host.credentialsResolver,
        new Logger(`${BRAND}:${connection.id}`),
        host.http.forConnection(connection)
      );
      return dispatchCapability<T>(capability, { Invoicing: () => invoicing }, BRAND);
    },
  };
}
