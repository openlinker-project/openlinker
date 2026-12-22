/**
 * PrestaShop OpenLinker Module Client Interface
 *
 * Defines the contract for HMAC-signed write operations against the
 * OpenLinker PrestaShop module's front-controller endpoints (#515 / PR #524).
 * Used by the order processor adapter (#516) to write per-cart shipping
 * costs into the module's sidecar table BEFORE order create, so PS can
 * read the authoritative amount via getOrderShippingCostExternal() at
 * order-total time.
 *
 * Scope: write-only. Read operations against the OL module's PS-side data
 * (e.g. discovering the OL Dynamic carrier id) go through the regular
 * IPrestashopWebserviceClient since they use PS WS Basic auth, not HMAC.
 * Keeping this interface focused on HMAC writes avoids mixing transport /
 * auth concerns on a single client.
 *
 * @module libs/integrations/prestashop/src/infrastructure/http
 * @see {@link PrestashopOpenLinkerModuleClient} for the implementation
 */

/**
 * Input shape for `writeCartShipping` — per-cart shipping cost row written
 * into the OL module's sidecar table.
 *
 * The OL backend's `amount_tax_incl` is treated as authoritative on the
 * wire; the PS module installs the OL Dynamic carrier with
 * `id_tax_rules_group=0` so PS does NOT add tax on top.
 */
export interface WriteCartShippingInput {
  /** PrestaShop cart id (integer; the cart row must already exist in PS). */
  idCart: number;
  /** Tax-exclusive shipping amount. Stored alongside tax-incl for future use. */
  amountTaxExcl: number;
  /** Tax-inclusive shipping amount — what PS actually returns at order-total. */
  amountTaxIncl: number;
  /**
   * Free-text diagnostic label for the source of this row, e.g.
   * `allegro:order:abc123`. Optional; persisted as-is for debugging.
   */
  source?: string;
}

/**
 * Input shape for `importOrder` — create a PrestaShop order from an existing
 * cart through `PaymentModule::validateOrder` (ADR-016 / #905), instead of the
 * raw webservice `POST /api/orders` insert that bypasses the order flow.
 *
 * The cart must already exist with `id_carrier` + `id_address_delivery` set
 * (the controller derives `delivery_option` from them) and its sidecar row +
 * `specific_prices` already written.
 */
export interface ImportOrderLinePrice {
  /** PrestaShop `id_product` of the line. */
  idProduct: number;
  /** PrestaShop `id_product_attribute`, or 0 for a simple product. */
  idProductAttribute: number;
  /**
   * Buyer-paid tax-EXCLUSIVE unit price, already converted and rounded here.
   * Sent as a string so the sixth decimal survives JSON and the PHP side.
   */
  price: string;
}

export interface ImportOrderInput {
  /** PrestaShop cart id the order is created from. */
  idCart: number;
  /** Target PrestaShop order-state id (e.g. payment-accepted). */
  idOrderState: number;
  /** Buyer-paid total (authoritative; PS uses it verbatim via dont_touch_amount). */
  amountPaid: number;
  /**
   * Payment-method label recorded on the order's `payment` field. The adapter
   * sends the operator's payment mapping for the source payment type (#3474)
   * and otherwise `'Check payment'`, which matches the payment module the
   * endpoint delegates to (`ps_checkpayment`) and the pre-ADR-016 WS path. It
   * is only a label; the module comes from {@link paymentModule}. The controller falls
   * back to `'OpenLinker'` if absent.
   */
  paymentMethod: string;
  /**
   * Payment module technical name (e.g. `ps_wirepayment`) the order is imported
   * with (#3988); the endpoint then records it as `orders.module` and replaces
   * the label with the module's display name. Omit for the default
   * `ps_checkpayment`. A module build that predates the field ignores it.
   */
  paymentModule?: string;
  /** OL order reference, used as the PS order `reference` + retry dedup key. */
  orderReference: string;
  /**
   * Buyer-paid line prices for the module to pin itself (#2597), replacing two
   * Webservice calls per line. Send only when
   * {@link IPrestashopOpenLinkerModuleClient.supportsLinePrices} is true - an
   * older module ignores the field and would create the order at the catalogue
   * price.
   */
  linePrices?: ImportOrderLinePrice[];
}

