/**
 * Base Catalogue Picker Types
 *
 * What the setup wizard and the connection edit page need to let an operator
 * pick a catalogue, a price group, a language and a warehouse by name instead of
 * typing ids.
 *
 * @module libs/integrations/baselinker/src/domain/types
 */

export interface BaselinkerPriceGroupOption {
  readonly id: string;
  readonly name: string;
  readonly currency: string | null;
}

export interface BaselinkerWarehouseOption {
  /** As Base names it in a stock map, such as `bl_206`. */
  readonly id: string;
  /** The id when Base names no warehouse for it. */
  readonly name: string;
  readonly isDefault: boolean;
}

export interface BaselinkerCatalogueOption {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly languages: readonly string[];
  readonly defaultLanguage: string | null;
  readonly defaultPriceGroupId: string | null;
  /** Only the price groups enabled in this catalogue. */
  readonly priceGroups: readonly BaselinkerPriceGroupOption[];
  /** The warehouses this catalogue keeps stock in. */
  readonly warehouses: readonly BaselinkerWarehouseOption[];
}

export interface IBaselinkerCatalogueReader {
  /** Before the connection exists: the setup wizard, with the token just pasted. */
  listForToken(token: string): Promise<BaselinkerCatalogueOption[]>;
  /** For a saved connection, with its stored token. */
  listForConnection(connectionId: string): Promise<BaselinkerCatalogueOption[]>;
}
