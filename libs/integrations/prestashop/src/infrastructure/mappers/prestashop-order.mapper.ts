/**
 * PrestaShop Order Mapper
 *
 * Maps PrestaShop order and order_detail data to OpenLinker Order schema.
 * Handles customer information, addresses, line items, and totals.
 * Also maps OpenLinker OrderCreate to the PrestaShop CART the order-processor
 * adapter creates before handing off to the OL module's `importorder`
 * endpoint, where PrestaShop's own `validateOrder` builds the order (ADR-016 /
 * #905). The raw-webservice order body this mapper used to build was removed
 * with #2102 - see ADR-016 for why that surface no longer exists.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers
 * @implements {IPrestashopOrderMapper}
 */
import type {
  IPrestashopOrderMapper,
  MappedPrestashopOrder,
  PrestashopOrder,
  PrestashopOrderRow,
} from './prestashop.mapper.interface';
import type { OrderItem, OrderTotals } from '@openlinker/core/orders';
import type { OrderCreate } from '@openlinker/core/orders';
import { PrestashopProvisioningException } from '@openlinker/integrations-prestashop';
import { PrestashopCurrencyUnknownException } from '../../domain/exceptions/prestashop-currency-unknown.exception';
import { PrestashopParseException } from '../../domain/exceptions/prestashop-parse.exception';
import { Logger } from '@openlinker/shared/logging';
import { externalProductIdOfLine, toPrestashopProductAttributeId } from './prestashop-variant-id';
import { splitGiftLines, type PrestashopGiftCartRule } from './prestashop-gift-split';

/**
 * Default values for PrestaShop cart creation. Kept at module scope as the
 * single source of truth. Future enhancement: move to connection config so
 * per-store overrides don't require a code change.
 */
// No DEFAULT_CURRENCY_ID (#2139). Currency is the one field here that must not
// have a default: id 1 is not EUR and not the shop default (currency ids are
// auto-increment and localization-pack dependent), and line amounts are the
// buyer-paid source numerals (#895 / ADR-014), so substituting an id books the
// order with the right numbers under the wrong denomination. The caller
// resolves the id or refuses (`PrestashopCurrencyResolver`); an absent id is
// refused here too rather than filled in.
const DEFAULT_LANGUAGE_ID = 1; // First language
const DEFAULT_CARRIER_ID = 1; // First carrier

/**
 * PrestaShop Order Mapper
 *
 * Transforms PrestaShop order data to OpenLinker Order schema.
 */
