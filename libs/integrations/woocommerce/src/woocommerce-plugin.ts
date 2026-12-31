/**
 * WooCommerce Plugin Descriptor (#593)
 *
 * Framework-neutral `AdapterPlugin` describing the WooCommerce REST API v3
 * integration. Holds the static manifest, the side-registrations the host
 * wires into its registries at boot (connection tester, config shape
 * validator, credentials shape validator), and the per-connection
 * `createCapabilityAdapter` factory.
 *
 * WooCommerce needs no plugin-specific NestJS providers (no repository, no
 * token-refresh service), so the host wires it via `createNestAdapterModule`
 * — see `woocommerce-integration.module.ts`.
 *
 * @module libs/integrations/woocommerce/src
 */
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { CustomerProjectionRepositoryPort } from '@openlinker/core/customers';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import type { WooCommerceCustomerProvisioner } from './infrastructure/provisioners/woocommerce-customer-provisioner';
import type { WooCommerceAddressProvisioner } from './infrastructure/provisioners/woocommerce-address-provisioner';
import { WooCommerceConnectionTesterAdapter } from './infrastructure/adapters/woocommerce-connection-tester.adapter';
import { WooCommerceConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/woocommerce-connection-config-shape-validator.adapter';
import { WooCommerceConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/woocommerce-connection-credentials-shape-validator.adapter';
import { WooCommerceHttpClient } from './infrastructure/http/woocommerce-http-client';
import { WooCommerceProductMapper } from './infrastructure/mappers/woocommerce-product.mapper';
import { WooCommerceProductMasterAdapter } from './infrastructure/adapters/product-master/woocommerce-product-master.adapter';
import { WooCommerceOrderProcessorAdapter } from './infrastructure/adapters/order-processor/woocommerce-order-processor.adapter';
import { WooCommerceConfigException } from './domain/exceptions/woocommerce-config.exception';
import type { WooCommerceCredentials } from './domain/types/woocommerce-credentials.types';
import type { WooCommerceConnectionConfig } from './domain/types/woocommerce-config.types';
import { WooCommerceInventoryMasterAdapter } from './infrastructure/adapters/inventory-master/woocommerce-inventory-master.adapter';
import {
  WooCommerceOrderSourceAdapter,
  WooCommerceRefundingOrderSourceAdapter,
} from './infrastructure/adapters/woocommerce-order-source.adapter';
import { WooCommerceProductPublisherAdapter } from './infrastructure/adapters/product-publisher/woocommerce-product-publisher.adapter';
import { WooCommerceOfferManagerAdapter } from './infrastructure/adapters/offer-manager/woocommerce-offer-manager.adapter';
import { WooCommerceAuthFailureClassifierAdapter } from './infrastructure/adapters/woocommerce-auth-failure-classifier.adapter';
import { WooCommerceRetryClassifierAdapter } from './infrastructure/adapters/woocommerce-retry-classifier.adapter';
import { WooCommerceWebhookEventTranslatorAdapter } from './infrastructure/adapters/woocommerce-webhook-event-translator.adapter';
import { WooCommerceInboundWebhookDecoderAdapter } from './infrastructure/adapters/woocommerce-inbound-webhook-decoder.adapter';
import { buildWooCommerceSchedulerTasks } from './infrastructure/scheduler/woocommerce-scheduler-tasks';

/**
 * Static plugin manifest (#575).
 *
 * Exported as a top-level `const` so host-side tooling (manifest-diff CLIs,
 * capability-matrix dashboards, compatibility checks at boot) can read
 * `adapterKey` / `supportedCapabilities` / `version` without instantiating
 * the plugin. `createWooCommercePlugin().manifest` returns this same
 * reference, so static and runtime views can't drift.
 */
export const woocommerceAdapterManifest: AdapterMetadata = {
  adapterKey: 'woocommerce.restapi.v3',
  // The shop can restock a return handled in its own admin (#4624).
  restocksOnSourceReturn: true,
  // Read by any role: the returns UI words its refund button by it (#4624 E2).
  publicConfigKeys: ['refundsEnabled'],
  platformType: 'woocommerce',
  supportedCapabilities: [
    'ProductMaster',
    'InventoryMaster',
    'OrderProcessorManager',
    'OrderSource',
    'ProductPublisher',
    'CategoryProvisioner',
    // Shop-side category browse (#1834). Advertised-without-dispatch: declared
    // here for host/FE discovery, resolved by narrowing the dispatched
    // ProductPublisher adapter with `isShopCategoryBrowser` (never via
    // getCapabilityAdapter('ShopCategoryBrowser')). Backs the publish edit
    // flow's destination-category picker.
    'ShopCategoryBrowser',
    // Shop-side global attribute read (#1835). Advertised-without-dispatch:
    // declared here for host/FE discovery, resolved by narrowing the dispatched
    // ProductPublisher adapter with `isShopAttributeReader` (never via
    // getCapabilityAdapter('ShopAttributeReader')). Backs the publish edit flow's
    // structured attribute picker (global attribute + terms; custom free-text
    // fallback).
    'ShopAttributeReader',
    // Shop-side publication status read (#1845). Advertised-without-dispatch:
    // declared here for host/FE discovery, resolved by narrowing the dispatched
    // ProductPublisher adapter with `isShopProductStatusReader` (never via
    // getCapabilityAdapter('ShopProductStatusReader')). Backs the steady-state
    // `ShopStatusSyncService` reconcile scheduler.
    'ShopProductStatusReader',
    // Shop-side visibility write (#3962). Advertised-without-dispatch: resolved
    // by narrowing the dispatched ProductPublisher adapter with
    // `isShopProductVisibilityWriter`. Takes a product deleted at the master
    // off sale (draft) instead of relying on a stock write.
    'ShopProductVisibilityWriter',
    // Inventory write-back to published products (#1498). Quantity-only —
    // WooCommerce is a destination shop, not a marketplace: no OfferCreator /
    // OfferLister sub-capabilities, so offer-creation flows (gated on
    // OfferCreator) never surface WC. Defaults OFF on new connections when
    // InventoryMaster is also in the manifest set (ConnectionService excludes
    // it), and is mutually exclusive with InventoryMaster per connection —
    // the inventory master must never be a write-back target.
    'OfferManager',
  ],
  // WooCommerce filters orders by modified-after, so a start date is honourable (OrderFeedDateBootstrap, #4228).
  orderSyncStartModes: ['now', 'from', 'all'],
  // The order source reads refunds (RefundSourceReader); the read costs a call per paid-order sync, so it is opt-in (#4767).
  refundObservationDefault: 'off',
  displayName: 'WooCommerce REST API v3',
  version: '1.0.0',
  isDefault: true,
  // A WC product variation has no `categories` field in the REST API (#1924)
  // - category is structurally parent-only, not a policy choice. Also the
  // locked default any undeclared adapter resolves to.
  variantGrouping: 'parent-child',
  // #1810 Phase 5 (#1970): WooCommerceHttpClient now goes through
  // `HttpTransportFactoryPort`, so this default is real — mirrors
  // PrestaShop's conservative merchant-hosted default (the same "no
  // documented req/min cap" home.pl scenario applies to any self-hosted
  // WooCommerce install).
  defaultRateLimit: { requestsPerMinute: 60, maxConcurrent: 4 },
};

/** Short brand label for domain-exception prefixes (manifest.displayName is too long). */
const WOOCOMMERCE_BRAND = 'WooCommerce';

/**
 * Plugin-specific cross-package deps for the WooCommerce descriptor (#1552).
 * The customer + address provisioners and the customer-projection repository
 * are NOT part of the curated `HostServices` bag (they need `SyncLockPort` and
 * `CustomerProjectionRepositoryPort`), so they're injected via the companion
 * NestJS module (`WooCommerceIntegrationModule`) and passed through here — the
 * same pattern PrestaShop uses for its provisioners.
 *
 * Optional so the static / unit-test path (`createWooCommercePlugin()`) keeps
 * working; the OrderProcessorManager capability throws a descriptive error when
 * they're absent.
 */
export interface CreateWooCommercePluginDeps {
  readonly customerProvisioner: WooCommerceCustomerProvisioner;
  readonly addressProvisioner: WooCommerceAddressProvisioner;
  readonly customerProjectionRepository: CustomerProjectionRepositoryPort;
  /**
   * Resolves an operator-configured carrier mapping for `createOrder`'s
   * shipping line (#3471). Optional so the static / unit-test path
   * (`createWooCommercePlugin()`) keeps working; when absent, carrier
   * resolution falls back to the pre-#3471 hardcoded `flat_rate` default.
   */
  readonly mappingConfigService?: IMappingConfigService;
}

export function createWooCommercePlugin(deps?: CreateWooCommercePluginDeps): AdapterPlugin {
  return {
    manifest: woocommerceAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceConnectionTesterAdapter(host.http, woocommerceAdapterManifest.defaultRateLimit),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceConnectionConfigShapeValidatorAdapter(WOOCOMMERCE_BRAND),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceConnectionCredentialsShapeValidatorAdapter(WOOCOMMERCE_BRAND),
      );
      host.authFailureClassifierRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceAuthFailureClassifierAdapter(),
      );
      host.retryClassifierRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceRetryClassifierAdapter(),
      );
      // Inbound webhook decoder (ADR-021 / #1563), provider-keyed by
      // platformType: authenticates the base64 HMAC-SHA256 `X-WC-Webhook-Signature`
      // against the connection's rotated secret and decodes the order body, so
      // real WooCommerce deliveries are no longer dropped by the host's
      // fail-closed OL-HMAC default decoder. WC sends no signed timestamp, so
      // the decoder omits it and the host skips the replay-window check.
      host.inboundWebhookDecoderRegistry.register(
        woocommerceAdapterManifest.platformType,
        new WooCommerceInboundWebhookDecoderAdapter(),
      );
      // Inbound webhook-event translator (ADR-015 / #1548) — decodes WC order
      // webhook events into neutral CanonicalInboundEvents. The webhook
      // PROVISIONER is registered by `WooCommerceWebhookProvisioningModule`
      // (it needs NestJS-injected ConnectionPort + IWebhookSecretService, which
      // are not in the HostServices bag).
      host.webhookEventTranslatorRegistry.register(
        woocommerceAdapterManifest.adapterKey,
        new WooCommerceWebhookEventTranslatorAdapter(),
      );
      for (const task of buildWooCommerceSchedulerTasks()) {
        host.schedulerTaskRegistry.register(task);
      }
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      if (!connection.credentialsRef) {
        return Promise.reject(
          new WooCommerceConfigException(
            `Connection ${connection.id} is missing credentialsRef — save credentials before using this capability.`,
            connection.id,
          ),
        );
      }
      // NEVER log credentials — contains consumerKey + consumerSecret
      const credentials = await host.credentialsResolver.get<WooCommerceCredentials>(
        connection.credentialsRef,
      );
      const config = (connection.config ?? {}) as unknown as WooCommerceConnectionConfig;
      const httpClient = new WooCommerceHttpClient(
        config.siteUrl,
        credentials.consumerKey,
        credentials.consumerSecret,
        host.http.forConnection(connection, woocommerceAdapterManifest.defaultRateLimit),
      );
      const mapper = new WooCommerceProductMapper({});
      try {
        return Promise.resolve(
          dispatchCapability<T>(
            capability,
            {
              ProductMaster: () =>
                new WooCommerceProductMasterAdapter(
                  httpClient,
                  host.identifierMapping,
                  mapper,
                  connection,
                ),
              InventoryMaster: () =>
                new WooCommerceInventoryMasterAdapter(
                  httpClient,
                  host.identifierMapping,
                  connection,
                  host.cache,
                ),
              OrderProcessorManager: () => {
                if (!deps) {
                  throw new Error(
                    `${WOOCOMMERCE_BRAND} OrderProcessorManager requires customer + address ` +
                      `provisioners — resolve this capability through WooCommerceIntegrationModule, ` +
                      `not a bare createWooCommercePlugin().`,
                  );
                }
                return new WooCommerceOrderProcessorAdapter(
                  httpClient,
                  host.identifierMapping,
                  connection,
                  deps.customerProvisioner,
                  deps.addressProvisioner,
                  deps.customerProjectionRepository,
                  deps.mappingConfigService,
                );
              },
              // #4624 E2: refunds go to WooCommerce only on a connection that opted in.
              OrderSource: () =>
                (connection.config as { refundsEnabled?: unknown } | null)?.refundsEnabled === true
                  ? new WooCommerceRefundingOrderSourceAdapter(httpClient, connection)
                  : new WooCommerceOrderSourceAdapter(httpClient, connection),
              // ProductPublisher + CategoryProvisioner are the same instance —
              // CategoryProvisioner is a sub-capability of ShopProductManagerPort,
              // narrowed at the call site via isCategoryProvisioner.
              ProductPublisher: () =>
                new WooCommerceProductPublisherAdapter(httpClient, connection),
              CategoryProvisioner: () =>
                new WooCommerceProductPublisherAdapter(httpClient, connection),
              OfferManager: () =>
                new WooCommerceOfferManagerAdapter(
                  httpClient,
                  connection,
                  host.identifierMapping,
                ),
            },
            WOOCOMMERCE_BRAND,
          ),
        );
      } catch (err) {
        return Promise.reject(err as Error);
      }
    },
  };
}
