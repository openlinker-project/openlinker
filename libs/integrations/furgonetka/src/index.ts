/**
 * @openlinker/integrations-furgonetka - Public Barrel
 *
 * Furgonetka.pl shipping broker plugin. The host composes
 * `FurgonetkaIntegrationModule`; the API's OAuth controller reads the
 * constants.
 *
 * @module libs/integrations/furgonetka/src
 */

export {
  FURGONETKA_ADAPTER_KEY,
  FURGONETKA_PLATFORM_TYPE,
  FURGONETKA_BASE_URLS,
  FURGONETKA_MEDIA_TYPE,
} from './furgonetka.constants';

// Domain exceptions
export { FurgonetkaUnauthorizedException } from './domain/exceptions/furgonetka-unauthorized.exception';
export { FurgonetkaCompanyMismatchException } from './domain/exceptions/furgonetka-company-mismatch.exception';
export { FurgonetkaApiException } from './domain/exceptions/furgonetka-api.exception';
export { FurgonetkaRateLimitException } from './domain/exceptions/furgonetka-rate-limit.exception';
export { FurgonetkaNetworkException } from './domain/exceptions/furgonetka-network.exception';
export { FurgonetkaAmbiguousWriteException } from './domain/exceptions/furgonetka-ambiguous-write.exception';
export { FurgonetkaConfigException } from './domain/exceptions/furgonetka-config.exception';

// Config + credentials
export { FurgonetkaEnvironmentValues } from './domain/types/furgonetka-config.types';
export type {
  FurgonetkaEnvironment,
  FurgonetkaConnectionConfig,
  FurgonetkaSenderAddress,
  FurgonetkaDefaultServices,
} from './domain/types/furgonetka-config.types';
export type { FurgonetkaCredentials } from './domain/types/furgonetka-credentials.types';
export type { FurgonetkaApiError } from './domain/types/furgonetka-api.types';
export { parseFurgonetkaConfig } from './domain/policies/furgonetka-config.policy';

// HTTP client
export type {
  IFurgonetkaHttpClient,
  FurgonetkaBinaryResponse,
  FurgonetkaWriteOptions,
} from './infrastructure/http/furgonetka-http-client.interface';
export { FurgonetkaHttpClient } from './infrastructure/http/furgonetka-http-client';
export { FurgonetkaAccessTokenProvider } from './infrastructure/http/furgonetka-access-token.provider';
export { buildFurgonetkaClient } from './infrastructure/http/furgonetka-client.builder';
export type { FurgonetkaClientRuntime, BuiltFurgonetkaClient } from './infrastructure/http/furgonetka-client.builder';

// Shipping capability + tracking webhook
export { FurgonetkaShippingAdapter } from './infrastructure/adapters/furgonetka-shipping.adapter';
export type { FurgonetkaShippingAdapterOptions } from './infrastructure/adapters/furgonetka-shipping.adapter';
export { FurgonetkaInboundWebhookDecoderAdapter } from './infrastructure/adapters/furgonetka-inbound-webhook-decoder.adapter';
export { FurgonetkaWebhookEventTranslatorAdapter } from './infrastructure/adapters/furgonetka-webhook-event-translator.adapter';
export { FurgonetkaWebhookProvisioningAdapter } from './infrastructure/adapters/furgonetka-webhook-provisioning.adapter';
export { buildFurgonetkaSchedulerTasks } from './infrastructure/scheduler/furgonetka-scheduler-tasks';

// Plugin descriptor + host wiring
export { furgonetkaAdapterManifest, createFurgonetkaPlugin } from './furgonetka-plugin';
export type { CreateFurgonetkaPluginDeps } from './furgonetka-plugin';
export { FurgonetkaIntegrationModule } from './furgonetka-integration.module';
