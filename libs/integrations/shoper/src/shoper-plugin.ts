/**
 * Shoper Plugin Descriptor
 *
 * Framework-neutral `AdapterPlugin` for the Shoper REST API integration.
 * Registers the adapter, a connection tester, the config + credentials shape
 * validators and the auth-failure classifier (#3639), plus the read side of
 * `ProductMaster` (#3675). Each further capability enters
 * `supportedCapabilities` together with the adapter that delivers it (the Erli
 * #980 rule), in its own task of the Shoper milestone (#3640-#3644); until
 * then asking for one fails with the SDK's uniform "does not support" error.
 *
 * Outbound pacing: `defaultRateLimit` is `SHOPER_DEFAULT_RATE_LIMIT`, calibrated
 * against the measured per-shop limit (see that constant). Every
 * `host.http.forConnection` call site passes it - the capability adapters, the
 * connection tester and the webhook provisioner - so no path issues unpaced
 * traffic before the first capability call has set the default. Every call
 * site also passes the SHOP's bucket key (`resolveShoperRateLimitBucketKey`),
 * because Shoper's limit is per shop, not per token: two connections to one
 * shop pace against one bucket (ADR-038 § Amendment). The manifest carries the
 * same function so the host's status read shows that shared bucket.
 *
 * A `429` / `503` that still reaches a job is deferred penalty-free
 * (`ShoperRetryClassifierAdapter.getRetryDeferral`): Shoper's 429 carries no
 * `Retry-After`, so the delay is ours (60 s throttle, 300 s unavailable).
 *
 * Not declared, and for a stated reason:
 *   - Sales documents (invoice / receipt) - confirmed absent from Shoper's API
 *     (SPIKE-3638), a deliberate scope boundary, not a gap.
 *
 * @module libs/integrations/shoper/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';

import {
  SHOPER_ADAPTER_KEY,
  SHOPER_BRAND,
  SHOPER_DEFAULT_RATE_LIMIT,
  SHOPER_PLATFORM_TYPE,
} from './shoper.constants';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import type { ShoperCustomerProvisioner } from './infrastructure/provisioners/shoper-customer.provisioner';
import { ShoperAdapterFactory, type ShoperAdapters } from './application/shoper-adapter.factory';
import { ShoperInboundWebhookDecoderAdapter } from './infrastructure/adapters/shoper-inbound-webhook-decoder.adapter';
import { ShoperWebhookEventTranslatorAdapter } from './infrastructure/adapters/shoper-webhook-event-translator.adapter';
import { buildShoperSchedulerTasks } from './infrastructure/scheduler/shoper-scheduler-tasks';
import { resolveShoperRateLimitBucketKey } from './domain/policies/shoper-rate-limit-bucket.policy';
import { ShoperRetryClassifierAdapter } from './infrastructure/adapters/shoper-retry-classifier.adapter';
import { ShoperAuthFailureClassifierAdapter } from './infrastructure/adapters/shoper-auth-failure-classifier.adapter';
import { ShoperConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/shoper-connection-config-shape-validator.adapter';
import { ShoperConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/shoper-connection-credentials-shape-validator.adapter';
import { ShoperConnectionTesterAdapter } from './infrastructure/adapters/shoper-connection-tester.adapter';

/**
 * Static plugin manifest (#575). Exported as a top-level `const` so host
 * tooling can read it without instantiating the plugin;
 * `createShoperPlugin().manifest` returns this same reference.
 */
export const shoperAdapterManifest: AdapterMetadata = {
  adapterKey: SHOPER_ADAPTER_KEY,
  // The shop can restock a return handled in its own admin (#4624).
  restocksOnSourceReturn: true,
  platformType: SHOPER_PLATFORM_TYPE,
  // A capability name enters this list together with the adapter that delivers it.
  supportedCapabilities: [
    'ProductMaster',
    'InventoryMaster',
    'ProductPublisher',
    'CategoryProvisioner',
    'OrderProcessorManager',
    'OrderSource',
    // Advertised-without-dispatch sub-capabilities of the publisher: declared
    // here only for host/FE discovery (the publish pickers read this list) and
    // resolved by narrowing the dispatched `ProductPublisher` adapter with their
    // `is*` guard, never via `getCapabilityAdapter`. Hence no dispatch entries.
    // Shop category browse (#1834): feeds the destination taxonomy projection.
    'ShopCategoryBrowser',
    // Shop publication status read (#1845): backs the `shop.product.statusSync` reconcile.
    'ShopProductStatusReader',
    // Shop attribute read (#1835): backs the publish edit flow's attribute picker.
    'ShopAttributeReader',
    // Shop visibility write (#3962): takes a product deleted at the master off sale.
    'ShopProductVisibilityWriter',
  ],
  // `ProductPublisher` is opt-in as well: it WRITES products to the shop, so a
  // connection that exists only as a catalogue master must not become a publish
  // destination until an operator enables it.
  // `CategoryProvisioner` is the same class, and a first-class capability name
  // (as on WooCommerce): it creates categories in the shop, which a
  // catalogue-only connection must never do. Note that the publish builder
  // narrows the dispatched `ProductPublisher` adapter, so it is `ProductPublisher`
  // that actually gates provisioning on the publish path today.
  // `OrderSource` is likewise opt-in: ingesting a shop's orders is polling load
  // against a request budget the shop shares with every other integration, and a
  // connection that exists only as a catalogue master must not start doing it.
  // `OrderProcessorManager` is supported but NOT on by default. Without this, a
  // connection created with no explicit capability list gets every capability
  // in the manifest, and `OrderSyncService` fans each ingested order out to every
  // active `OrderProcessorManager` connection - so a Shoper shop meant only as a
  // catalogue / stock master would start receiving orders. An operator who wants
  // Shoper as an order destination enables it explicitly (#3350 mechanism).
  defaultEnabledCapabilities: ['ProductMaster', 'InventoryMaster'],
  // Order sync start (#4265): the adapter can seed at the head, at a date, and import a range.
  orderSyncStartModes: ['now', 'from', 'all'],
  // The publisher writes the stock and the visibility only on a record it creates
  // when `keepShopState` is set (#4731), so the shop can follow the catalogue (#4710).
  acceptsCatalogueStream: true,
  carrierChoice: true,
  orderWindowImport: true,
  defaultRateLimit: SHOPER_DEFAULT_RATE_LIMIT,
  // Shoper's limit is per shop, so connections to one shop share one bucket.
  resolveRateLimitBucketKey: resolveShoperRateLimitBucketKey,
  displayName: 'Shoper REST API',
  version: '1.0.0',
  isDefault: true,
};