export class PrestashopOrderMapper implements IPrestashopOrderMapper {
  private readonly logger = new Logger(PrestashopOrderMapper.name);
  mapOrder(
    prestashopOrder: PrestashopOrder,
    orderRows: PrestashopOrderRow[],
    giftCartRules: readonly PrestashopGiftCartRule[] = [],
    minorUnitExponent = 2
  ): MappedPrestashopOrder {
    // One item per row, in row order, until the gift split below: the adapter
    // re-correlates each item to its row by `sourceRowIdOfLineId(item.id)`, so a
    // split line must keep its source row's id as the prefix of its own.
    const rowItems: OrderItem[] = orderRows.map((row, index) => {
      // PrestaShop uses "0" or 0 to indicate no variant, treat as undefined
      const variantId =
        row.product_attribute_id &&
        String(row.product_attribute_id) !== '0' &&
        row.product_attribute_id !== 0
          ? String(row.product_attribute_id)
          : undefined;

      // The gross unit price PrestaShop already computed. Carried, never
      // derived: this mapper does not multiply `product_price` by a rate, it
      // reads the column the shop filled in at checkout. Absent or unparseable
      // leaves the field unset, which reads downstream as "the source did not
      // report one" and restores the pre-#3365 refusal for that order rather
      // than inventing a figure. `|| 0` is deliberately NOT used here - a zero
      // gross price is a real, free line, and coercing an unreadable value into
      // one would put 0.00 on a fiscal document.
      const unitPriceGross = this.parseNumber(row.unit_price_tax_incl);

      return {
        id: this.resolveOrderRowId(row, index, prestashopOrder.id),
        productId: '', // Will be set by adapter using identifier mapping
        variantId,
        quantity: this.parseNumber(row.product_quantity) || 0,
        price: this.parseNumber(row.product_price) || 0,
        sku: this.getStringField(row.product_reference),
        ...(unitPriceGross !== undefined && Number.isFinite(unitPriceGross)
          ? { unitPriceGross }
          : {}),
      };
    });

    // A gift cart rule arrives merged into its product's line at full price;
    // split out, the discount drops by the same amount so the total is unchanged.
    const { items, giftValueTaxIncl } = splitGiftLines(
      rowItems,
      orderRows,
      giftCartRules,
      minorUnitExponent
    );

    // Map totals. No `currency` (#2277): the order's denomination lives behind a
    // `GET /currencies/{id}` read keyed on `id_currency`, and this mapper does no
    // I/O. `PrestashopOrderCurrencyResolver` supplies it in the adapter. Until
    // then this line read `currency: 'EUR', // Default, can be configured` -
    // nothing ever configured it, so every PrestaShop order in the system was
    // denominated EUR whatever the buyer paid in.
    const totals: Omit<OrderTotals, 'currency'> = {
      subtotal: this.parseNumber(prestashopOrder.total_paid_tax_excl) || 0,
      tax:
        (this.parseNumber(prestashopOrder.total_paid_tax_incl) || 0) -
        (this.parseNumber(prestashopOrder.total_paid_tax_excl) || 0),
      shipping: this.parseNumber(prestashopOrder.total_shipping) || 0,
      total: this.parseNumber(prestashopOrder.total_paid_tax_incl) || 0,
      // PrestaShop's line prices (`order_details.product_price`, mapped onto
      // `OrderItem.price` above) are net — `specific_price` and every catalogue
      // read this adapter does elsewhere already treat them that way (#2440).
      // This governs `convertGrossToNet` (destination-side line pinning) and
      // the ADR-063 net-sales tax-rate path — do NOT flip it to describe
      // `total`, which is a different, genuinely gross figure (#2829).
      //
      // #2835: this net-priced-lines fact is why `invoicing`/`fiscalization`
      // permanently refuse a PrestaShop order (`describeNetPricedOrderRefusal`,
      // `@openlinker/core/sales-documents`) — `total` being genuinely gross
      // (below) does not change that the LINES this guard cares about are net,
      // and core may never compute tax to convert them.
      taxTreatment: 'exclusive',
      // `total` (above, from `total_paid_tax_incl`) IS genuinely gross —
      // unlike `subtotal`/line prices, it is never net for a PrestaShop order.
      // Asserted independently of `taxTreatment` so an `orderTotalGross`
      // sales-document rule condition can trust it without also relabeling
      // the (still net) line prices as gross (#2829).
      totalTaxTreatment: 'inclusive',
      // Gross shipping, same rule as the per-line gross above: read, not
      // derived, and left unset when the shop does not report it.
      ...(((): { shippingGross?: number } => {
        const gross = this.parseNumber(prestashopOrder.total_shipping_tax_incl);
        return gross !== undefined && Number.isFinite(gross) ? { shippingGross: gross } : {};
      })()),
      // The delivery VAT rate PrestaShop itself charged. Carried, never
      // computed (ADR-063); left unset when it is not credible.
      ...(((): { shippingTaxRate?: string } => {
        const rate = this.readCarrierTaxRate(prestashopOrder);
        return rate !== undefined ? { shippingTaxRate: rate } : {};
      })()),
      // A whole-order discount (`CartRule`) never reaches a line: PrestaShop
      // applies it outside `OrderDetail::setSpecificPrice()`, so the per-line
      // `reduction_*` fields read 0.00 while `total_paid_tax_incl` above is
      // net of it. Carried so a refusal downstream can name the cause; nothing
      // here apportions it, and a reported 0 is carried as 0 rather than
      // dropped, because "the shop looked and there was none" is an answer.
      ...(((): { discountTotal?: number } => {
        const discount = this.parseNumber(prestashopOrder.total_discounts_tax_incl);
        return discount !== undefined && Number.isFinite(discount)
          ? {
              discountTotal:
                giftValueTaxIncl === 0
                  ? discount
                  : Math.max(
                      0,
                      Math.round((discount - giftValueTaxIncl) * 10 ** minorUnitExponent) /
                        10 ** minorUnitExponent
                    ),
            }
          : {};
      })()),
    };

    return {
      orderNumber: this.getStringField(prestashopOrder.reference),
      customerId: prestashopOrder.id_customer ? String(prestashopOrder.id_customer) : undefined,
      items,
      totals,
      shippingAddress: undefined, // Will be fetched separately if needed
      billingAddress: undefined, // Will be fetched separately if needed
      createdAt: this.parseDate(prestashopOrder.date_add) || new Date(),
      updatedAt: this.parseDate(prestashopOrder.date_upd) || new Date(),
    };
  }

