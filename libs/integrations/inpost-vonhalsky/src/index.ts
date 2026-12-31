/**
 * @openlinker/integrations-inpost-vonhalsky - Public Barrel
 *
 * InPost Von Halsky (InPost Buy) marketplace plugin. The host composes
 * `VonHalskyIntegrationModule`.
 *
 * @module libs/integrations/inpost-vonhalsky/src
 */
export { VONHALSKY_ADAPTER_KEY, VONHALSKY_PLATFORM_TYPE } from './vonhalsky.constants';

export { VonHalskyEnvironmentValues } from './domain/types/vonhalsky-config.types';
export type {
  VonHalskyConnectionConfig,
  VonHalskyEnvironment,
} from './domain/types/vonhalsky-config.types';
export type { VonHalskyCredentials } from './domain/types/vonhalsky-credentials.types';

export { VonHalskyAmbiguousWriteException } from './domain/exceptions/vonhalsky-ambiguous-write.exception';
export { VonHalskyApiException } from './domain/exceptions/vonhalsky-api.exception';
export { VonHalskyAuthenticationException } from './domain/exceptions/vonhalsky-authentication.exception';
export { VonHalskyConfigException } from './domain/exceptions/vonhalsky-config.exception';
export { VonHalskyMissingScopeException } from './domain/exceptions/vonhalsky-missing-scope.exception';
export { VonHalskyNetworkException } from './domain/exceptions/vonhalsky-network.exception';
export { VonHalskyOfferWriteRefusedException } from './domain/exceptions/vonhalsky-offer-write-refused.exception';
export { VonHalskyOrganizationAccessException } from './domain/exceptions/vonhalsky-organization-access.exception';
export { VonHalskyUnreadableAnswerException } from './domain/exceptions/vonhalsky-unreadable-answer.exception';

export { createVonHalskyPlugin, vonHalskyAdapterManifest } from './vonhalsky-plugin';
export { VonHalskyIntegrationModule } from './vonhalsky-integration.module';
