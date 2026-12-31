/**
 * Shoper Variant Write Types (#4731)
 *
 * The request bodies the publisher sends to write a product with choices, and
 * the plan it builds before the first write.
 *
 * Sources: the stock-row body was checked on a live shop on 2026-10-07
 * (`POST /product-stocks` with `options` as an `{ "<option_id>": "<ovalue_id>" }`
 * object and `extended: 1`, then `PUT /product-stocks/:id {active: 1}`). The
 * option group, option and option value bodies come from Shoper's OpenAPI
 * description as published in the official PHP SDK (`shoper/sdk`,
 * `src/Rest/{OptionGroups,ProductOptions,OptionValues}/Requests/*Insert.php`)
 * and are NOT checked on a live shop. Note: that description models the stock
 * insert `options` as an array of `{option_id, value_id}`; the object form is
 * the one seen working live, and the publisher reads every created row back to
 * prove Shoper kept it.
 *
 * @module libs/integrations/shoper/src/domain/types
 */

/** `POST /option-groups`. `translations.<lang>.name` is the only required field. */
export interface ShoperOptionGroupWriteBody {
  translations: Record<string, { name: string }>;
}

/**
 * `POST /options`. `group_id` is required. `stock: true` makes the option create
 * stock rows (a variant choice); only `select`, `radio` and `color` can.
 */
export interface ShoperOptionWriteBody {
  group_id: number;
  type: 'select';
  stock: true;
  required: true;
  order: number;
  translations: Record<string, { name: string }>;
}

/** `POST /option-values`. A value with no price change (`change_price_type` default 0). */
export interface ShoperOptionValueWriteBody {
  option_id: number;
  translations: Record<string, { value: string }>;
}

/**
 * The fields of a variant stock row the publisher writes. `price_type: 1` and
 * `weight_type: 1` make the row's own price and weight apply, not a difference
 * to the product's base row.
 */
export interface ShoperVariantStockFields {
  price?: number;
  price_type?: 1;
  stock?: number;
  code?: string;
  ean?: string;
  weight?: number;
  weight_type?: 1;
  /** `{ "<option_id>": <ovalue_id> }`: the choice this row stands for. */
  options?: Record<string, number>;
  active?: 0 | 1;
}

/** `POST /product-stocks` for a variant of an existing product. */
export interface ShoperVariantStockInsertBody extends ShoperVariantStockFields {
  product_id: number;
  extended: 1;
  options: Record<string, number>;
}

/** The slice of `GET /products/:id` the variant publish reads before it writes. */
export interface ShoperVariantParentRead {
  readonly product_id?: string | number | null;
  /** The option group the product is bound to; `0`/`null` when none. */
  readonly group_id?: string | number | null;
  /** Ids of the product's variant stock rows (the base row is not listed). */
  readonly options?: readonly (string | number)[] | null;
  readonly translations?: Readonly<Record<string, { readonly active?: string | number | boolean | null }>> | null;
}

/** The slice of a `product-stocks` row the variant publish reads. */
export interface ShoperVariantStockRead {
  readonly stock_id?: string | number | null;
  readonly product_id?: string | number | null;
  readonly extended?: string | number | null;
  readonly active?: string | number | boolean | null;
  readonly options?: unknown;
}

/** One variant axis: the name every sibling shares and this variant's value. */
export interface ShoperVariantChoice {
  readonly axis: string;
  readonly value: string;
}

/** The option group, options and values one variant resolved to. */
export interface ShoperVariantOptionResolution {
  readonly groupId: string;
  /** `{ "<option_id>": <ovalue_id> }`, ready for the stock row. */
  readonly options: Record<string, number>;
  /** What was created in the shop, for the publish warnings. */
  readonly warnings: string[];
}
