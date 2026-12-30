/**
 * wFirma Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for wFirma. One capability,
 * `Invoicing`; corrections, KSeF status, documents and bank accounts are
 * sub-capabilities found by type guards on the adapter. wFirma sends to
 * KSeF itself, the same model as inFakt.
 *
 * @module libs/integrations/wfirma/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import { Logger } from '@openlinker/shared/logging';
import { WfirmaAdapterFactory } from './application/wfirma-adapter.factory';
import { WfirmaConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/wfirma-connection-config-shape-validator.adapter';
import { WfirmaConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/wfirma-connection-credentials-shape-validator.adapter';
import { WfirmaConnectionTesterAdapter } from './infrastructure/adapters/wfirma-connection-tester.adapter';
import { WfirmaRetryClassifierAdapter } from './infrastructure/adapters/wfirma-retry-classifier.adapter';

/** No `defaultRateLimit`: a shared SaaS that does not publish its limits (#1810). */
export const wfirmaAdapterManifest: AdapterMetadata = {
  adapterKey: 'wfirma.api2.v1',
  platformType: 'wfirma',
  supportedCapabilities: ['Invoicing'],
  displayName: 'wFirma',
  version: '1.0.0',
  isDefault: true,
};

const BRAND = 'wFirma';

export function createWfirmaPlugin(): AdapterPlugin {
  const { adapterKey } = wfirmaAdapterManifest;
  const factory = new WfirmaAdapterFactory();
  return {
    manifest: wfirmaAdapterManifest,

    register(host: HostServices): void {
      host.connectionConfigShapeValidatorRegistry.register(
        adapterKey,
        new WfirmaConnectionConfigShapeValidatorAdapter(BRAND)
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        adapterKey,
        new WfirmaConnectionCredentialsShapeValidatorAdapter(BRAND)
      );
      host.retryClassifierRegistry.register(adapterKey, new WfirmaRetryClassifierAdapter());
      host.connectionTesterRegistry.register(
        adapterKey,
        new WfirmaConnectionTesterAdapter(factory, host.http)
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
