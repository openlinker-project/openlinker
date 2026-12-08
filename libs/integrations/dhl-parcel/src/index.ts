/**
 * @openlinker/integrations-dhl-parcel - Public Barrel
 *
 * DHL Parcel Polska (DHL24 WebAPI v2) shipping adapter plugin. The runtime
 * entry the host composes is `DhlIntegrationModule`; the barrel also exports
 * the static manifest, the config types and the domain exceptions.
 *
 * @module libs/integrations/dhl-parcel/src
 */

// Domain exceptions
export { DhlConfigException } from './domain/exceptions/dhl-config.exception';
export { DhlAmbiguousWriteException } from './domain/exceptions/dhl-ambiguous-write.exception';
export { DhlNetworkException } from './domain/exceptions/dhl-network.exception';
export { DhlUnauthorizedException } from './domain/exceptions/dhl-unauthorized.exception';
export {
  DhlSoapFaultException,
  DhlMissingParameterException,
  DhlShipmentValidationException,
  DhlNotFoundException,
  DhlCourierOrderValidationException,
  DhlNothingToReportException,
} from './domain/exceptions/dhl-soap-fault.exception';

// Config + credentials types
export {
  DhlEnvironmentValues,
  DhlLabelTypeValues,
  DHL_DEFAULT_LABEL_TYPE,
} from './domain/types/dhl-config.types';
export type {
  DhlEnvironment,
  DhlLabelType,
  DhlConnectionConfig,
  DhlSenderContact,
} from './domain/types/dhl-config.types';
export type { DhlCredentials } from './domain/types/dhl-credentials.types';
export { DHL_PARCEL_LIMITS } from './infrastructure/mappers/dhl-shipment.mapper';

// Auth-failure classifier - exported for host-side discovery; the plugin self-registers it.
export { DhlAuthFailureClassifierAdapter } from './infrastructure/adapters/dhl-auth-failure-classifier.adapter';

// Plugin descriptor + host wiring
export { dhlAdapterManifest, createDhlPlugin } from './dhl-plugin';
export { DhlIntegrationModule } from './dhl-integration.module';
