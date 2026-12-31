/**
 * InPost Von Halsky Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for InPost Von Halsky (InPost Buy), the
 * marketplace inside the InPost Mobile app. It registers the connection
 * tester, both shape validators, both error classifiers and the scheduler tasks.
 *
 * A capability name enters the manifest together with the adapter that
 * delivers it. Most parts of `OfferManager` (batch stock, price, status, stock
 * restore, currency) are not in the manifest: core finds them with a type guard
 * on the adapter. A part is in the manifest only when something reads the name
 * before it builds an adapter.
 *
 * No `defaultRateLimit`: InPost publishes no numbers, and a guessed limit would
 * slow every call for nothing. The transport honours `Retry-After`, and an
 * operator can set `config.rateLimit`.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
import { join } from 'node:path';

import type { Connection } from '@openlinker/core/identifier-mapping';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';

import { VonHalskyConfigException } from './domain/exceptions/vonhalsky-config.exception';
import type { VonHalskyPriceWriteRepositoryPort } from './domain/ports/vonhalsky-price-write-repository.port';
import type { VonHalskyStockWriteRepositoryPort } from './domain/ports/vonhalsky-stock-write-repository.port';
import { VonHalskyAuthFailureClassifierAdapter } from './infrastructure/adapters/vonhalsky-auth-failure-classifier.adapter';
import { VonHalskyConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/vonhalsky-connection-config-shape-validator.adapter';
import { VonHalskyConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/vonhalsky-connection-credentials-shape-validator.adapter';
import { VonHalskyConnectionTesterAdapter } from './infrastructure/adapters/vonhalsky-connection-tester.adapter';
import { VonHalskyOfferManagerAdapter } from './infrastructure/adapters/vonhalsky-offer-manager.adapter';
import { VonHalskyOrderSourceAdapter } from './infrastructure/adapters/vonhalsky-order-source.adapter';
import { VonHalskyRetryClassifierAdapter } from './infrastructure/adapters/vonhalsky-retry-classifier.adapter';
import { createVonHalskyTokenStore } from './infrastructure/http/vonhalsky-access-token.provider';
import { buildVonHalskyClient } from './infrastructure/http/vonhalsky-client.builder';
import { buildVonHalskyOrderSchedulerTasks } from './infrastructure/scheduler/vonhalsky-order-scheduler-tasks';
import { buildVonHalskySchedulerTasks } from './infrastructure/scheduler/vonhalsky-scheduler-tasks';
import { VONHALSKY_ADAPTER_KEY, VONHALSKY_BRAND, VONHALSKY_PLATFORM_TYPE } from './vonhalsky.constants';

/** Static plugin manifest (#575); `createVonHalskyPlugin().manifest` is this same reference. */
export const vonHalskyAdapterManifest: AdapterMetadata = {
  adapterKey: VONHALSKY_ADAPTER_KEY,
  platformType: VONHALSKY_PLATFORM_TYPE,
  // `OrderCancelPreflight` is reached through the order source, but core reads its name here first.
  // `OfferPriceBatchUpdater` is narrowed off the offer manager. Core reads its name here before it
  // gathers price changes into one call, so that check builds no adapter (#4764).
  // `OfferEventReader` is narrowed off the offer manager too (#4765). The manual offer sync and the
  // sales space page look for its name.
  supportedCapabilities: [
    'OfferManager',
    'OfferPriceBatchUpdater',
    'OfferEventReader',
    'OrderSource',
    'OrderCancelPreflight',
  ],
  orderSyncStartModes: ['now', 'from', 'all'],
  orderWindowImport: true,
  displayName: VONHALSKY_BRAND,
  version: '1.0.0',
  isDefault: true,
};

export interface VonHalskyPluginDeps {
  /**
   * A getter, because the descriptor exists before the host builds its
   * providers. The host fills it before it registers the plugin.
   */
  readonly stockWrites?: () => VonHalskyStockWriteRepositoryPort | undefined;
  /** The price write table (#4764), filled the same way as `stockWrites`. */
  readonly priceWrites?: () => VonHalskyPriceWriteRepositoryPort | undefined;
}

export function createVonHalskyPlugin(deps: VonHalskyPluginDeps = {}): AdapterPlugin {
  // One store for the plugin's life: an adapter is built again for every job,
  // and without it every job would log in.
  const tokenStore = createVonHalskyTokenStore();

  return {
    manifest: vonHalskyAdapterManifest,

    // Informational. The host runs them from `apps/api/src/plugin-migrations.ts`.
    migrations: [join(__dirname, 'migrations', '**', '*{.ts,.js}')],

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
      for (const task of [...buildVonHalskySchedulerTasks(), ...buildVonHalskyOrderSchedulerTasks()]) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    // `async`, so an unsupported capability rejects instead of throwing. The
    // client is built inside the factory, so that refusal decrypts no key.
    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      return dispatchCapability<Promise<T>>(
        capability,
        {
          OfferManager: async () => {
            const stockWrites = deps.stockWrites?.();
            const priceWrites = deps.priceWrites?.();
            if (stockWrites === undefined || priceWrites === undefined) {
              throw new VonHalskyConfigException(
                'The InPost Von Halsky plugin was built without its stock or price write table',
              );
            }
            const { client, config } = await buildVonHalskyClient(
              connection,
              host.credentialsResolver,
              host.http.forConnection(connection),
              tokenStore,
            );
            return new VonHalskyOfferManagerAdapter(
              connection.id,
              config.organizationId,
              client,
              stockWrites,
              priceWrites,
            );
          },
          OrderSource: async () => {
            const { client, config } = await buildVonHalskyClient(
              connection,
              host.credentialsResolver,
              host.http.forConnection(connection),
              tokenStore,
            );
            return new VonHalskyOrderSourceAdapter(connection.id, config.organizationId, client);
          },
        },
        VONHALSKY_BRAND,
      );
    },
  };
}
