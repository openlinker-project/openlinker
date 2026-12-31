/**
 * PrestaShop Plugin Descriptor (#593)
 *
 * Framework-neutral `AdapterPlugin` describing the PrestaShop WebService v1
 * integration. Holds the manifest, the side-registrations the host wires
 * into its registries at boot (connection tester, webhook provisioner),
 * and the per-connection `createCapabilityAdapter` factory.
 *
 * Plugin-specific cross-package deps (`PrestashopCustomerProvisioner`,
 * `PrestashopAddressProvisioner`, `CustomerProjectionRepositoryPort`,
 * `IMappingConfigService`, `WebhookSecretProviderPort`,
 * `PrestashopWebhookProvisioningAdapter`) are passed via the factory
 * constructor — they're NOT part of the curated `HostServices` bag, by
 * design (#593 §1 non-goals).
 *
 * Consumed by `PrestashopIntegrationModule.onModuleInit` — the descriptor
 * is built inline at boot from the module's `@Inject`'d fields and then
 * registered against the host registries. See
 * `docs/plans/implementation-plan-adapter-plugin-contract.md` § 3.4 for
 * the canonical recipe.
 *
 * @module libs/integrations/prestashop/src
 */
import type { ConfigService } from '@nestjs/config';
import { dispatchCapability, type AdapterPlugin, type HostServices } from '@openlinker/plugin-sdk';
import type { AdapterMetadata } from '@openlinker/core/integrations';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type { WebhookSecretProviderPort } from '@openlinker/core/integrations';
import type { CustomerProjectionRepositoryPort } from '@openlinker/core/customers';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import { PrestashopAdapterFactory } from './application/prestashop-adapter.factory';
import { PrestashopConnectionTesterAdapter } from './infrastructure/adapters/prestashop-connection-tester.adapter';
import { PrestashopConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/prestashop-connection-config-shape-validator.adapter';
import { PrestashopWebhookEventTranslatorAdapter } from './infrastructure/adapters/prestashop-webhook-event-translator.adapter';
import { PrestashopRetryClassifierAdapter } from './infrastructure/adapters/prestashop-retry-classifier.adapter';
import { PrestashopConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/prestashop-connection-credentials-shape-validator.adapter';
import { buildPrestashopSchedulerTasks } from './infrastructure/scheduler/prestashop-scheduler-tasks';
import type { PrestashopCustomerProvisioner } from './infrastructure/provisioners/prestashop-customer-provisioner';
import type { PrestashopAddressProvisioner } from './infrastructure/provisioners/prestashop-address-provisioner';
import type { PrestashopWebhookProvisioningAdapter } from './infrastructure/adapters/prestashop-webhook-provisioning.adapter';

export interface CreatePrestashopPluginDeps {
  readonly customerProvisioner: PrestashopCustomerProvisioner;
  readonly addressProvisioner: PrestashopAddressProvisioner;
  readonly customerProjectionRepository: CustomerProjectionRepositoryPort;
  readonly mappingConfigService: IMappingConfigService;
  readonly webhookSecretProvider: WebhookSecretProviderPort;
  readonly webhookProvisioningAdapter: PrestashopWebhookProvisioningAdapter;
  /**
   * NestJS ConfigService — used to build scheduler tasks
   * (`buildPrestashopSchedulerTasks`, #834). When absent (unit-test
   * bootstraps), the plugin skips scheduler-task registration.
   */
  readonly configService?: ConfigService;
}

/**
 * Static plugin manifest (#575).
 *
 * Exported as a top-level `const` so consumers can read manifest fields
 * without instantiating the full plugin. The runtime path
 * (`createPrestashopPlugin(deps).manifest`) returns this same reference, so
 * there's no drift between static and runtime views.
 */
export const prestashopAdapterManifest: AdapterMetadata = {
  adapterKey: 'prestashop.webservice.v1',
  // The shop can restock a return handled in its own admin (#4624).
  restocksOnSourceReturn: true,
  platformType: 'prestashop',
  supportedCapabilities: [
    'ProductMaster',
    'InventoryMaster',
    'OrderSource',
    'OrderProcessorManager',
    'ProductPublisher',
    'CategoryProvisioner',
    // Advertised-without-dispatch (#4624): merchandise returns via module 1.12.0.
    'ReturnSourceReader',
  ],
  // The shop filters orders by date, so a start date is honourable (OrderFeedDateBootstrap, #4228).
  orderSyncStartModes: ['now', 'from', 'all'],
  // The order source reads refunds (RefundSourceReader); the read costs a call per paid-order sync, so it is opt-in (#4767).
  refundObservationDefault: 'off',
  // Orders can be read by placement date window, in either direction (OrderWindowReader, #4228).
  orderWindowImport: true,
  displayName: 'PrestaShop WebService v1',
  version: '1.0.0',
  isDefault: true,
  // Conservative resolution-time fallback for a connection with no
  // explicit config.rateLimit (#1810/#1772) — a shared-hosting PrestaShop
  // VPS is the platform this issue's reporter hit an abuse block on.
  // Placeholder values pending the reporter's actual abuse-notice text
  // (see #1810's own open question); never written into stored config.
  defaultRateLimit: { requestsPerMinute: 60, maxConcurrent: 4 },
};

/**
 * Short brand label used as the `pluginName` argument when this plugin's
 * adapters raise domain exceptions (`InvalidConnectionConfigException`,
 * `InvalidCredentialsShapeException`). `manifest.displayName` reads as
 * "PrestaShop WebService v1" which is too long for an error prefix; this
 * constant keeps the user-facing label co-located with the manifest so a
 * rebrand touches one line, not every adapter.
 */
const PRESTASHOP_BRAND = 'PrestaShop';

export function createPrestashopPlugin(deps: CreatePrestashopPluginDeps): AdapterPlugin {
  // One factory for the lifetime of the plugin, not one per capability
  // resolution (#2592).
  //
  // The factory's resolver fields (shop currency, features, product tax rate,
  // order currency) each carry a per-connection cache and each says in its own
  // docblock that it is a "process-singleton" so the cache survives the adapter
  // instances the master sweep builds per product. Constructing the factory
  // inside `createCapabilityAdapter` discarded every one of those caches on the
  // next job, so the code described a lifetime it did not have: measured, the
  // shop's default currency was re-read on EVERY child job, two requests each
  // (`GET /api/configurations` + `GET /api/currencies/<id>`), which was 2 of
  // 7.96 requests per SKU on a catalogue sweep and 2 of 3.00 on an inventory
  // sweep.
  //
  // Hoisting is safe because the factory holds no per-connection state: its
  // constructor takes only connection-independent collaborators, and the
  // connection is a parameter of `createAdapters`, not a field.
  //
  // Every one of those caches is now process-lifetime, so each entry has to be
  // safe to serve to a later job, and the TTLs on them are real for the first
  // time. Two things follow, both handled where the caches live rather than
  // here. The factory drops a connection's caches when the shop identity in its
  // config changes, so repointing a connection at another shop does not keep
  // serving the old shop's answers under the same key - see
  // `PrestashopAdapterFactory.dropCachesOnShopIdentityChange`. And the tax-rate
  // cache, the one whose key space grows with SKU count, sweeps expired entries
  // under a cap, because a sweep never reads an entry again and so never evicts
  // one.
  const factory = new PrestashopAdapterFactory(
    deps.customerProvisioner,
    deps.addressProvisioner,
    deps.customerProjectionRepository,
    deps.mappingConfigService,
    deps.webhookSecretProvider,
  );

  return {
    manifest: prestashopAdapterManifest,

    register(host: HostServices): void {
      host.connectionTesterRegistry.register(
        'prestashop.webservice.v1',
        new PrestashopConnectionTesterAdapter(host.http, prestashopAdapterManifest.defaultRateLimit),
      );
      // Webhook provisioner — replaces direct injection of the PS-specific
      // service in `apps/api`'s ConnectionController (#583). The controller
      // resolves provisioners by adapterKey via the registry.
      host.webhookProvisioningRegistry.register(
        'prestashop.webservice.v1',
        deps.webhookProvisioningAdapter,
      );
      // Inbound webhook-event translator (ADR-015 / #903) — decodes PS
      // order/stock/product events into neutral CanonicalInboundEvents.
      host.webhookEventTranslatorRegistry.register(
        'prestashop.webservice.v1',
        new PrestashopWebhookEventTranslatorAdapter(),
      );
      // Retry classification (#581 / #2052) — the package registered none
      // before, so a PrestaShop tax-configuration error was retried five times
      // with backoff before an operator saw it.
      host.retryClassifierRegistry.register(
        'prestashop.webservice.v1',
        new PrestashopRetryClassifierAdapter(),
      );
      host.connectionConfigShapeValidatorRegistry.register(
        'prestashop.webservice.v1',
        new PrestashopConnectionConfigShapeValidatorAdapter(PRESTASHOP_BRAND),
      );
      host.connectionCredentialsShapeValidatorRegistry.register(
        'prestashop.webservice.v1',
        new PrestashopConnectionCredentialsShapeValidatorAdapter(PRESTASHOP_BRAND),
      );
      if (deps.configService) {
        for (const task of buildPrestashopSchedulerTasks(deps.configService)) {
          host.schedulerTaskRegistry.register(task);
        }
      } else {
        // Unit-test bootstrap (no ConfigService). Production wiring always
        // passes one; if a runtime path ever lands here, the scheduler
        // task simply doesn't fire and the operator sees the gap via
        // missing cursor advancement. This log line makes the gap
        // greppable when triaging "why isn't branch-1 status-sync running?"
        host.logger(`${PRESTASHOP_BRAND}IntegrationModule`).debug(
          'Skipping scheduler-task registration: no ConfigService provided to createPrestashopPlugin (expected in unit-test bootstraps only).',
        );
      }
    },

    async createCapabilityAdapter<T>(
      connection: Connection,
      capability: string,
      host: HostServices,
    ): Promise<T> {
      const adapters = await factory.createAdapters(
        connection,
        host.identifierMapping,
        host.credentialsResolver,
        host.http.forConnection(connection, prestashopAdapterManifest.defaultRateLimit),
        // #2369: backs adjustInventory's idempotency window. `HostServices.cache`
        // is optional, so an unwired host degrades to 'unsupported' rather than
        // claiming a dedupe that did not happen.
        host.cache,
      );

      return dispatchCapability<T>(
        capability,
        {
          ProductMaster: () => adapters.productMaster,
          InventoryMaster: () => adapters.inventoryMaster,
          OrderSource: () => adapters.orderSource,
          // Null guard preserved — OrderProcessorManager is conditionally
          // wired up by the factory (depends on customer provisioner +
          // customer projection repository). A configured-but-missing
          // OPM is a deeper error than "capability not supported" — keep
          // the bespoke message.
          OrderProcessorManager: () => {
            if (!adapters.orderProcessorManager) {
              throw new Error(
                'OrderProcessorManager adapter is not available. ' +
                  'Customer provisioner and customer projection repository are required for order processing.',
              );
            }
            return adapters.orderProcessorManager;
          },
          // ProductPublisher and CategoryProvisioner are both implemented by
          // PrestashopProductPublisherAdapter. CategoryProvisioner needs its
          // own dispatch entry because IntegrationsService.getCapabilityAdapter
          // looks up by capability string — dispatchCapability would throw
          // "adapter does not support capability: CategoryProvisioner" without it.
          ProductPublisher: () => adapters.productPublisher,
          CategoryProvisioner: () => adapters.productPublisher,
        },
        PRESTASHOP_BRAND,
      );
    },
  };
}
