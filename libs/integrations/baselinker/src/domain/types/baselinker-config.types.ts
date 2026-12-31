/**
 * Base Connection Config Types
 *
 * @module libs/integrations/baselinker/src/domain/types
 */

/** `connection.config` keys this plugin owns, as they are stored. */
export interface BaselinkerConnectionConfig {
  /** The Base catalogue ("inventory") this connection reads. */
  readonly inventoryId: number | string;
  /** The price group whose gross price becomes the catalogue price. */
  readonly priceGroupId: number | string;
  /** Two-letter language of names, descriptions and features. Absent: the catalogue's default. */
  readonly language?: string | null;
}

/** The same config once validated. */
export interface BaselinkerResolvedConfig {
  readonly inventoryId: number;
  readonly priceGroupId: number;
  readonly language: string | null;
}
