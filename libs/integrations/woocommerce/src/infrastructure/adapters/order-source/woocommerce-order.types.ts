/**
 * WooCommerce REST API v3 Order Response Types
 *
 * External platform shapes for GET /wp-json/wc/v3/orders and
 * GET /wp-json/wc/v3/orders/{id}. Not domain model entities — raw API
 * response types used exclusively by WooCommerceOrderSourceAdapter.
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters/order-source
 */

export interface WooCommerceOrder {
  id: number;
  number: string;
  status: string;
  date_created: string;
  date_created_gmt: string;
  date_modified: string;
  date_modified_gmt: string;
  /**
   * When WooCommerce recorded the payment, in UTC. `null` on an unpaid order,
   * and absent on a store or plugin that does not report it - which is why
   * `deriveWooCommercePaymentStatus` treats it as the strongest evidence when
   * present and falls back to the status when it is not.
   */
  date_paid_gmt?: string | null;
  /** Site-local twin of `date_paid_gmt`. Read only as a presence signal. */
  date_paid?: string | null;
  /**
   * When the order reached `completed` (the goods left). Read only as a
   * presence signal: a refund after it is a return, not a cancellation (#4624).
   */
  date_completed_gmt?: string | null;
  /** Site-local twin of `date_completed_gmt`. */
  date_completed?: string | null;
  /**
   * The payment gateway id the buyer chose, e.g. `cod`, `bacs`, `paypal`.
   * WooCommerce core ships a handful of ids; every other value is a slug a
   * store's own plugin picked, so only the core ids are evidence of a method
   * (see `deriveWooCommercePaymentMethod`). Absent on a payload that omits it.
   */
  payment_method?: string;
  /** The gateway's display name the store stored on the order (#3775); display only. */
  payment_method_title?: string;
  /**
   * The buyer's checkout note to the seller (#3538). WooCommerce core always
   * returns the field, as `''` when the buyer wrote nothing; absent only on a
   * payload that omits it, which reads as unknown.
   */
  customer_note?: string;
  customer_id: number; // 0 = guest
  billing: WooCommerceBillingAddress;
  shipping: WooCommerceShippingAddress;
  line_items: WooCommerceLineItem[];
  shipping_lines: WooCommerceShippingLine[];
  tax_lines?: WooCommerceTaxLine[];
  total: string; // decimal string
  total_tax: string; // decimal string
  shipping_total: string; // decimal string, tax EXCLUDED
  /** Tax on shipping, reported separately like `line_items[].total_tax`. */
  shipping_tax?: string; // decimal string
  fee_lines: WooCommerceFeeLine[];
  currency: string; // ISO 4217
  // NOTE: WC REST API v3 has NO top-level subtotal field.
  // subtotal is computed from `line_items[].total`; `total` includes `fee_lines`, so
  // the subtraction formula would overstate the product subtotal for orders with fees.
  /**
   * WC core has no buyer tax-id field at all — this is only ever populated
   * by a store's own VAT plugin (#2822). See
   * `WOOCOMMERCE_VAT_META_KEY_ALLOWLIST` (`woocommerce-order-source.adapter.ts`)
   * for the best-effort key allowlist read from here.
   */
  meta_data?: WooCommerceOrderMetaData[];
}

export interface WooCommerceOrderMetaData {
  key: string;
  // WC REST `meta_data[].value` is arbitrary JSON — plugins routinely store
  // arrays/objects there, not just strings (#2824 review). Consumers must
  // narrow with `typeof === 'string'` before use.
  value: unknown;
}

export interface WooCommerceBillingAddress {
  first_name: string;
  last_name: string;
  company: string;
  address_1: string;
  address_2: string;
  city: string;
  state: string;
  postcode: string;
  country: string;
  email: string;
  phone: string;
}

export interface WooCommerceShippingAddress {
  first_name: string;
  last_name: string;
  company: string;
  address_1: string;
  address_2: string;
  city: string;
  state: string;
  postcode: string;
  country: string;
}

export interface WooCommerceLineItem {
  id: number;
  name: string;
  product_id: number;
  variation_id: number; // 0 when not a variation
  quantity: number;
  sku: string;
  price: string; // unit price, decimal string
  subtotal: string; // pre-discount line total
  total: string; // post-discount line total, tax EXCLUDED
  /**
   * Tax on this line, reported separately because WooCommerce keeps line
   * prices net. `total + total_tax` is what the buyer paid for the line, which
   * is what a fiscal document's gross line needs (#3365). Declared optional: a
   * store with no tax configured still returns `"0"`, but an older WC or a
   * trimmed response can omit it, and an absent value must read as "not
   * reported" rather than as zero tax.
   */
  total_tax?: string;
  image: WooCommerceLineItemImage | null;
}

export interface WooCommerceLineItemImage {
  id: number;
  src: string;
}

export interface WooCommerceShippingLine {
  id: number;
  method_id: string;
  method_title: string;
  total: string;
  /** Tax on this shipping line; `id` is the `tax_lines[].rate_id` it was charged under. */
  taxes?: { id: number; total: string }[];
}

/** One tax rate applied to the order, with the part of it charged on shipping. */
export interface WooCommerceTaxLine {
  id?: number;
  rate_id: number;
  rate_percent?: number;
  shipping_tax_total?: string; // decimal string
}

export interface WooCommerceFeeLine {
  id: number;
  name: string;
  total: string;     // decimal string; may be negative for discount-style fees
  total_tax: string;
}