  /**
   * Resolve an `order_details` row's stable line id (#2068).
   *
   * The value is `ps_order_detail.id_order_detail` — an AUTO_INCREMENT primary key. It is the ONLY
   * stable per-line identity available: a content-derived key such as
   * `${product_id}:${product_attribute_id}` is not unique within one order (customisation, free-gift
   * lines, warehouse splits and partial re-invoicing all produce sibling rows sharing that pair), and
   * a positional key is not stable across polls. Since `OrderItem.id` is persisted into the order
   * snapshot, rendered to operators and used as a React row key, any synthesised value would be a
   * silent defect rather than a visible one — so a row without an id is refused, not invented.
   *
   * `@_id` is read because the response parser expects ids to arrive as an XML attribute in some
   * shapes (`prestashop-response.parser.ts`), where `row.id` would be `undefined`.
   */
  private resolveOrderRowId(
    row: PrestashopOrderRow,
    index: number,
    orderId: string | number | undefined,
  ): string {
    // Both shapes are tried by the same presence test rather than `??`, so a blank `id` still
    // falls through to `@_id`. `0` is present and must survive — which is the `||` bug this fixes.
    const rawId = [row.id, row['@_id']].find(
      (candidate) => candidate !== null && candidate !== undefined && String(candidate).trim() !== '',
    );

    if (rawId === undefined) {
      // Message-only: `responseBody` is documented as unbounded and this message reaches sync-job
      // storage and operator-visible error text, so the row itself is never serialised into it.
      // Position is 1-based — an operator counts order lines from 1, as `originalLineNumber` does.
      throw new PrestashopParseException(
        `PrestaShop order_details row at position ${index + 1} for order ${String(orderId ?? 'unknown')} has no id`,
      );
    }

    return String(rawId);
  }

  /**
   * The carrier VAT rate as a percent code without trailing zeros (`'23.000'`
   * -> `'23'`, `'5.500'` -> `'5.5'`).
   *
   * A `0` rate beside a shipping charge whose gross exceeds its net is treated
   * as unknown: PrestaShop reports `0.000` for a carrier with no tax rules
   * group even when tax was added by another rule, so the zero would state a
   * rate the shop's own figures contradict.
   */
  private readCarrierTaxRate(order: PrestashopOrder): string | undefined {
    const rate = this.parseNumber(order.carrier_tax_rate);
    if (rate === undefined || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      return undefined;
    }
    if (rate === 0) {
      const gross = this.parseNumber(order.total_shipping_tax_incl);
      const net = this.parseNumber(order.total_shipping);
      if (gross !== undefined && net !== undefined && gross > net) {
        return undefined;
      }
    }
    return String(Number(rate.toFixed(3)));
  }

  /**
   * Parse number field (handles string or number)
   */
  private parseNumber(value: unknown): number | undefined {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (typeof value === 'number') {
      return value;
    }
    if (typeof value === 'string') {
      const parsed = parseFloat(value);
      return isNaN(parsed) ? undefined : parsed;
    }
    return undefined;
  }

  /**
   * Parse string field
   */
  private getStringField(value: unknown): string | undefined {
    if (value === null || value === undefined) {
      return undefined;
    }
    return String(value);
  }

