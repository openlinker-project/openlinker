/**
 * PrestaShop Integration Library Exports
 *
 * Public API for the PrestaShop WebService v1 adapter. Exports adapters,
 * factory, types, and exceptions for use by the adapter registry and
 * IntegrationsService.
 *
 * @module libs/integrations/prestashop/src
 */

// Factory
export { PrestashopAdapterFactory } from './application/prestashop-adapter.factory';
export { IPrestashopAdapterFactory } from './application/interfaces/prestashop-adapter.factory.interface';

// Plugin descriptor (#593) — replaces the previous `PrestashopAdapterFactoryWrapper`
// shim. The descriptor lives on top of the `@openlinker/plugin-sdk` contract.
// `prestashopAdapterManifest` is the static manifest export (#575) — readable
// without booting Nest or resolving the cross-package deps in
// `CreatePrestashopPluginDeps`.
export {
  createPrestashopPlugin,
  prestashopAdapterManifest,
  type CreatePrestashopPluginDeps,
} from './prestashop-plugin';

// Webhook provisioning (#168 / #583) — implements core's WebhookProvisioningPort
export { PrestashopWebhookProvisioningAdapter } from './infrastructure/adapters/prestashop-webhook-provisioning.adapter';

// Adapters
export { PrestashopProductMasterAdapter } from './infrastructure/adapters/prestashop-product-master.adapter';
export { PrestashopInventoryMasterAdapter } from './infrastructure/adapters/prestashop-inventory-master.adapter';
export { PrestashopOrderSourceAdapter } from './infrastructure/adapters/prestashop-order-source.adapter';

// Types
export * from './domain/types/prestashop-config.types';
export * from './domain/types/prestashop-credentials.types';

// Exceptions
export { PrestashopConfigException } from './domain/exceptions/prestashop-config.exception';
export { PrestashopAuthenticationException } from './domain/exceptions/prestashop-authentication.exception';
export { PrestashopResourceNotFoundException } from './domain/exceptions/prestashop-resource-not-found.exception';
export { PrestashopApiException } from './domain/exceptions/prestashop-api.exception';
export { PrestashopPermissionDeniedException } from './domain/exceptions/prestashop-permission-denied.exception';
export { PrestashopAmbiguousWriteException } from './domain/exceptions/prestashop-ambiguous-write.exception';
export { PrestashopNotSupportedException } from './domain/exceptions/prestashop-not-supported.exception';
export { PrestashopParseException } from './domain/exceptions/prestashop-parse.exception';
export { PrestashopCountryNotFoundException } from './domain/exceptions/prestashop-country-not-found.exception';
export { PrestashopProvisioningException } from './domain/exceptions/prestashop-provisioning.exception';
export { PrestashopInvalidFilterException } from './domain/exceptions/prestashop-invalid-filter.exception';
export { PrestashopTruncatedReadException } from './domain/exceptions/prestashop-truncated-read.exception';
export { PrestashopPackFilterIgnoredException } from './domain/exceptions/prestashop-pack-filter-ignored.exception';
export { PrestashopOrFilterIgnoredException } from './domain/exceptions/prestashop-or-filter-ignored.exception';
// #2052 — raised when a gross→net conversion needs a tax rate the shop's tax
// configuration cannot supply. Exported because it is the input the retry
// classifier keys on (a configuration error must not be retried).
export { PrestashopTaxRateUnknownException } from './domain/exceptions/prestashop-tax-rate-unknown.exception';
// #2139 - raised when the destination currency for an order cannot be
// determined (no source currency, ISO absent from the shop, unusable row id).
// Exported for the same reason as the tax-rate class: the retry classifier keys
// on it, and a shop-configuration gap must not be retried.
export { PrestashopCurrencyUnknownException } from './domain/exceptions/prestashop-currency-unknown.exception';
export { PrestashopOrderStateUnresolvedException } from './domain/exceptions/prestashop-order-state-unresolved.exception';

// Retry classification (#581 / #2052) — registered by the plugin descriptor;
// exported so specs can exercise the real classifier instead of a mock.
export { PrestashopRetryClassifierAdapter } from './infrastructure/adapters/prestashop-retry-classifier.adapter';

// Shape validators (#586 / #587) — exported so the host-side
// `connection.service.spec.ts` can register the real validators in its
// shape-validator registries instead of duplicating the DTO logic in
// mocks. Plugin host modules register via
// `host.connectionConfigShapeValidatorRegistry` /
// `host.connectionCredentialsShapeValidatorRegistry` in `plugin.register(host)`
// and don't need these exports at runtime.
export { PrestashopConnectionConfigShapeValidatorAdapter } from './infrastructure/adapters/prestashop-connection-config-shape-validator.adapter';
export { PrestashopConnectionCredentialsShapeValidatorAdapter } from './infrastructure/adapters/prestashop-connection-credentials-shape-validator.adapter';

// Module
export { PrestashopIntegrationModule } from './prestashop-integration.module';

