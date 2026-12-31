/**
 * PrestaShop Product-Publish Wire Types
 *
 * Request/response shapes for the PrestaShop WebService API `products`,
 * `combinations`, `categories` and `stock_availables` resources, as used by
 * `PrestashopProductPublisherAdapter` (#1107). Integration-internal only —
 * CORE types are not modified.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters/product-publisher
 */

/** Language-scoped text field, as required by the PrestaShop WebService multilingual API. */
export interface PrestashopLangField {
  language: Array<{ '@_id': string; '#text': string }>;
}

/**
 * Minimal request body for POST/PUT /api/products.
 *
 * A permissive index signature lets `platformParams` merge un-modeled fields
 * (e.g. `id_manufacturer`, `width`) without widening the typed surface.
 * Explicit, modelled fields always win over any un-modeled key.
 */
export interface PrestashopProductWriteBody {
  id?: string | number;
  name: PrestashopLangField;
  description?: PrestashopLangField;
  link_rewrite: PrestashopLangField;
  /**
   * The variant's SKU: at most 64 characters, none of `<>;={}`. Not written on a
   * product with variants, where each combination has its own.
   */
  reference?: string;
  /**
   * The OL variant id of a product OpenLinker created, or the OL product id of one
   * with variants, so a retry finds the product instead of creating a second one
   * (#1107). At most 64 characters.
   */
  supplier_reference?: string;
  /** EAN or UPC; from PrestaShop 9 also a 14-digit GTIN. */
  ean13?: string;
  /** Decimal string in the shop's own weight unit. */
  weight?: string;
  /**
   * Tax-excluded price; PS WS convention uses a decimal string. Derived from
   * the gross catalogue price with `id_tax_rules_group`'s rate (ADR-077).
   */
  price?: string;
  /** The tax-rule group PrestaShop adds on top of `price` (ADR-077). */
  id_tax_rules_group?: string;
  active: '0' | '1';
  id_category_default: string;
  associations?: {
    categories?: { category: Array<{ id: string }> };
    product_features?: { product_feature: PrestashopFeatureAssociation[] };
  };
  meta_title?: PrestashopLangField;
  meta_description?: PrestashopLangField;
  [key: string]: unknown;
}

/** Minimal product response from GET/POST/PUT /api/products. */
export interface PrestashopProductResponse {
  id: string | number;
  active: string | number;
}

/** A product as GET /api/products reports it. The JSON read leaves empty fields out. */
export interface PrestashopShopProduct {
  id: string | number;
  reference?: string | number;
  supplier_reference?: string | number;
  name?: unknown;
  associations?: { categories?: unknown; images?: unknown };
  [key: string]: unknown;
}

/** Item from GET /api/products, narrowed to what the SKU check reads. */
export interface PrestashopProductListItem {
  id: string | number;
  reference?: string | number;
  name?: unknown;
}

/** Item from GET /api/combinations, narrowed to what the SKU check reads. */
export interface PrestashopCombinationListItem {
  id: string | number;
  id_product: string | number;
  reference?: string | number;
}

/** A combination as GET /api/combinations reports it. Price and weight are differences to the product. */
export interface PrestashopCombination extends PrestashopCombinationListItem {
  supplier_reference?: string | number;
  associations?: { product_option_values?: unknown; images?: unknown };
  [key: string]: unknown;
}

/** Response from POST/PUT /api/combinations. */
export interface PrestashopCombinationResponse {
  id: string | number;
}

/** Item from GET /api/product_options and /api/product_option_values, narrowed to the name. */
export interface PrestashopOptionListItem {
  id: string | number;
  name: string | PrestashopLangField;
}

/** Response from POST /api/product_options and /api/product_option_values. */
export interface PrestashopOptionResponse {
  id: string | number;
}

/** Category item from GET /api/categories (list response). */
export interface PrestashopCategoryListItem {
  id: string | number;
  name: string | PrestashopLangField;
  id_parent: string | number;
}

/** Response from POST /api/categories. */
export interface PrestashopCategoryResponse {
  id: string | number;
  name: string | PrestashopLangField;
  id_parent: string | number;
}

/** Item from GET /api/product_features (list response). */
export interface PrestashopFeatureListItem {
  id: string | number;
  name: string | PrestashopLangField;
}

/** Response from POST /api/product_features. */
export interface PrestashopFeatureResponse {
  id: string | number;
  name: string | PrestashopLangField;
}

/** Item from GET /api/product_feature_values (list response). */
export interface PrestashopFeatureValueListItem {
  id: string | number;
  id_feature: string | number;
  value: string | PrestashopLangField;
}

/** Response from POST /api/product_feature_values. */
export interface PrestashopFeatureValueResponse {
  id: string | number;
  id_feature: string | number;
  value: string | PrestashopLangField;
}

/** Feature association entry written into `product.associations.product_features`. */
export interface PrestashopFeatureAssociation {
  id: string;
  id_feature_value: string;
}

/** Item from GET /api/stock_availables (list response). */
export interface PrestashopStockAvailableItem {
  id: string | number;
  id_product: string | number;
  /** `0` on the row of the product itself. */
  id_product_attribute?: string | number;
  quantity: string | number;
}
