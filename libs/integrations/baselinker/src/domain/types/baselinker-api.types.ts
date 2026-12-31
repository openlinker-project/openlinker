/**
 * Base API Types
 *
 * The part of Base's wire format this plugin reads. Stock and reservations are keyed by
 * warehouse id (`bl_206`, `shop_2334`: the warehouse type, `_` and its number).
 *
 * Base is written in PHP, so a map that has no entries may arrive as `[]`, and a
 * number may arrive as a string (`"64.90"` beside `59.9` in one answer, seen
 * live). Read both through `baselinker-wire.policy.ts`.
 *
 * @module libs/integrations/baselinker/src/domain/types
 */

/** A number Base sends either as JSON number or as a numeric string. */
export type BaselinkerNumber = number | string;

/** A PHP map: an object, or `[]` when it is empty. */
export type BaselinkerMap<T> = Readonly<Record<string, T>> | readonly T[];

export interface BaselinkerInventory {
  readonly inventory_id: number;
  readonly name: string;
  readonly languages?: BaselinkerMap<string>;
  readonly default_language?: string;
  readonly price_groups?: BaselinkerMap<number>;
  readonly default_price_group?: number;
  readonly is_default?: boolean;
  /** Ids of the warehouses this catalogue uses, such as `bl_206`. */
  readonly warehouses?: BaselinkerMap<string>;
  readonly default_warehouse?: string;
  /** Whether orders reserve units in this catalogue. */
  readonly reservations?: boolean;
}

/** One row of `getInventoryWarehouses`. Its id in a stock map is `<warehouse_type>_<warehouse_id>`. */
export interface BaselinkerWarehouse {
  readonly warehouse_type: string;
  readonly warehouse_id: number;
  readonly name?: string;
  readonly is_default?: boolean;
}

export interface BaselinkerPriceGroup {
  readonly price_group_id: number;
  readonly name: string;
  readonly currency?: string;
}

export interface BaselinkerCategory {
  readonly category_id: number;
  readonly name: string;
  /** `0` for a root category. */
  readonly parent_id: number;
}

export interface BaselinkerManufacturer {
  readonly manufacturer_id: number;
  readonly name: string;
}

export interface BaselinkerProductListRow {
  readonly id: number;
}

/** One entry of a product's `variants` map. Prices here already include inheritance. */
export interface BaselinkerVariantEntry {
  readonly name?: string;
  readonly sku?: string;
  readonly ean?: string;
  readonly prices?: BaselinkerMap<BaselinkerNumber>;
}

/**
 * One row of `getInventoryProductsData`. A variant asked for by its own id comes
 * back in the same shape, with `parent_id` set.
 */
export interface BaselinkerProduct {
  /** `0` for a main product, the main product's id for a variant. */
  readonly parent_id?: number;
  readonly sku?: string;
  readonly ean?: string;
  readonly tax_rate?: BaselinkerNumber | null;
  /** Kilograms. `0` means "not entered". */
  readonly weight?: BaselinkerNumber;
  /** Centimetres. `0` means "not entered". */
  readonly height?: BaselinkerNumber;
  readonly width?: BaselinkerNumber;
  readonly length?: BaselinkerNumber;
  /** `0` when the product has none. */
  readonly category_id?: number;
  readonly manufacturer_id?: number;
  /** Gross prices by price group id. */
  readonly prices?: BaselinkerMap<BaselinkerNumber>;
  /** `name`, `description`, `features`, each optionally suffixed `|<language>`. */
  readonly text_fields?: BaselinkerMap<unknown>;
  /** Photo URLs by position, 1 to 16. */
  readonly images?: BaselinkerMap<string>;
  /** Units by warehouse id. */
  readonly stock?: BaselinkerMap<BaselinkerNumber>;
  /** Units already promised to orders, by warehouse id. */
  readonly reservations?: BaselinkerMap<BaselinkerNumber>;
  /** Present only on a main product that has variants. */
  readonly variants?: BaselinkerMap<BaselinkerVariantEntry>;
}

/**
 * One row of `getInventoryProductsStock`: a main product with the stock of its variants.
 * Variants are not rows of their own. A main product with variants states the sum of
 * their stock (measured 2026-12-31).
 */
export interface BaselinkerStockRow {
  readonly product_id: number;
  readonly stock?: BaselinkerMap<BaselinkerNumber>;
  /** Sent only by a catalogue with reservations turned on. */
  readonly reservations?: BaselinkerMap<BaselinkerNumber>;
  /** Units by warehouse id, by variant id. */
  readonly variants?: BaselinkerMap<BaselinkerMap<BaselinkerNumber>>;
  /** Reserved units by warehouse id, by variant id. Lists only variants with a reservation. */
  readonly variant_reservations?: BaselinkerMap<BaselinkerMap<BaselinkerNumber>>;
}

/**
 * Every Base method this plugin may call, with its parameters and answer. Only
 * `get*` methods are listed, so the client cannot express a write.
 */
export interface BaselinkerMethods {
  getInventories: {
    params: Record<string, never>;
    result: { readonly inventories?: readonly BaselinkerInventory[] };
  };
  getInventoryWarehouses: {
    params: Record<string, never>;
    result: { readonly warehouses?: readonly BaselinkerWarehouse[] };
  };
  getInventoryPriceGroups: {
    params: Record<string, never>;
    result: { readonly price_groups?: readonly BaselinkerPriceGroup[] };
  };
  getInventoryCategories: {
    params: { readonly inventory_id: number };
    result: { readonly categories?: readonly BaselinkerCategory[] };
  };
  getInventoryManufacturers: {
    params: Record<string, never>;
    result: { readonly manufacturers?: readonly BaselinkerManufacturer[] };
  };
  getInventoryProductsList: {
    params: {
      readonly inventory_id: number;
      readonly page: number;
      readonly filter_sort: string;
      readonly filter_name?: string;
    };
    result: { readonly products?: BaselinkerMap<BaselinkerProductListRow> };
  };
  /** 1000 main products per page. `filter_id` names one main product; a variant id finds nothing. */
  getInventoryProductsStock: {
    params: {
      readonly inventory_id: number;
      readonly page?: number;
      readonly filter_sort?: string;
      readonly filter_id?: number;
    };
    result: { readonly products?: BaselinkerMap<BaselinkerStockRow> };
  };
  getInventoryProductsData: {
    params: { readonly inventory_id: number; readonly products: readonly number[] };
    result: { readonly products?: BaselinkerMap<BaselinkerProduct> };
  };
}

export type BaselinkerMethod = keyof BaselinkerMethods;
