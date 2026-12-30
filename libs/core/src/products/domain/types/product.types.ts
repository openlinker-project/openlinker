/**
 * Product Domain Types
 *
 * Type definitions for product domain operations. Defines product filters,
 * product creation/update types, and other product-related types used across
 * the products domain.
 *
 * @module libs/core/src/products/domain/types
 */
import type { Product } from '../entities/product.entity';
import type { ProductVariant } from '../entities/product-variant.entity';

export const ProductBundleFilterValues = ['only', 'exclude'] as const;
export type ProductBundleFilter = (typeof ProductBundleFilterValues)[number];

/**
 * Product filters
 *
 * Filter criteria for querying products. All fields are optional.
 * Used by ProductMasterPort for filtering products.
 */
export interface ProductFilters {
  /**
   * Restrict the read to these EXTERNAL product ids.
   *
   * External, not internal, because this is the master's own vocabulary and the
   * caller that needs it - the catalogue sweep - already holds the ids the
   * master enumerated. An adapter that cannot express an id list ignores it and
   * returns its ordinary page, so a caller must not read the result as
   * pre-filtered.
   */
  externalIds?: string[];

  /**
   * Filter by category IDs
   */
  categoryIds?: string[];

  /**
   * Filter by product status
   */
  status?: string;

  /**
   * Search query (name, SKU, description)
   */
  query?: string;

  /**
   * Maximum number of products to return
   */
  limit?: number;

  /**
   * Number of products to skip (for pagination)
   */
  offset?: number;
}

/**
 * Product creation payload
 *
 * Used when creating a new product via ProductMasterPort.
 */
export interface ProductCreate {
  name: string;
  sku: string;
  description?: string;
  price: number;
  currency?: string;
  weight?: number;
  /** Barcode, when the caller has one. */
  ean?: string;
  /** The rate the gross `price` includes, as a percent code (ADR-063): `'23'`, `'0'`, `'zw'`. */
  taxRate?: string;
  [key: string]: unknown;
}

/**
 * Product update payload
 *
 * Partial update payload for modifying an existing product.
 * Only provided fields will be updated.
 */
export interface ProductUpdate {
  name?: string;
  sku?: string;
  description?: string;
  price?: number;
  currency?: string;
  weight?: number;
  [key: string]: unknown;
}

/**
 * Product variant creation payload
 *
 * Used when creating or updating a product variant.
 */
export interface ProductVariantCreate {
  sku: string;
  attributes?: Record<string, string>;
  ean?: string;
  gtin?: string;
  price?: number;
  weight?: number;
  [key: string]: unknown;
}

/**
 * One variant's master-reported physical data for the fill-when-NULL writer
 * (#3650). Neutral units (grams, millimetres), already converted by the
 * adapter. An absent or `null` field means "the master did not say", so it
 * is skipped rather than written as NULL.
 */
export interface VariantPhysicalDimensionsFill {
  readonly variantId: string;
  readonly weightGrams?: number | null;
  readonly lengthMm?: number | null;
  readonly widthMm?: number | null;
  readonly heightMm?: number | null;
}

/**
 * An operator-entered net unit cost (#3588): the pair is indivisible - a cost
 * without a currency (or the reverse) is never representable.
 */
export interface VariantCost {
  /** Decimal string, e.g. "12.5000" or "0.00". */
  readonly netUnitCost: string;
  /** ISO 4217 code, upper case. */
  readonly currency: string;
}

/** Outcome of a bulk fill-when-NULL cost write (#3588). */
export interface VariantCostFillResult {
  readonly filled: string[];
  readonly skippedAlreadySet: string[];
  readonly notFound: string[];
}

// ---------------------------------------------------------------------------
// Read API types (used by repository ports and application services)
// ---------------------------------------------------------------------------

/**
 * Product stock-bucket filter values (#1720 - products catalog cockpit).
 *
 * `out` / `low` are derived from the product's available to promise (#3621, G-5):
 * per variant `max(0, Σ available[live positions] - Σ published holds)`, summed,
 * so they agree with the list badge. `out` = 0 (including variants with no
 * positions), `low` = 0 < ATP <= LOW_STOCK_THRESHOLD; a product with no variants
 * is in neither. `oversold` stays on the master total (< 0): ATP is clamped at 0.
 */