  /**
   * Parse date field
   */
  private parseDate(value: unknown): Date | undefined {
    if (!value) {
      return undefined;
    }
    if (value instanceof Date) {
      return value;
    }
    if (typeof value === 'string') {
      const parsed = new Date(value);
      return isNaN(parsed.getTime()) ? undefined : parsed;
    }
    return undefined;
  }

  /**
   * Map OrderCreate to PrestaShop cart format
   *
   * Creates a cart structure that can be used to create a cart in PrestaShop,
   * which is then required to create an order.
   *
   * #503: `externalCarrierId` MUST be set on the cart, not just the order
   * body. PS resolves the order's `id_carrier` from the cart at `POST /orders`
   * time and ignores the order body's `id_carrier` field.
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
    externalCarrierId?: number
  ): Record<string, unknown> {
    // Map cart rows (products)
    const rawCartRows = orderCreate.items.map((item) => {
      const externalProductId = externalProductIdOfLine(item, externalProductIds);
      if (!externalProductId) {
        // Log warning before throwing to help debug mapping issues
        this.logger.warn(
          `No external product ID found for internal product ID: ${item.productId}. ` +
            `This may indicate a missing product mapping or sync issue.`
        );
        throw new PrestashopProvisioningException(
          `No external product ID found for internal product ID: ${item.productId}`,
          undefined,
          undefined
        );
      }

      // Map variant ID if present. Synthetic-variant markers (`product:<n>`)
      // and unmapped variants collapse to 0 ("no combination") — shared with
      // the price-pinning path so the two never drift (#923).
      const externalVariantId = toPrestashopProductAttributeId(
        item.variantId ? externalVariantIds.get(item.variantId) : undefined
      );

      return {
        id_product: externalProductId,
        id_product_attribute: externalVariantId,
        quantity: item.quantity,
      };
    });
    // One cart row per (product, combination): a gift of a product the buyer
    // also paid for shares the key, and the cart cannot hold the pair twice.
    const mergedRows = new Map<string, (typeof rawCartRows)[number]>();
    for (const row of rawCartRows) {
      const key = `${String(row.id_product)}:${String(row.id_product_attribute)}`;
      const existing = mergedRows.get(key);
      if (existing === undefined) {
        mergedRows.set(key, { ...row });
      } else {
        existing.quantity += row.quantity;
      }
    }
    const cartRows = [...mergedRows.values()].map((row, index) => ({ id: index + 1, ...row }));

    // The cart's `id_currency` is the live write the #2139 refusal protects:
    // `importorder` builds the PrestaShop context from `$cart->id_currency`,
    // and the cart-scoped `specific_prices` rows are keyed to the same id.
    // Unreachable today (the adapter's Step 0 guard guarantees a non-empty code
    // and the resolver returns a positive integer or throws), so this is
    // defence-in-depth - but it raises the same non-retryable class as every
    // other currency refusal on this path, since no retry can supply the id.
    if (externalCurrencyId === undefined || externalCurrencyId === '') {
      throw new PrestashopCurrencyUnknownException(
        'No PrestaShop currency id was resolved for this order, so its cart cannot ' +
          'be denominated. No cart was created.'
      );
    }

    // Build PrestaShop cart structure. id_carrier is set here because PS
    // resolves the order's carrier from the cart (#503).
    const prestashopCart: Record<string, unknown> = {
      id_customer: externalCustomerId,
      id_currency: externalCurrencyId,
      id_lang: externalLangId || DEFAULT_LANGUAGE_ID,
      id_carrier: externalCarrierId ?? DEFAULT_CARRIER_ID,
      associations: {
        cart_rows: {
          cart_row: cartRows,
        },
      },
    };

    // Add address IDs if provided
    if (externalShippingAddressId) {
      prestashopCart.id_address_delivery = externalShippingAddressId;
    }
    if (externalBillingAddressId) {
      prestashopCart.id_address_invoice = externalBillingAddressId;
    }
    // If only one address provided, use it for both delivery and invoice
    if (externalShippingAddressId && !externalBillingAddressId) {
      prestashopCart.id_address_invoice = externalShippingAddressId;
    }
    if (externalBillingAddressId && !externalShippingAddressId) {
      prestashopCart.id_address_delivery = externalBillingAddressId;
    }

    return prestashopCart;
  }
}
