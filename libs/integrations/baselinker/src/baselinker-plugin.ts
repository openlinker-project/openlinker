/**
 * Base (BaseLinker) Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` that reads a product catalogue from Base.
 * `ProductMaster` and the opt-in `InventoryMaster` (stock) are read only; no orders
 * are synced. The host's own `master.product.*` and `master.inventory.*` tasks drive
 * the sync, so the plugin registers no scheduler task.
 *
 * @module libs/integrations/baselinker/src
 */
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';

import {
  createBaselinkerInventoryMaster,
  createBaselinkerProductMaster,
  type BaselinkerAdapterDeps,
} from './application/baselinker-adapter.factory';
import {
  BASELINKER_ADAPTER_KEY,
  BASELINKER_BRAND,
  BASELINKER_DEFAULT_RATE_LIMIT,
  BASELINKER_PLATFORM_TYPE,
} from './baselinker.constants';
import { BaselinkerAuthFailureClassifierAdapter } from './infrastructure/adapters/baselinker-auth-failure-classifier.adapter';
import { BaselinkerConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/baselinker-connection-config-shape-validator.adapter';
import { BaselinkerConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/baselinker-connection-credentials-shape-validator.adapter';
import { BaselinkerConnectionTesterAdapter } from './infrastructure/adapters/baselinker-connection-tester.adapter';
import { BaselinkerRetryClassifierAdapter } from './infrastructure/adapters/baselinker-retry-classifier.adapter';

/**
 * Static manifest (#575); `createBaselinkerPlugin().manifest` is this same reference.
 * `InventoryMaster` is advertised and not enabled by default: a connection follows
 * Base stock only after the operator turns it on, and existing connections keep the
 * capabilities they were created with.
 */
export const baselinkerAdapterManifest: AdapterMetadata = {
  adapterKey: BASELINKER_ADAPTER_KEY,
  platformType: BASELINKER_PLATFORM_TYPE,
  supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
  defaultEnabledCapabilities: ['ProductMaster'],
  defaultRateLimit: BASELINKER_DEFAULT_RATE_LIMIT,
  displayName: BASELINKER_BRAND,
  version: '1.0.0',
  isDefault: true,
};

export function createBaselinkerPlugin(): AdapterPlugin {
  return {
    manifest: baselinkerAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        BASELINKER_ADAPTER_KEY,
        new BaselinkerConnectionTesterAdapter(host.http),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        BASELINKER_ADAPTER_KEY,
        new BaselinkerConnectionConfigShapeValidatorAdapter(),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        BASELINKER_ADAPTER_KEY,
        new BaselinkerConnectionCredentialsShapeValidatorAdapter(),
      );
      host.authFailureClassifierRegistry.register(
        BASELINKER_ADAPTER_KEY,
        new BaselinkerAuthFailureClassifierAdapter(),
      );
      host.retryClassifierRegistry.register(
        BASELINKER_ADAPTER_KEY,
        new BaselinkerRetryClassifierAdapter(),
      );
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      const deps = (): BaselinkerAdapterDeps => ({
        identifierMapping: host.identifierMapping,
        credentialsResolver: host.credentialsResolver,
        fetchImpl: host.http.forConnection(connection, BASELINKER_DEFAULT_RATE_LIMIT),
        cache: host.cache,
      });
      return dispatchCapability<Promise<T>>(
        capability,
        {
          ProductMaster: () => createBaselinkerProductMaster(connection, deps()),
          InventoryMaster: () => createBaselinkerInventoryMaster(connection, deps()),
        },
        BASELINKER_BRAND,
      );
    },
  };
}