export const ProductStockFilterValues = ['out', 'low', 'oversold'] as const;
export type ProductStockFilter = (typeof ProductStockFilterValues)[number];

/**
 * Sortable fields for the products list read (#1720). `stock` sorts on the
 * aggregated total available quantity; the rest map to product columns.
 */
export const ProductListSortFieldValues = [
  'name',
  'sku',
  'price',
  'createdAt',
  'updatedAt',
  'stock',
] as const;
export type ProductListSortField = (typeof ProductListSortFieldValues)[number];

/** Sort direction for the products list read (#1720). */
export const ProductListSortDirectionValues = ['asc', 'desc'] as const;
export type ProductListSortDirection = (typeof ProductListSortDirectionValues)[number];

/**
 * Sort specification for the products list read (#1720). Omitting the whole
 * spec preserves the historical default ordering (createdAt DESC).
 */
export interface ProductListSort {
  field: ProductListSortField;
  dir: ProductListSortDirection;
}

/**
 * Low-stock boundary for the `low` stock bucket (#1720) - mirrors the FE
 * DEFAULT_LOW_STOCK_THRESHOLD so BE filtering and FE badge derivation agree.
 */
export const LOW_STOCK_THRESHOLD = 5;

/**
 * Product list filters
 *
 * Criteria for querying the internal product store. All fields are optional —
 * omitting a field means no filter is applied for that dimension.
 */
export interface ProductListFilters {
  /** Case-insensitive search on product name or SKU */
  search?: string;

  /** Stock bucket derived from aggregated available quantity (#1720) */
  stock?: ProductStockFilter;

  /**
   * Match products having at least one variant with no Offer mapping for at
   * least one of the given connection IDs (#1720 - "listing gaps").
   */
  unlistedOnConnectionIds?: readonly string[];

  /**
   * Match products that have a Product identifier mapping for this
   * connection (#1720 - source filter).
   */
  sourceConnectionId?: string;

  /** Products of every shop this sales space owns or uses, archived ones too (ADR-093). */
  salesSpaceId?: string;

  /**
   * Tax-rate read state (#2255, ADR-063 § 4).
   *
   * Three values, because the third is what keeps the first honest:
   *  - `missing` - the master was asked and has no rate. This is the population
   *    that holds documents, and the one an operator fixes in the shop.
   *  - `not-checked` - nobody has asked yet. It needs a product sync, not a
   *    catalogue edit, and on the day the feature ships it is the whole
   *    catalogue.
   *  - `known` - a rate is on record (including a deliberate zero).
   */
  taxRateState?: 'missing' | 'not-checked' | 'known';

  /**
   * Hide products where EVERY variant is stale — deleted at the master
   * (#1599) and never replaced (#2447). A product with at least one live
   * variant is kept regardless of how many siblings are stale; a product
   * with zero variants is also kept (staleness is not what that means).
   */
  hideFullyStale?: boolean;

  /**
   * Narrow by bundle-ness (#3624). `only` keeps products with a variant that has a
   * CURRENT bundle definition; `exclude` keeps the rest. A retired definition does not
   * count as a bundle. Absent applies no filter.
   */
  bundleFilter?: ProductBundleFilter;

  /**
   * Exactly this product (#4026 follow-up). Lets a surface open a product's
   * peek by id - an order line, a deep link - with the same list-shaped row
   * (stock aggregates, listings coverage) the products page renders, which the
   * single-product detail read does not carry.
   */
  productId?: string;
}

/**
 * Product variant list filters
 *
 * Criteria for querying the internal product variant store.
 */
export interface ProductVariantListFilters {
  /** Scope to variants of a single product */
  productId?: string;
  /** Case-insensitive search on SKU, EAN, or GTIN */
  search?: string;
  /** Scope to variants linked to a specific connection via identifier mappings */
  connectionId?: string;
  /** When true, only return variants with at least one non-empty identifier (EAN, GTIN, or SKU) */
  hasIdentifiers?: boolean;
}

/**
 * Offset-based pagination parameters
 */
export interface ProductPagination {
  /** Number of items to return (1–100) */
  limit: number;
  /** Number of items to skip */
  offset: number;
}

/**
 * Paginated products result
 */
export interface PaginatedProducts {
  items: Product[];
  total: number;
}

/**
 * Paginated product variants result
 */
export interface PaginatedProductVariants {
  items: ProductVariant[];
  total: number;
}
