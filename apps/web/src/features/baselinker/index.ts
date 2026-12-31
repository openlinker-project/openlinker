/**
 * Base (BaseLinker) - public surface
 *
 * Public barrel for the Base feature (#4709): the API namespace the plugin
 * registers and the hooks behind its catalogue pickers. The setup wizard and the
 * edit section live in `plugins/baselinker`.
 */
export type {
  BaselinkerApi,
  BaselinkerCatalogue,
  BaselinkerPriceGroup,
  BaselinkerWarehouse,
} from './api/baselinker.api';
export { createBaselinkerApi } from './api/baselinker.api';
export { baselinkerQueryKeys } from './api/baselinker.query-keys';
export { useBaselinkerCataloguesQuery } from './hooks/use-baselinker-catalogues-query';
export { useLoadBaselinkerCataloguesMutation } from './hooks/use-load-baselinker-catalogues-mutation';
