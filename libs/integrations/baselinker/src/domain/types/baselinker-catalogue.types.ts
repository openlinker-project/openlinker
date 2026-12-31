/**
 * Base Catalogue Picker Types
 *
 * What the setup wizard and the connection edit page need to let an operator
 * pick a catalogue, a price group and a language by name instead of typing ids.
 *
 * @module libs/integrations/baselinker/src/domain/types
 */

export interface BaselinkerPriceGroupOption {
  readonly id: string;
  readonly name: string;
  readonly currency: string | null;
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
}

export interface IBaselinkerCatalogueReader {
  /** Before the connection exists: the setup wizard, with the token just pasted. */
  listForToken(token: string): Promise<BaselinkerCatalogueOption[]>;
  /** For a saved connection, with its stored token. */
  listForConnection(connectionId: string): Promise<BaselinkerCatalogueOption[]>;
}