/**
 * Result of a successful `importOrder` call.
 */
export interface ImportOrderResult {
  /** Created (or pre-existing) PrestaShop order id. */
  idOrder: number;
  /** PrestaShop order reference. */
  reference: string;
  /** True when an order already existed for the cart (idempotent re-entry). */
  alreadyExisted: boolean;
  /** Feature names the module advertised on this response. */
  features: string[];
}

/**
 * Client contract for HMAC-signed writes to the OpenLinker PS module.
 */
/** One merchandise-return line as the module's `returns` endpoint reports it (#4624). */
export interface PrestashopModuleReturnLine {
  readonly idOrderDetail: number;
  readonly productId: number;
  readonly productAttributeId: number;
  readonly reference: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceTaxIncl: number;
}

/** One merchandise return (`ps_order_return`) with its lines (#4624). */
export interface PrestashopModuleReturn {
  readonly id: number;
  readonly idOrder: number;
  /** `ps_order_return.state`: 1 waiting for confirmation ... 5 completed. */
  readonly state: number;
  readonly question: string;
  readonly dateAdd: string;
  readonly dateUpd: string;
  readonly lines: readonly PrestashopModuleReturnLine[];
}

/** One return by id, or the returns after an id, ascending. */
export type PrestashopModuleReturnsQuery = { readonly id: number } | { readonly sinceId: number; readonly limit: number };

/** The module's buyer-reply endpoint (#3608, module 1.12.0), as the buyer-messaging adapter needs it. */
export interface PrestashopBuyerReplyPort {
  postBuyerMessage(input: {
    idCustomerThread: number;
    message: string;
  }): Promise<{ idCustomerMessage: number; dateAdd: string | null; mailSent: boolean }>;
}

export interface IPrestashopOpenLinkerModuleClient extends PrestashopBuyerReplyPort {

  /**
   * Write a per-cart shipping cost into the OL module's sidecar table via
   * its HMAC-authed front controller. Idempotent: re-writing the same
   * (idCart, amounts) tuple is a no-op modulo `updated_at`.
   *
   * @param input — cart id + tax-incl/tax-excl amounts + optional source
   * @throws PrestashopOlModuleException when the shop did not answer the
   *         module's success envelope - a non-2xx status, a body that is not
   *         the envelope, or `ok` other than true (#2601). NOT best-effort:
   *         order creation must abort so we don't ship at zero.
   */
  writeCartShipping(input: WriteCartShippingInput): Promise<void>;

  /**
   * Create a PrestaShop order from an existing cart via the module's
   * HMAC-authed `importorder` controller, which calls
   * `PaymentModule::validateOrder` (ADR-016 / #905). Idempotent: if an order
   * already exists for the cart the existing one is returned.
   *
   * @param input — cart id + target state + authoritative paid total + payment label + reference
   * @returns the created (or pre-existing) order id + reference
   * @throws PrestashopOlModuleException when the shop did not answer the
   *         module's success envelope - a non-2xx status, a body that is not
   *         the envelope, or `ok` other than true (#2601).
   */
  importOrder(input: ImportOrderInput): Promise<ImportOrderResult>;

  /**
   * Whether this shop's module has been observed to accept `linePrices`.
   *
   * There is no capability endpoint to ask, and adding one would cost a request
   * per order to save two per line. Instead the module advertises the feature
   * on every successful `importOrder`, and this answers from what the last one
   * said. It is therefore false until the first order on a fresh process, which
   * pays the old per-line cost once and then never again. A module that stops
   * advertising - a downgrade - flips it back on its next response.
   */
  supportsLinePrices(): boolean;

  /**
   * Read merchandise returns with their lines (#4624, module 1.12.0). Throws
   * `PrestashopOlModuleException` when the module refuses, is older than
   * 1.12.0 (no such controller), or answers something that is not the envelope.
   */
  readReturns(query: PrestashopModuleReturnsQuery): Promise<PrestashopModuleReturn[]>;
}