/** Nest-provided collaborators the plugin cannot get from the `HostServices` bag. */
export interface ShoperPluginDeps {
  readonly customerProvisioner: ShoperCustomerProvisioner;
  readonly mappingConfigService: IMappingConfigService;
}

export function createShoperPlugin(deps?: ShoperPluginDeps): AdapterPlugin {
  // One factory for the plugin's lifetime. It holds no state: the connection,
  // its credentials and the HTTP client are all parameters of `createAdapters`.
  const factory = new ShoperAdapterFactory();

  return {
    manifest: shoperAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperConnectionTesterAdapter(host.http, SHOPER_DEFAULT_RATE_LIMIT),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperConnectionConfigShapeValidatorAdapter(SHOPER_BRAND),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperConnectionCredentialsShapeValidatorAdapter(SHOPER_BRAND),
      );
      host.authFailureClassifierRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperAuthFailureClassifierAdapter(),
      );
      host.retryClassifierRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperRetryClassifierAdapter(),
      );
      // Inbound webhooks (#3644). The decoder is keyed by PLATFORM TYPE (the
      // `:provider` segment of the delivery route) and authenticates both the
      // token in the delivery URL (a one-way derivative of the webhook secret)
      // and Shoper's `x-webhook-sha1` signature (keyed by the secret). The
      // translator is keyed by adapter key. The PROVISIONER is registered
      // by `ShoperIntegrationModule`: it needs `ConnectionPort` and
      // `IWebhookSecretService`, which the `HostServices` bag does not carry.
      host.inboundWebhookDecoderRegistry.register(
        shoperAdapterManifest.platformType,
        new ShoperInboundWebhookDecoderAdapter(),
      );
      host.webhookEventTranslatorRegistry.register(
        SHOPER_ADAPTER_KEY,
        new ShoperWebhookEventTranslatorAdapter(),
      );
      // Orders-poll backstop for a lost webhook (#3644, #904) and the
      // published-product status reconcile (#1845).
      for (const task of buildShoperSchedulerTasks()) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      // Dispatch FIRST, build lazily: an unsupported capability must fail with
      // the SDK's uniform "does not support" error before any credential is
      // decrypted, and a bad connection config must not mask that error.
      const build = async (): Promise<ShoperAdapters> =>
        factory.createAdapters(
          connection,
          host.identifierMapping,
          host.credentialsResolver,
          // Connection-bound outbound transport (#1810), paced against the
          // SHOP's shared bucket: the manifest default is the per-shop budget
          // and `config.rateLimit` can only tighten it (ADR-038 § Amendment).
          host.http.forConnection(connection, shoperAdapterManifest.defaultRateLimit, {
            bucketKey: resolveShoperRateLimitBucketKey(connection),
          }),
          host.cache,
          deps?.customerProvisioner,
          deps?.mappingConfigService,
        );
      try {
        return dispatchCapability<Promise<T>>(
          capability,
          {
            ProductMaster: async () => (await build()).productMaster,
            InventoryMaster: async () => (await build()).inventoryMaster,
            ProductPublisher: async () => (await build()).productPublisher,
            // The same instance: CategoryProvisioner is a sub-capability of the
            // publisher, narrowed at the call site via `isCategoryProvisioner`, and
            // the registry refuses a declared name that has no dispatch entry.
            CategoryProvisioner: async () => (await build()).productPublisher,
            OrderSource: async () => (await build()).orderSource,
            OrderProcessorManager: async () => {
              const { orderProcessor } = await build();
              if (orderProcessor === null) {
                throw new Error(
                  `${SHOPER_BRAND} OrderProcessorManager needs its customer provisioner - ` +
                    'resolve this capability through ShoperIntegrationModule, not a bare createShoperPlugin().',
                );
              }
              return orderProcessor;
            },
          },
          SHOPER_BRAND,
        );
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
