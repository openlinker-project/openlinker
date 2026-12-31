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
  /** What stands between the parts of a variant name. Absent: a comma. */
  readonly variantSeparator?: string | null;
  /** Axis names in the order their values appear in a variant name. Absent: names are not taken apart. */
  readonly variantAxes?: readonly string[] | null;
}

/** The same config once validated. */
export interface BaselinkerResolvedConfig {
  readonly inventoryId: number;
  readonly priceGroupId: number;
  readonly language: string | null;
  readonly variantSeparator: string;
  readonly variantAxes: readonly string[];
}
