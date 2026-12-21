/**
 * PrestaShop Mapper Interfaces
 *
 * Defines interfaces for PrestaShop data mappers. Mappers transform PrestaShop
 * API responses to OpenLinker unified schema, handling localization, field
 * mapping, and data normalization.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers
 */
import type { Product, ProductVariant } from '@openlinker/core/products';
import type { Inventory } from '@openlinker/core/inventory';
import type { Order, OrderCreate, OrderTotals } from '@openlinker/core/orders';
import type { PrestashopGiftCartRule } from './prestashop-gift-split';
import type { OptionValueResolver } from '../../domain/types/prestashop-product-option.types';

/**
 * PrestaShop product data (from API response)
 */
export interface PrestashopProduct {
  id: string | number;
  name?: { language?: Array<{ '#text': string; '@_id': string }> } | string;
  description?: { language?: Array<{ '#text': string; '@_id': string }> } | string;
  reference?: string;
  ean13?: string;
  upc?: string;
  price?: string | number;
  weight?: string | number;
  /** Product-level dimensions in the shop's `PS_DIMENSION_UNIT` (#3650). */
  width?: string | number;
  height?: string | number;
  depth?: string | number;
  active?: string | number;
  /** Default leaf category id, used as the start of the F3 breadcrumb walk (#1096). */
  id_category_default?: string | number;
  /**
   * Tax rules group the product belongs to. Optional because PrestaShop omits
   * it for a "No tax" product, which the tax-rate resolver reads as a
   * deliberate 0 rather than a gap - declared here so the already-fetched
   * product can be handed to that resolver instead of it fetching the same
   * resource again (#2592).
   */
  id_tax_rules_group?: string | number;
  associations?: {
    // PrestaShop serializes associations in one of two shapes depending on the
    // response format (see PrestashopProductMapper.unwrapAssociationEntries):
    //   - XML: { product_features: { product_feature: [...] | {...} } }
    //   - JSON (`output_format=JSON`): { product_features: [...] }
    // Each feature entry references a feature group + value by id (#1096 F2).
    product_features?:
      | Array<{ id: string | number; id_feature_value: string | number }>
      | {
          product_feature?:
            | Array<{ id: string | number; id_feature_value: string | number }>
            | { id: string | number; id_feature_value: string | number };
        };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * PrestaShop combination (variant) data
 */
export interface PrestashopCombination {
  id: string | number;
  id_product: string | number;
  reference?: string;
  ean13?: string;
  upc?: string;
  price?: string | number;
  weight?: string | number;
  associations?: {
    // PrestaShop serializes associations in one of two shapes depending on the
    // response format:
    //   - XML (parsed by fast-xml-parser): { product_option_values: { product_option_value: [...] | {...} } }
    //   - JSON (`output_format=JSON`):     { product_option_values: [...] }
    // Both must be accepted by the mapper.
    product_option_values?:
      | Array<{ id: string | number }>
      | {
          product_option_value?: Array<{ id: string | number }> | { id: string | number };
        };
    // The pictures this combination is linked to (`display=full` carries them,
    // so reading them costs no request). XML wraps entries in `{ image }`,
    // JSON collapses to a flat array; an empty node is `''` or `{}`.
    images?:
      | Array<{ id: string | number }>
      | { image?: { id: string | number } | Array<{ id: string | number }> }
      | string;
  };
  [key: string]: unknown;
}

/**
 * PrestaShop stock_available data
 */
export interface PrestashopStockAvailable {
  id: string | number;
  id_product: string | number;
  id_product_attribute: string | number; // 0 for product stock, >0 for variant stock
  quantity: string | number;
  out_of_stock?: string | number;

  /**
   * `1` when Advanced Stock Management owns this row's quantity (#2369).
   *
   * Declared rather than left to the index signature below because
   * `adjustInventory` must *narrow* it to decide whether a stock write would be
   * accepted and then silently recomputed from warehouse stock. Reading it as
   * `unknown` would force a cast at the one place the value decides whether OL
   * refuses a restock.
   *
   * Optional because a PrestaShop version that omits it must degrade to
   * "not ASM" rather than refusing every ordinary install.
   */
  depends_on_stock?: string | number;

  /**
   * The shop this row's quantity belongs to (#2369).
   *
   * Declared for the same reason as `depends_on_stock`: one
   * `(id_product, id_product_attribute)` pair has one row PER SHOP, so the
   * adjust path counts rows to detect an unscoped multi-shop connection whose
   * write target is ambiguous. `PrestashopQueryBuilder` narrows the read to one
   * shop when `config.shopId` is set, which is the operator's remediation.
   */
  id_shop?: string | number;

  [key: string]: unknown;
}

/**
 * PrestaShop order data
 */
export interface PrestashopOrder {
  id: string | number;
  reference?: string;
  id_customer?: string | number;
  id_address_delivery?: string | number;
  current_state?: string | number;
  /**
   * PrestaShop currency id the order was placed in (#2277). Declared rather
   * than left to the index signature because the order's denomination is read
   * from it: PrestaShop is multi-currency per ORDER, so this - not any
   * connection-level setting - is the only field that says what the buyer paid
   * in. Resolved to an ISO 4217 code by `PrestashopOrderCurrencyResolver`
   * (the mapper does no I/O), which falls back to the shop default when the
   * payload omits it.
   */
  id_currency?: string | number;
  total_paid?: string | number;
  total_paid_tax_incl?: string | number;
  total_paid_tax_excl?: string | number;
  total_shipping?: string | number;
  /** Gross shipping as PrestaShop computed it; the counterpart of `unit_price_tax_incl`. */
  total_shipping_tax_incl?: string | number;
  /** VAT rate the carrier charged, in percent (e.g. `'23.000'`); read, never computed. */
  carrier_tax_rate?: string | number;
  date_add?: string;
  date_upd?: string;
  associations?: {
    order_rows?: {
      order_row?: Array<PrestashopOrderRow> | PrestashopOrderRow;
    };
  };
  [key: string]: unknown;
}

/**
 * PrestaShop order row (line item) data
 */
export interface PrestashopOrderRow {
  id: string | number;
  product_id?: string | number;
  product_attribute_id?: string | number;
  product_quantity?: string | number;
  product_price?: string | number;
  /**
   * Gross unit price as PrestaShop itself computed it at checkout. Present on
   * `order_detail` since 1.5 and returned by the webservice without any extra
   * parameter (`display=full` is the default this client sends). Verified live:
   * `product_price = 1499.000000` against `unit_price_tax_incl = 1843.770000`
   * on the same row, and `1843.77` is also that order's `total_paid_tax_incl`.
   *
   * Read so a PrestaShop order can be invoiced at all - see `unitPriceGross`
   * on `OrderItem`. It is the UNIT price, which is what the document contract
   * wants, so nothing here multiplies or divides.
   */
  unit_price_tax_incl?: string | number;
  product_reference?: string;
  [key: string]: unknown;
}

/**
 * PrestaShop order_carrier row.
 *
 * One row per (order, carrier). PrestaShop auto-creates the row when an order
 * is POSTed with `id_carrier`; consumers can then PUT the row back to set the
 * per-order shipping cost independently of the carrier's zone-priced rules
 * (#467). The shape mirrors what `GET /order_carriers/{id}` returns; PS WS
 * `PUT` requires the full resource body, so callers must read-then-write.
 */
export interface PrestashopOrderCarrier {
  id: string | number;
  id_order: string | number;
  id_carrier: string | number;
  id_order_invoice?: string | number;
  weight?: string | number;
  shipping_cost_tax_excl?: string | number;
  shipping_cost_tax_incl?: string | number;
  tracking_number?: string;
  date_add?: string;
  [key: string]: unknown;
}

/**
 * PrestaShop Product Mapper Interface
 */
export interface IPrestashopProductMapper {
  /**
   * Map PrestaShop product to OpenLinker Product
   *
   * @param prestashopProduct - PrestaShop product data
   * @param langId - Language ID for localized fields (default: 1)
   * @returns OpenLinker Product (without ID - ID mapping handled by adapter)
   */
  mapProduct(prestashopProduct: PrestashopProduct, langId?: number): Omit<Product, 'id'>;

  /**
   * Map PrestaShop combination to OpenLinker ProductVariant
   *
   * @param combination - PrestaShop combination data
   * @param productId - Internal OpenLinker product ID
   * @param resolveOptionValue - Optional resolver turning a combination's
   *   `product_option_value` id into `{ attributeGroupName, valueName }` so the
   *   variant carries semantic attributes (e.g. `{ Color: 'Red' }`). When
   *   omitted or unresolved, falls back to the positional `option_${index}` id
   *   shape (variant distinctness + back-compat). The mapper performs no I/O —
   *   the adapter fetches the option dictionary and passes this in (#1050).
   * @returns OpenLinker ProductVariant (without ID - ID mapping handled by adapter)
   */
  mapVariant(
    combination: PrestashopCombination,
    productId: string,
    resolveOptionValue?: OptionValueResolver
  ): Omit<ProductVariant, 'id'>;

  /**
   * Read a PrestaShop localized field (flat string, JSON `[{id,value}]`, or XML
   * `{language:[…]}`) into a single trimmed string for the given language.
   * Exposed so the attribute resolver reuses the one battle-tested parser
   * rather than duplicating it (#1050).
   *
   * @param field - Raw localized field value from a PS WS response
   * @param langId - Preferred language ID (default: 1)
   */
  localizeField(field: unknown, langId?: number): string | undefined;

  /**
   * Extract a product's raw feature references (`{ featureId, featureValueId }[]`)
   * from `associations.product_features` (#1096 F2). Accepts both the XML
   * (`{ product_feature: [...] | {...} }`) and JSON (`[...]`) association shapes.
   * Pure parsing only — resolving the ids to human names/values is the
   * `PrestashopFeatureResolver`'s job (the mapper performs no I/O). Returns `[]`
   * when the product carries no features.
   */
  extractFeatureRefs(prestashopProduct: PrestashopProduct): PrestashopFeatureRef[];

  /**
   * Read the `product_option_value` ids a combination references, in the XML
   * or JSON association shape. Pure parsing: the adapter passes these ids to
   * the attribute resolver so a value added in PrestaShop after the option
   * dictionary was cached is read again (#4622). Returns `[]` when there are none.
   */
  extractOptionValueIds(combination: PrestashopCombination): string[];
}

/** A product's reference to one feature group + value, by PrestaShop ids (#1096 F2). */
export interface PrestashopFeatureRef {
  /** `id_feature` — the feature group (e.g. "Material"). */
  featureId: string;
  /** `id_feature_value` — the value within the group (e.g. "Ceramic"). */
  featureValueId: string;
}

/**
 * PrestaShop Inventory Mapper Interface
 */
export interface IPrestashopInventoryMapper {
  /**
   * Map PrestaShop stock_available to OpenLinker Inventory
   *
   * @param stockAvailable - PrestaShop stock_available data
   * @param productId - Internal OpenLinker product ID
   * @param variantId - Internal OpenLinker variant ID (if variant stock)
   * @returns OpenLinker Inventory (without ID - ID mapping handled by adapter)
   */
  mapInventory(
    stockAvailable: PrestashopStockAvailable,
    productId: string,
    variantId?: string
  ): Omit<Inventory, 'id'>;
}

/**
 * What `mapOrder` can answer without I/O (#2277).
 *
 * `status` is deliberately absent for the same reason (#2607). A PrestaShop
 * order carries an `id_order_state`, and what that id MEANS is a row on
 * `ps_order_state` that only a WebService read can supply - which is exactly
 * how this mapper came to carry a hardcoded table of default-install ids 1-7.
 * `PrestashopOrderStateCatalog` answers it in the adapter.
 *
 * `totals.currency` is deliberately absent. Resolving an order's denomination
 * needs a `GET /currencies/{id}` read, and this mapper is synchronous and does
 * no I/O by contract - which is exactly how it came to emit a hardcoded
 * `'EUR'` on every ingested order. Omitting the field makes that a compile
 * error rather than a plausible literal: `PrestashopOrderSourceAdapter` fills
 * it from `PrestashopOrderCurrencyResolver` before the order leaves the
 * adapter, and `IncomingOrderTotals.currency` stays a required string.
 */
export type MappedPrestashopOrder = Omit<Order, 'id' | 'status' | 'totals'> & {
  totals: Omit<OrderTotals, 'currency'>;
};

/**
 * PrestaShop Order Mapper Interface
 */
export interface IPrestashopOrderMapper {
  /**
   * Map PrestaShop order to OpenLinker Order
   *
   * @param prestashopOrder - PrestaShop order data
   * @param orderRows - PrestaShop order rows (line items)
   * @param giftCartRules - Gift cart rules applied to the order; each one's free
   *   unit is split out of its line (#3937)
   * @returns OpenLinker Order (without ID or currency - see
   *   {@link MappedPrestashopOrder})
   */
  mapOrder(
    prestashopOrder: PrestashopOrder,
    orderRows: PrestashopOrderRow[],
    giftCartRules?: readonly PrestashopGiftCartRule[],
    minorUnitExponent?: number
  ): MappedPrestashopOrder;

  /**
   * Map OpenLinker OrderCreate to PrestaShop cart format
   *
   * Creates a cart structure that can be used to create a cart in PrestaShop,
   * which is then required to create an order.
   *
   * @param orderCreate - OpenLinker order creation request
   * @param externalCustomerId - PrestaShop customer ID (external)
   * @param externalProductIds - Map of internal product IDs to PrestaShop product IDs
   * @param externalVariantIds - Map of internal variant IDs to PrestaShop combination IDs
   * @param externalShippingAddressId - PrestaShop shipping address ID (external, optional)
   * @param externalBillingAddressId - PrestaShop billing address ID (external, optional)
   * @returns PrestaShop cart data ready for API submission
   */
  mapCartCreate(
    orderCreate: OrderCreate,
    externalCustomerId: string | number,
    externalProductIds: Map<string, string | number>,
    externalVariantIds: Map<string, string | number>,
    externalShippingAddressId?: string | number,
    externalBillingAddressId?: string | number,
    externalCurrencyId?: string | number,
    externalLangId?: string | number,
    /**
     * #503: PS reads `id_carrier` off the cart (not the order body) at
     * `POST /orders` time. Without this, every order lands at id_carrier=0.
     */
    externalCarrierId?: number
  ): Record<string, unknown>;
}
