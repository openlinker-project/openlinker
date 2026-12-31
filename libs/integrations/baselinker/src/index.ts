/**
 * @openlinker/integrations-baselinker - Public Barrel
 *
 * Base (formerly BaseLinker) catalogue adapter. The HTTP client and the wire types
 * are deliberately not exported.
 *
 * @module libs/integrations/baselinker/src
 */

export { createBaselinkerPlugin, baselinkerAdapterManifest } from './baselinker-plugin';
export { BaselinkerIntegrationModule } from './baselinker-integration.module';
export { BASELINKER_PLATFORM_TYPE } from './baselinker.constants';
export { BASELINKER_CATALOGUE_READER_TOKEN } from './baselinker.tokens';
export { BaselinkerApiError } from './domain/exceptions/baselinker-api.error';
export type {
  BaselinkerCatalogueOption,
  BaselinkerPriceGroupOption,
  BaselinkerWarehouseOption,
  IBaselinkerCatalogueReader,
} from './domain/types/baselinker-catalogue.types';
export type { BaselinkerConnectionConfig } from './domain/types/baselinker-config.types';
export type { BaselinkerCredentials } from './domain/types/baselinker-credentials.types';
