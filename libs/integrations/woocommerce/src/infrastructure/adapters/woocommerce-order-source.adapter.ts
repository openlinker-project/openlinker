/**
 * WooCommerce Order Source Adapter
 *
 * Implements OrderSourcePort for WooCommerce REST API v3.
 * Uses modified_after watermark cursor - no event journal in WC.
 * Cursor key: woocommerce.orders.lastModifiedAfter
 *
 * @module libs/integrations/woocommerce/src/infrastructure/adapters
 * @implements {OrderSourcePort}
 */
import type {
  OrderSourcePort,
  OrderFeedInput,
  OrderFeedOutput,
  OrderFeedItem,
  IncomingOrder,
  IncomingOrderItem,
  IncomingOrderItemRef,
  IncomingOrderAddress,
  IncomingOrderTotals,
  OrderFeedEventType,
  PaymentMethod,
  PaymentStatus,
  OrderFeedBootstrap,
  OrderFeedDateBootstrap,
  PlatformPaymentMethodClassifier,
  OrderCustomerNoteWriter,
} from '@openlinker/core/orders';
import { BuyerMessageRefusedError, type OrderCustomerNotes } from '@openlinker/core/buyer-messages';
import {
  readSourceBuyerNote,
  decodeHtmlNoteText,
  readSourceBuyerTaxId,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  readPaymentMethodMap,
  resolveSourcePaymentMethod,
  toCodToCollect,
  OrderSyncStartUnavailableError,
} from '@openlinker/core/orders';
import {
  classifyWooCommerceGateway,
  deriveWooCommercePaymentMethod,
  readWooCommerceGatewayId,
} from './woocommerce-payment-method';
import type { Connection } from '@openlinker/core/identifier-mapping';
import type {
  ExecuteRefundCommand,
  RefundExecutionResult,
  RefundExecutor,
  RefundSourceReader,
  SourceRefundObservation,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';
import { executeWooCommerceRefund, listWooCommerceRefunds } from './order-source/woocommerce-refunds';
import type { IWooCommerceHttpClient } from '../http/woocommerce-http-client.interface';
import { WooCommerceHttpResponseException } from '../http/woocommerce-http-response.exception';
import { WooCommerceResourceNotFoundException } from '../../domain/exceptions/woocommerce-resource-not-found.exception';
import { normGmt } from '../utils/woocommerce-utils';
import type { WooCommerceConnectionConfig } from '../../domain/types/woocommerce-config.types';
import type {
  WooCommerceOrder,
  WooCommerceLineItem,
  WooCommerceBillingAddress,
  WooCommerceShippingAddress,
  WooCommerceOrderMetaData,
} from './order-source/woocommerce-order.types';

/**
 * Statuses in which a core COD order is dead (#3294): neither "paid" nor "pays
 * the courier" describes anything, so no `cod` claim is made. They fall through
 * to the ordinary status reading, which reports nothing for them.
 */
const COD_DEAD_STATUSES: ReadonlySet<string> = new Set(['cancelled', 'failed', 'trash']);

/**
 * Statuses in which a core COD order is already settled (#3294). A COD order
 * only reaches `completed` once the goods were delivered and the cash
 * collected, so nothing is left to collect and it must read as paid - otherwise
 * an `auto-on-paid` invoicing connection never issues for it and a label would
 * pre-fill an amount already taken. Falls through to the status fallback below,
 * which reports `paid`.
 */
const COD_SETTLED_STATUSES: ReadonlySet<string> = new Set(['completed']);

export class WooCommerceOrderSourceAdapter
  implements
    OrderSourcePort,
    OrderFeedBootstrap,
    OrderFeedDateBootstrap,
    PlatformPaymentMethodClassifier,
    RefundSourceReader,
    OrderCustomerNoteWriter
{
  private readonly logger = new Logger(WooCommerceOrderSourceAdapter.name);

  constructor(
    protected readonly httpClient: IWooCommerceHttpClient,
    private readonly connection: Connection,
  ) {}

  /** #4624 E2: the refunds WooCommerce holds for one order. */
  listRefunds(input: { externalOrderId: string }): Promise<SourceRefundObservation[]> {
    return listWooCommerceRefunds(this.httpClient, input.externalOrderId);
  }

  /**
   * Seconds the seeded cursor is moved behind the newest order's modification
   * time (#4228). WC treats `modified_after` as exclusive and has second
   * granularity, so an order written in the same second as the newest one would
   * otherwise fall behind the seed. Ingestion is idempotent, so a re-read of
   * the last moments is free.
   */
  private static readonly SEED_SAFETY_MARGIN_MS = 2000;

  /**
   * Where a fresh connection's feed should start (#4228).
   *
   * The newest order's modification time (minus a small margin), or null for a
   * shop with no orders. `orders.initialSyncFrom` is deliberately NOT consulted:
   * the operator choosing "from now" asked for the head, and returning that
   * older instant would import the very history they declined. The setting still
   * applies to the cursor-less "all orders" read in `listOrderFeed`. Errors
   * propagate so core retries the poll.
   */
  async headCursor(): Promise<string | null> {
    const orders = await this.httpClient.get<WooCommerceOrder[]>('/wp-json/wc/v3/orders', {
      per_page: 1,
      orderby: 'modified',
      order: 'desc',
    });
    const newest = orders[0];
    if (!newest) {
      return null;
    }

    const modifiedAt = new Date(normGmt(newest.date_modified_gmt, newest.date_modified));
    if (Number.isNaN(modifiedAt.getTime()) || modifiedAt.getTime() === 0) {
      throw new Error(
        `Cannot seed the order cursor: newest WooCommerce order ${String(newest.id)} has no readable modification time (connection: ${this.connection.id})`
      );
    }
    return new Date(
      modifiedAt.getTime() - WooCommerceOrderSourceAdapter.SEED_SAFETY_MARGIN_MS
    ).toISOString();
  }

  /**
   * Cursor at the start of `date` in GMT, so a connection the operator created
   * "from {date}" imports only orders modified since then (#4228). A bare date
   * means 00:00:00 GMT of that day; a full instant is used as given. The value
   * is the same `modified_after` GMT instant `listOrderFeed` resumes from.
   *
   * UTC, not the store's own day, on purpose: WooCommerce's REST API exposes the
   * site's UTC offset on no cheap, reliable read (`/settings/general` carries no
   * timezone, and the order's `date_*` fields are site-local with no offset), so
   * converting would mean guessing. A store east of GMT therefore starts its
   * chosen day up to a few hours late relative to its own clock.
   *
   * The operator's explicit choice wins over `orders.initialSyncFrom`, which
   * only applies to the cursor-less "all orders" read.
   *
   * @throws OrderSyncStartUnavailableError when `date` is not a real ISO date.
   */
  cursorForDate(date: string): Promise<string> {
    const value = date.trim();
    const bareDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
    // An instant with no zone is read as UTC, never in the worker's own timezone.
    const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
    const parsed = new Date(bareDay ? `${value}T00:00:00.000Z` : hasZone ? value : `${value.replace(' ', 'T')}Z`);
    // V8 rolls "2026-02-30" over to March 2nd instead of rejecting it, so a bare
    // day is checked against its own round trip.
    const unreal = Number.isNaN(parsed.getTime()) || (bareDay && !parsed.toISOString().startsWith(value));
    if (unreal) {
      return Promise.reject(
        new OrderSyncStartUnavailableError(
          `Cannot start the order feed from "${date}": expected an ISO date (connection: ${this.connection.id})`
        )
      );
    }
    return Promise.resolve(parsed.toISOString());
  }

  async listOrderFeed(input: OrderFeedInput): Promise<OrderFeedOutput> {
    this.logger.debug('Listing WooCommerce order feed', {
      connectionId: this.connection.id,
      fromCursor: input.fromCursor ?? 'none',
      limit: input.limit,
    });

    const params: Record<string, string | number | boolean> = {
      per_page: input.limit,
      orderby: 'modified',
      order: 'asc',
    };

    if (input.fromCursor) {
      params.modified_after = input.fromCursor;
      // The cursor is a GMT timestamp (date_modified_gmt, Z-normalized). WC
      // interprets modified_after in the SITE's local timezone unless this flag
      // is set - so without it, orders modified in the local-offset window are
      // silently skipped for shops west of GMT (the cursor has already advanced).
      params.dates_are_gmt = true;
    } else {
      const config = (this.connection.config ?? {}) as unknown as WooCommerceConnectionConfig;
      const initial = config.orders?.initialSyncFrom;
      if (initial) {
        params.modified_after = new Date(initial).toISOString();
        params.dates_are_gmt = true;
      }
      // No modified_after = fetch all historical orders (intentional boot behaviour)
    }

    const orders = await this.httpClient.get<WooCommerceOrder[]>(
      '/wp-json/wc/v3/orders',
      params,
    );

    if (orders.length === 0) {
      return { items: [], nextCursor: input.fromCursor ?? null };
    }

    // Cursor computed over ALL orders before filtering - prevents cursor freeze
    // when every item is filtered out by eventTypes.
    // Known watermark edge: WC treats modified_after as exclusive, so an order
    // modified within the same second as the committed cursor (after the page
    // was read) can be skipped. Second-granularity risk accepted - the §904-style
    // reconciliation re-pull heals it on the next change to that order.
    const stamps = orders.map((o) => normGmt(o.date_modified_gmt, o.date_modified));
    const newest = stamps.reduce<string | null>((acc, ts) => (!acc || ts > acc ? ts : acc), null);
    let nextCursor = newest;
    // A full page whose tail shares the newest second may not hold every order of
    // that second, and WC's modified_after is exclusive, so the rest would be
    // skipped. Step the cursor one second back so they are re-read next time
    // (ingestion dedupes by eventKey). If the whole page is one second there is
    // nothing earlier to step back to without re-reading the same page for ever,
    // so the cursor stays put.
    if (newest !== null && orders.length >= input.limit) {
      const tied = stamps.filter((ts) => ts === newest).length;
      if (tied > 1 && tied < stamps.length) {
        nextCursor = new Date(Date.parse(newest) - 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      }
    }

    const items: OrderFeedItem[] = orders.map((o) => {
      const occurredAt = normGmt(o.date_modified_gmt, o.date_modified);
      const createdAt = normGmt(o.date_created_gmt, o.date_created);
      return {
        externalOrderId: String(o.id),
        eventType: mapWooCommerceEventType(o.status, occurredAt === createdAt, wasCompleted(o)),
        occurredAt,
        // occurredAt is part of the key so two modifications WITHOUT a status
        // change (e.g. an address edit) still produce distinct events instead
        // of colliding on `${id}:${status}` in downstream dedup.
        eventKey: `${o.id}:${o.status}:${occurredAt}`,
      };
    });

    const { eventTypes } = input;
    const filtered = eventTypes ? items.filter((i) => eventTypes.includes(i.eventType)) : items;

    return { items: filtered, nextCursor: nextCursor ?? input.fromCursor ?? null };
  }

  /**
   * What WooCommerce itself says a gateway id means (#3774): `cod` and `bacs`,
   * `unknown` for every plugin slug. The discovery read uses it to tell which
   * gateways an operator may map, and `getOrder` resolves through the same
   * classification, so the two cannot disagree.
   */
  classifyPlatformPaymentMethod(sourcePaymentMethod: string): PaymentMethod {
    return classifyWooCommerceGateway(sourcePaymentMethod);
  }

  /**
   * The order's notes for the customer (#3608). WooCommerce passes no buyer
   * messages, but an order note marked `customer_note` is shown to the buyer
   * in their account and emailed when the shop's customer-note email is on.
   * Private notes are left out: they are the shop's own.
   */
  async getOrderCustomerNotes(input: { externalOrderId: string }): Promise<OrderCustomerNotes> {
    const notes = await this.httpClient.get<WooCommerceOrderNote[]>(
      `/wp-json/wc/v3/orders/${encodeURIComponent(input.externalOrderId)}/notes`,
      { type: 'customer' }
    );
    return {
      mode: 'append',
      notes: notes
        .filter((n) => n.customer_note === true)
        .map((n) => ({
          text: n.note ?? '',
          createdAt: n.date_created_gmt || n.date_created ? normGmt(n.date_created_gmt ?? '', n.date_created ?? '') : null,
        }))
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')),
      privateNote: null,
    };
  }

  async writeOrderCustomerNote(input: { externalOrderId: string; text: string }): Promise<void> {
    try {
      await this.httpClient.post(
        `/wp-json/wc/v3/orders/${encodeURIComponent(input.externalOrderId)}/notes`,
        { note: input.text, customer_note: true }
      );
    } catch (error) {
      if (error instanceof WooCommerceHttpResponseException && error.statusCode >= 400 && error.statusCode < 500) {
        throw new BuyerMessageRefusedError('channel-refused', error.shopMessage ?? null);
      }
      throw error;
    }
  }

  async getOrder(input: { externalOrderId: string }): Promise<IncomingOrder> {
    const { externalOrderId } = input;

    // WC order IDs are always positive integers.
    // Reject anything else before URL construction to prevent path issues.
    if (!/^\d+$/.test(externalOrderId)) {
      throw new WooCommerceResourceNotFoundException(
        `WooCommerce order not found: ${externalOrderId}`,
        'Order',
        externalOrderId,
        this.connection.id,
      );
    }

    this.logger.debug('Fetching WooCommerce order', {
      connectionId: this.connection.id,
      externalOrderId,
    });

    let order: WooCommerceOrder;
    try {
      order = await this.httpClient.get<WooCommerceOrder>(
        `/wp-json/wc/v3/orders/${externalOrderId}`,
      );
    } catch (error) {
      if (error instanceof WooCommerceHttpResponseException && error.statusCode === 404) {
        throw new WooCommerceResourceNotFoundException(
          `WooCommerce order not found: ${externalOrderId} on connection ${this.connection.id}`,
          'Order',
          externalOrderId,
          this.connection.id,
        );
      }
      // WooCommerceUnauthorizedException (401/403) → auth failure classifier
      // WooCommerceNetworkException → retry classifier
      // WooCommerceHttpResponseException (5xx) → retry classifier
      throw error;
    }

    // How the buyer pays (#3294): only WooCommerce core's own gateway ids are
    // evidence on their own. For any other id the operator's own map (#3774) may
    // say what the plugin means; an id WooCommerce defines is never overridden.
    // The id is also reported verbatim as the identifier an operator maps. The
    // status below reads the RESOLVED method, so a gateway mapped to COD gets
    // the COD status and amount a core COD order does, not a `paid` read off
    // its `processing` status.
    const gatewayId = readWooCommerceGatewayId(order);
    const { method: paymentMethod } = resolveSourcePaymentMethod({
      platformMethod:
        gatewayId === undefined ? PAYMENT_METHOD.Unknown : classifyWooCommerceGateway(gatewayId),
      sourcePaymentMethod: gatewayId,
      map: readPaymentMethodMap(this.connection.config),
    });

    return {
      externalOrderId,
      orderNumber: order.number,
      status: order.status,
      ...(() => {
        const paymentStatus = deriveWooCommercePaymentStatus(order, paymentMethod);
        // The courier collects the whole order on delivery (#3294): nothing is
        // paid in advance on a COD order and WooCommerce states no separate
        // amount to collect, so it is the order's gross `total` (which, unlike
        // the net line prices, includes tax and fees). Only while the order is
        // reported `cod` - a COD order WooCommerce records as paid has nothing
        // left to collect, and a dead one carries no claim at all.
        const codToCollect =
          paymentStatus === PAYMENT_STATUS.Cod
            ? toCodToCollect(roundCurrency(Number(order.total)), order.currency)
            : undefined;
        return {
          ...(paymentStatus === undefined ? {} : { paymentStatus }),
          ...(codToCollect === undefined ? {} : { codToCollect }),
        };
      })(),
      paymentMethod,
      ...(gatewayId !== undefined && { sourcePaymentMethod: gatewayId }),
      ...(gatewayId !== undefined &&
        order.payment_method_title !== undefined &&
        order.payment_method_title.trim() !== '' && {
          sourcePaymentMethodLabel: order.payment_method_title.trim(),
        }),
      // Checkout note (#3538): core reports `''` for none (asserted none), and
      // a payload without the key is unknown, never "no note".
      ...(order.customer_note === undefined
        ? {}
        : { buyerNote: readSourceBuyerNote(decodeHtmlNoteText(order.customer_note)) ?? null }),
      customerExternalId: order.customer_id > 0 ? String(order.customer_id) : undefined,
      customerEmail: order.billing.email || undefined,
      items: order.line_items.map(mapLineItem),
      totals: mapTotals(order),
      shippingAddress: mapShippingAddress(order.shipping),
      billingAddress: mapBillingAddress(order.billing, order.meta_data),
      // Delivery-method label (#1776): mapped from the first shipping line's
      // `method_title` whenever the order carries one, so the orders list/detail
      // delivery-method label populates.
      shipping: order.shipping_lines[0]
        ? {
            methodId: order.shipping_lines[0].method_id,
            methodName: order.shipping_lines[0].method_title,
          }
        : undefined,
      // Ship-by / dispatch deadline (#1776): WooCommerce core orders expose no
      // dispatch / ship-by SLA (only date_created/modified/paid/completed), so
      // `dispatchTime` is intentionally unmapped and the derived ship-by stays
      // blank by design - no fabrication. Only sources with a per-order dispatch
      // window (Allegro) populate ship-by.
      // date_created is the buyer-placement instant (checkout, admin, or REST
      // creation all set it at the same instant) - the buyer-placed time
      // (#926), mirroring the PrestaShop adapter's date_add mapping. Unlike
      // createdAt (which falls through normGmt's epoch sentinel when both
      // fields are absent - fine for bookkeeping timestamps), placedAt feeds
      // invoicing's saleDate (P_6 on a submitted KSeF FA(3)), so it must stay
      // undefined rather than resolve to 1970-01-01 when the wire shape omits
      // both date fields - mirrors the PrestaShop adapter's date_add guard.
      ...(order.date_created_gmt || order.date_created
        ? { placedAt: normGmt(order.date_created_gmt, order.date_created) }
        : {}),
      createdAt: normGmt(order.date_created_gmt, order.date_created),
      updatedAt: normGmt(order.date_modified_gmt, order.date_modified),
    };
  }
}

// ─── module-level helpers (not exported) ────────────────────────────────────

function wasCompleted(order: Pick<WooCommerceOrder, 'date_completed_gmt' | 'date_completed'>): boolean {
  const at = order.date_completed_gmt ?? order.date_completed;
  return typeof at === 'string' && at.trim().length > 0;
}

function mapWooCommerceEventType(status: string, isNew: boolean, completed: boolean): OrderFeedEventType {
  const s = status.toLowerCase();
  // WC `failed` is a recoverable *payment* failure (the order itself is not
  // cancelled), so it maps to `updated` rather than `cancelled` - otherwise a
  // transient payment hiccup would cancel the destination order. Only the
  // genuinely-terminal `cancelled`/`refunded` statuses map to `cancelled`.
  //
  // Except a refund of an order that was already completed: that is a return,
  // and the store restocks it itself. As a cancellation OpenLinker set
  // cancelledAt and enqueued a marketplace stock restore on top of the store's
  // own (live run 2026-12-21, #4624).
  if (s === 'refunded' && completed) return 'updated';
  if (s === 'cancelled' || s === 'refunded') return 'cancelled';
  if (s === 'processing') return 'paid';
  if (isNew) return 'created';
  return 'updated';
}

/**
 * What this WooCommerce order says about the MONEY.
 *
 * ## Why it exists
 *
 * This adapter reported no `paymentStatus` at all, and an `auto-on-paid`
 * connection reads exactly that field - so a WooCommerce sale never issued an
 * invoice or a receipt, never produced a warehouse release, and never moved
 * stock, silently and with no block reason, because "not paid yet" is
 * legitimately not a block. The same gap was found and fixed on the PrestaShop
 * source in the same change (#3365).
 *
 * ## `date_paid` is the evidence; the status is the fallback
 *
 * WooCommerce stamps `date_paid` when a gateway confirms payment, so its
 * presence is the store's own answer rather than a reading of a label. It is
 * not universal - a store settling orders by hand, or a plugin that skips the
 * stamp, leaves it null on an order the merchant considers paid - so the two
 * core statuses that mean money arrived stand in for it.
 *
 * ## It reports `'paid'` or NOTHING, and the silence is load-bearing
 *
 * A first version returned `'awaiting'` for the core unpaid statuses. That is
 * true about the store and wrong about OpenLinker, because
 * `DISPATCH_BLOCKING_PAYMENT_STATUSES` holds `awaiting` and `refunded` - either
 * one REFUSES a label with a 422 - and the label form hides its manual
 * cash-on-delivery amount field for any status other than unknown or `cod`.
 * Both were explicitly load-bearing on this source reporting NOTHING; the
 * form's own docblock names WooCommerce among the sources that "keep the
 * manual-COD path".
 *
 * WooCommerce cannot express cash on delivery here either: the method is
 * `payment_method`, a free-text slug a plugin chooses. So an unpaid COD order
 * would report `'awaiting'` and OpenLinker would refuse to ship it until it was
 * paid, while the buyer pays the courier on delivery - a deadlock with no
 * escape state. `'cancelled'` and `'failed'` would block a re-dispatch for the
 * same reason.
 *
 * The rule is about the SOURCE's vocabulary rather than about the gate: a
 * source that cannot distinguish "unpaid, prepay expected" from "unpaid, pays
 * the courier" must not report a status that assumes the first. `'paid'` blocks
 * nothing and is the only value the auto-issue gate needs.
 *
 * A status this adapter has never seen answers nothing for a second reason: a
 * plugin's own word is not evidence about anybody's money.
 *
 * ## The one gateway that CAN be named: core cash on delivery (#3294)
 *
 * The paragraph above says WooCommerce cannot express cash on delivery, and
 * that stays true of the free-text `payment_method` slugs plugins choose. The
 * core `cod` gateway is the exception - its id is fixed and its meaning is not
 * in doubt. And it matters here for a reason the original rule could not see:
 * a core COD order is created `processing`, so the status fallback below used
 * to read it as `paid`, and the shipment gate then STRIPPED the cash-on-delivery
 * amount from its label while the label form hid the COD field. An unpaid order
 * the courier must collect on was being reported as already paid.
 *
 * So a core `cod` order reports `cod` (dispatch permitted, nothing blocked) -
 * unless WooCommerce itself stamped a payment date, which is the store's own
 * statement that the money has arrived and stays the strongest evidence. The
 * rule still never reports `awaiting`: COD is non-blocking, and everything else
 * about the order is read exactly as before.
 */
export function deriveWooCommercePaymentStatus(
  order: Pick<WooCommerceOrder, 'status' | 'date_paid' | 'date_paid_gmt' | 'payment_method'>,
  // The method AFTER the operator map (#3774). Defaults to what the platform
  // says about the order's own gateway id, so every pre-#3774 caller is
  // unchanged.
  paymentMethod: PaymentMethod = deriveWooCommercePaymentMethod(order)
): PaymentStatus | undefined {
  const status = order.status.toLowerCase();
  // Withheld, not reported: `refunded` is a dispatch-blocking status, and the
  // money question a refund raises is not one this seam should answer with a
  // value that refuses a label.
  if (status === 'refunded') {
    return undefined;
  }
  const paidAt = order.date_paid_gmt ?? order.date_paid;
  if (typeof paidAt === 'string' && paidAt.trim().length > 0) {
    return PAYMENT_STATUS.Paid;
  }
  if (
    paymentMethod === PAYMENT_METHOD.CashOnDelivery &&
    !COD_DEAD_STATUSES.has(status) &&
    !COD_SETTLED_STATUSES.has(status)
  ) {
    return PAYMENT_STATUS.Cod;
  }
  if (status === 'processing' || status === 'completed') {
    return PAYMENT_STATUS.Paid;
  }
  return undefined;
}

function mapLineItem(item: WooCommerceLineItem): IncomingOrderItem {
  const productRef: IncomingOrderItemRef =
    item.variation_id > 0
      ? { type: 'variant', externalId: String(item.variation_id) }
      : item.product_id > 0
        ? { type: 'product', externalId: String(item.product_id) }
        : item.sku
          ? { type: 'sku', externalId: item.sku }
          : { type: 'sku', externalId: String(item.id) };

  return {
    id: String(item.id),
    productRef,
    quantity: item.quantity,
    price: roundCurrency(Number(item.price)),
    sku: item.sku || undefined,
    name: item.name || undefined,
    imageUrl: item.image?.src || undefined,
    ...toUnitPriceGross(item),
  };
}

/**
 * The gross UNIT price for a WooCommerce line (#3365).
 *
 * WooCommerce reports LINE totals net (`total`) with the tax beside them
 * (`total_tax`), and no gross unit price of its own - unlike PrestaShop, which
 * stores `unit_price_tax_incl` directly. So this sums two figures the platform
 * reported and divides by the quantity. Both operations are what ADR-063 § 5
 * permits; what it forbids is `net * (1 + rate)`, and no rate is read here.
 *
 * Dividing is also what makes the result faithful to a DISCOUNTED line: `total`
 * is post-discount, so `unitPriceGross * quantity` reproduces what the buyer
 * actually paid, which `price` (the pre-discount unit price) would not.
 *
 * Returns nothing - never a zero - when `total_tax` is absent or either side is
 * unreadable, and when the quantity is not a positive number. An absent tax
 * component silently read as zero would label a net figure gross, and a
 * non-positive quantity has no unit price to speak of.
 */
function toUnitPriceGross(item: WooCommerceLineItem): { unitPriceGross?: number } {
  if (item.total_tax === undefined) {
    return {};
  }
  const lineNet = Number(item.total);
  const lineTax = Number(item.total_tax);
  if (!Number.isFinite(lineNet) || !Number.isFinite(lineTax)) {
    return {};
  }
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
    return {};
  }
  return { unitPriceGross: roundCurrency((lineNet + lineTax) / item.quantity) };
}

function mapBaseAddress(
  addr: WooCommerceShippingAddress | WooCommerceBillingAddress,
): Omit<IncomingOrderAddress, 'phone'> {
  return {
    firstName: addr.first_name || undefined,
    lastName: addr.last_name || undefined,
    company: addr.company || undefined,
    address1: addr.address_1,
    address2: addr.address_2 || undefined,
    city: addr.city,
    state: addr.state || undefined,
    postalCode: addr.postcode,
    country: addr.country,
  };
}

function mapShippingAddress(addr: WooCommerceShippingAddress): IncomingOrderAddress {
  return mapBaseAddress(addr);
}

/**
 * Best-effort VAT-number meta_data keys (#2822). WooCommerce core carries no
 * native tax-id field on an order; these are the keys the most common VAT
 * plugins write onto `meta_data`:
 * - `"VAT Number"` - Aelia "EU VAT Number"
 *   (https://github.com/aelia-co/woocommerce-eu-vat-number).
 * - `_billing_eu_vat_number`, `_vat_number` - other common WC VAT-field
 *   plugins/checkout-field builders.
 *
 * First non-blank match wins. This list is deliberately non-exhaustive - a
 * store running an unlisted plugin reads as unknown (`undefined`), never a
 * false asserted-none. An operator has no way to extend this list today; a
 * per-connection `config` key is the obvious follow-up if this proves too
 * narrow.
 *
 * Exported (#3471 item 5, decided) so the order-PROCESSOR side
 * (`WooCommerceOrderProcessorAdapter.mapAddress`) can write an OL-created
 * order's buyer tax id under this list's FIRST key - one list, one place
 * that decides which meta_data key means "buyer tax id" for both the read
 * and the write direction.
 */
export const WOOCOMMERCE_VAT_META_KEY_ALLOWLIST = [
  'VAT Number',
  '_billing_eu_vat_number',
  '_vat_number',
] as const;

function readBillingTaxIdFromMetaData(
  metaData: WooCommerceOrderMetaData[] | undefined
): string | undefined {
  if (!metaData) {
    return undefined;
  }
  for (const key of WOOCOMMERCE_VAT_META_KEY_ALLOWLIST) {
    const entry = metaData.find((m) => m.key === key);
    // `value` is arbitrary JSON on the wire (#2824 review) - a plugin
    // writing an array/object under an allowlisted key must read as
    // unknown, never throw and fail the whole order ingestion.
    if (entry && typeof entry.value === 'string' && entry.value) {
      return entry.value;
    }
  }
  return undefined;
}

function mapBillingAddress(
  addr: WooCommerceBillingAddress,
  metaData?: WooCommerceOrderMetaData[]
): IncomingOrderAddress {
  return {
    ...mapBaseAddress(addr),
    phone: addr.phone || undefined,
    taxId: readSourceBuyerTaxId(readBillingTaxIdFromMetaData(metaData)),
  };
}

function mapTotals(order: WooCommerceOrder): IncomingOrderTotals {
  const total = Number(order.total);
  const tax = Number(order.total_tax);
  const shipping = Number(order.shipping_total);
  // Sum line_items[].total directly - avoids absorbing fee_lines into the
  // product subtotal. WC total includes fee_lines, so total−tax−shipping
  // overstates the product subtotal for fee-bearing orders.
  const subtotal = order.line_items.reduce((sum, item) => sum + Number(item.total), 0);
  return {
    subtotal: roundCurrency(subtotal),
    tax: roundCurrency(tax),
    shipping: roundCurrency(shipping),
    total: roundCurrency(total),
    currency: order.currency,
    // `line_items[].price` (mapped onto `OrderItem.price`) is net - WooCommerce
    // reports `total_tax` as a separate amount rather than folding it into the
    // line price (#2440). This governs the ADR-063 net-sales tax-rate path -
    // do NOT flip it to describe `total`, which is a different, genuinely
    // gross figure (#2836, mirroring PrestaShop's identical split, #2829).
    //
    // #2835 audit: this identically makes every WooCommerce order refused by
    // `invoicing`/`fiscalization`'s net-priced-order guard
    // (`describeNetPricedOrderRefusal`, `@openlinker/core/sales-documents`) -
    // the same permanent limitation PrestaShop's net line prices hit, for the
    // same reason (core may never compute tax to convert net to gross).
    taxTreatment: 'exclusive',
    // `total` (above, from `order.total`) IS genuinely gross - unlike the
    // line prices, it is never net for a WooCommerce order. Asserted
    // independently of `taxTreatment` so an `orderTotalGross` sales-document
    // rule condition can trust it without also relabeling the (still net)
    // line prices as gross (#2836).
    totalTaxTreatment: 'inclusive',
    // #3365: gross shipping, so a fiscal document's shipping line carries what
    // the buyer paid rather than the net figure `shipping` holds. Summing two
    // amounts WooCommerce itself reported is not computing tax (ADR-063 § 5
    // permits grouping and division; it forbids `net * (1 + rate)`), and
    // nothing here reads a rate. Left ABSENT when `shipping_tax` is missing or
    // unreadable - an absent component must not be silently read as zero tax,
    // which would publish a net figure while claiming it was gross.
    ...(((): { shippingGross?: number } => {
      const shippingTax = Number(order.shipping_tax);
      if (order.shipping_tax === undefined || !Number.isFinite(shippingTax)) {
        return {};
      }
      return Number.isFinite(shipping)
        ? { shippingGross: roundCurrency(shipping + shippingTax) }
        : {};
    })()),
    ...(((): { shippingTaxRate?: string } => {
      const rate = readShippingTaxRate(order);
      return rate !== undefined ? { shippingTaxRate: rate } : {};
    })()),
  };
}

/**
 * The one VAT rate WooCommerce charged on delivery, as a percent code.
 *
 * Read from the `tax_lines` that actually carry a non-zero
 * `shipping_tax_total`; exactly one distinct rate yields it, none or several
 * yield `undefined` (a delivery taxed at two rates has no single code, and
 * guessing one would state a rate the shop did not charge - ADR-063).
 */
export function readShippingTaxRate(order: WooCommerceOrder): string | undefined {
  const rates = new Set<string>();
  for (const line of order.tax_lines ?? []) {
    const shippingTax = Number(line.shipping_tax_total);
    if (!Number.isFinite(shippingTax) || shippingTax === 0) continue;
    const percent = line.rate_percent;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) {
      return undefined;
    }
    rates.add(String(Number(percent.toFixed(3))));
  }
  return rates.size === 1 ? [...rates][0] : undefined;
}

function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * The order source on a connection with `refundsEnabled: true` (#4624 E2): also
 * a `RefundExecutor`, so a refund confirmed in OpenLinker is sent to WooCommerce
 * instead of only recorded. A separate class rather than a flag, because core
 * detects the capability by the method's presence.
 */
export class WooCommerceRefundingOrderSourceAdapter
  extends WooCommerceOrderSourceAdapter
  implements RefundExecutor
{
  executeRefund(command: ExecuteRefundCommand): Promise<RefundExecutionResult> {
    return executeWooCommerceRefund(this.httpClient, command);
  }
}

/** The slice of a WooCommerce order note this adapter reads. */
interface WooCommerceOrderNote {
  id: number;
  note?: string;
  customer_note?: boolean;
  date_created?: string;
  date_created_gmt?: string;
}
