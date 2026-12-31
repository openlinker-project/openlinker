/**
 * DHL Parcel Polska Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for DHL24 WebAPI v2: the static manifest,
 * the side registrations (config-shape validator, connection tester,
 * auth-failure classifier, retry classifier, tracking poll) and the per-connection
 * `createCapabilityAdapter` factory. No plugin-specific NestJS providers, so
 * the host wires it through `createNestAdapterModule` (see
 * `dhl-integration.module.ts`).
 *
 * @module libs/integrations/dhl-parcel/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { createDhlShippingAdapter } from './application/dhl-adapter.factory';
import { DhlAuthFailureClassifierAdapter } from './infrastructure/adapters/dhl-auth-failure-classifier.adapter';
import { DhlConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/dhl-connection-config-shape-validator.adapter';
import { DhlRetryClassifierAdapter } from './infrastructure/adapters/dhl-retry-classifier.adapter';
import { DhlConnectionTesterAdapter } from './infrastructure/adapters/dhl-connection-tester.adapter';
import { buildDhlSchedulerTasks } from './infrastructure/scheduler/dhl-scheduler-tasks';

/**
 * Static plugin manifest (#575). `createDhlPlugin().manifest` returns the same
 * reference, so the static and runtime views cannot drift.
 */
export const dhlAdapterManifest: AdapterMetadata = {
  adapterKey: 'dhl.parcel.webapi2.v1',
  platformType: 'dhl',
  supportedCapabilities: ['ShippingProviderManager'],
  displayName: 'DHL Parcel Polska',
  labelCarrier: 'dhl',
  version: '1.0.0',
  isDefault: true,
  // No `defaultRateLimit`, for the DPD reason (#1810 §1): a manifest default is
  // for merchant-hosted platforms, and DHL24 is a national carrier's API with
  // no published limit. An operator may still set `config.rateLimit`.
};

const DHL_BRAND = 'DHL Parcel Polska';

export function createDhlPlugin(): AdapterPlugin {
  return {
    manifest: dhlAdapterManifest,

    register(host: HostServices): void {
      host.connectionConfigShapeValidatorRegistry.register(
        dhlAdapterManifest.adapterKey,
        new DhlConnectionConfigShapeValidatorAdapter(DHL_BRAND),
      );
      // No credentials-shape validator: `{ username, password }` is checked by the factory.
      host.connectionTesterRegistry.register(
        dhlAdapterManifest.adapterKey,
        new DhlConnectionTesterAdapter(host.http),
      );
      // Fault 100 on any job (e.g. the status poll) flips the connection to `needs_reauth`.
      host.authFailureClassifierRegistry.register(
        dhlAdapterManifest.adapterKey,
        new DhlAuthFailureClassifierAdapter(),
      );
      // A lost createShipments must not be re-run by the job runner: that buys a second label.
      host.retryClassifierRegistry.register(
        dhlAdapterManifest.adapterKey,
        new DhlRetryClassifierAdapter(),
      );
      for (const task of buildDhlSchedulerTasks()) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      const adapter = await createDhlShippingAdapter(
        connection,
        host.credentialsResolver,
        host.http.forConnection(connection),
      );
      return dispatchCapability<T>(capability, { ShippingProviderManager: () => adapter }, DHL_BRAND);
    },
  };
}
