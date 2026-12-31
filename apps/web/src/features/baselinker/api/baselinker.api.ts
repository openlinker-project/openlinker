/**
 * Base (BaseLinker) API namespace
 *
 * The catalogues of a Base account with their price groups, languages and
 * warehouses, for the pickers of the setup wizard and the connection edit page (#4709). The
 * connection itself is created and edited through the ordinary connections API.
 *
 * @module features/baselinker/api
 */
import type { ApiRequest } from '../../../app/api/api-client';

export interface BaselinkerPriceGroup {
  id: string;
  name: string;
  currency: string | null;
}

export interface BaselinkerWarehouse {
  /** As Base names it, such as `bl_206`. */
  id: string;
  name: string;
  isDefault: boolean;
}

export interface BaselinkerCatalogue {
  id: string;
  name: string;
  isDefault: boolean;
  /** Two-letter codes of the languages product texts are kept in. */
  languages: string[];
  defaultLanguage: string | null;
  defaultPriceGroupId: string | null;
  /** Only the price groups enabled in this catalogue. */
  priceGroups: BaselinkerPriceGroup[];
  /** The warehouses this catalogue keeps stock in. */
  warehouses: BaselinkerWarehouse[];
}

export interface BaselinkerApi {
  /** Before a connection exists: the token the operator just pasted. */
  listCataloguesForToken: (token: string) => Promise<BaselinkerCatalogue[]>;
  listCatalogues: (connectionId: string) => Promise<BaselinkerCatalogue[]>;
}

interface CataloguesResponse {
  catalogues: BaselinkerCatalogue[];
}

export function createBaselinkerApi(request: ApiRequest): BaselinkerApi {
  return {
    listCataloguesForToken: async (token) =>
      (
        await request<CataloguesResponse>('/integrations/baselinker/catalogues', {
          method: 'POST',
          body: JSON.stringify({ token }),
        })
      ).catalogues,
    listCatalogues: async (connectionId) =>
      (
        await request<CataloguesResponse>(
          `/integrations/baselinker/connections/${encodeURIComponent(connectionId)}/catalogues`
        )
      ).catalogues,
  };
}
