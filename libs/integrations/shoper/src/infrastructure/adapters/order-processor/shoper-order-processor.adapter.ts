/**
 * Shoper Order Processor Adapter
 *
 * Implements `OrderProcessorManagerPort` for Shoper: resolves the Shoper user
 * (`ShoperCustomerProvisioner`), then creates the order header (`POST /orders`)
 * and one line per item (`POST /order-products`), priced at what the buyer paid
 * (ADR-014). Returns the Shoper-native order id, never an internal id (#909).
 *
 * **Everything is resolved before the first write.** Shoper decrements stock as
 * each line is created, so a failure discovered halfway leaves a half-built
 * order that has already moved stock. Variants, taxes, the three required ids
 * (shipping / payment / status), the currency and the prices are therefore all
 * settled first; the only failures left after the header exists are the shop's
 * own.
 *
 * **Stock (#3695).** Shoper removes stock itself when a line is created. This adapter
 * never writes stock for an order it creates and never compensates.
 *
 * **Idempotency.** Shoper has none of its own (SPIKE-3638 O5). `OrderSyncService`
 * holds the per-(order, destination) lock and skips on a recorded mapping; this
 * adapter closes the window that leaves (created on Shoper, mapping never
 * written) by looking the order up through its `notes_priv` marker first.
 *
 * **A half-built order is cleaned up, not left.** If a line fails after the
 * header exists, the header is deleted (live: this restores the stock the lines
 * took). If even that fails, `ShoperPartialOrderException` carries the order id;
 * the retry finds that header by its marker, deletes it and recreates.
 *
 * The buyer email comes from `order.metadata.buyerEmail` (`OrderSyncService`
 * fills it from the source order's `customerEmail`, #948).
 *
 * **Lifecycle writeback (#3643).** As an order participant the adapter
 * implements `OrderStatusWriteback` by delegating to `ShoperOrderStatusWriter`,
 * which the order source shares: `dispatched` becomes a Shoper parcel carrying
 * the tracking number, `cancelled` / `in-progress` move the order's status.
 * Partial shipment is not expressed: the event carries no lines, so the parcel
 * ships the whole remainder.
 *
 * **Fulfillment read-back (#834).** `FulfillmentStatusReader` reports a sent
 * parcel as dispatched and a cancelled status as cancelled, for the branch-1
 * shipment projection.
 *
 * **Contact refresh (#3814 review).** `OrderContactRefresher` replaces the
 * placeholder phone an order had to be created with (see
 * {@link SHOPER_PHONE_PLACEHOLDER}) once the source provides the real one.
 *
 * @module libs/integrations/shoper/src/infrastructure/adapters/order-processor
 * @implements {OrderProcessorManagerPort}
 * @implements {OrderStatusWriteback}
 * @implements {FulfillmentStatusReader}
 * @implements {OrderCreateStockEffect}
 * @implements {OrderContactRefresher}
 */
import type { Connection, IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import type { IMappingConfigService } from '@openlinker/core/mappings';
import { FULFILLMENT_STATUS, resolveDestinationLineIds } from '@openlinker/core/orders';
import { minorUnitExponentFor } from '@openlinker/core/sales-documents';
import type {
  DestinationOptionsReader,
  FulfillmentStatusReader,
  FulfillmentStatusSnapshot,
  MappingOption,
  OrderContactRefresher,
  OrderCreate,
  OrderItem,
  OrderCreateStockEffect,
  OrderLifecycleEvent,
  OrderProcessorManagerPort,
  OrderRef,
  OrderStatusWriteback,
  OrderWritebackResult,
} from '@openlinker/core/orders';
import { Logger } from '@openlinker/shared/logging';

import { ShoperNetworkError } from '../../../domain/exceptions/shoper-network.error';
import { ShoperApiError } from '../../../domain/exceptions/shoper-api.error';
import { ShoperDuplicateOrderException } from '../../../domain/exceptions/shoper-duplicate-order.exception';
import { ShoperOrderModifiedException } from '../../../domain/exceptions/shoper-order-modified.exception';
import { ShoperNotMappedException } from '../../../domain/exceptions/shoper-not-mapped.exception';
import { ShoperOrderUnbuildableException } from '../../../domain/exceptions/shoper-order-unbuildable.exception';
import { ShoperPartialOrderException } from '../../../domain/exceptions/shoper-partial-order.exception';
import type { ShoperOrderDefaults } from '../../../domain/types/shoper-config.types';
import type { PreparedShoperOrder } from '../../../domain/types/shoper-order-prepare.types';
import type {
  ShoperOrderContact,
  ShoperOrderContactUpdate,
  ShoperOrderCreateRequest,
  ShoperOrderRef,
  ShoperOrderProductCreateRequest,
  ShoperOrderShipping,
} from '../../../domain/types/shoper-api.types';
import type { ShoperHttpClient } from '../../http/shoper-http-client';
import { mapShoperOrderStatus } from '../../mappers/shoper-incoming-order.mapper';
import { isShoperParcelSent, normalizeTrackingNumber } from '../../mappers/shoper-parcel.mapper';
import {
  expectedOrderSum,
  findShoperTaxForRate,
  mapShoperOrderAddress,
  resolveGrossUnitPrice,
} from '../../mappers/shoper-order.mapper';
import {
  orderMarker,
  readBuyerEmail,
  readDefaults,
  readId,
  requireDefault,
  toPositiveInt,
} from '../../mappers/shoper-order-input.mapper';
import type { ShoperCustomerProvisioner } from '../../provisioners/shoper-customer.provisioner';
import { listShoperMappingOptions } from '../../readers/shoper-mapping-options.reader';
import { readShoperOrderParcels } from '../../readers/shoper-order-parcels.reader';
import { ShoperOrderReferenceProvider } from '../../shop-context/shoper-order-reference.provider';
import type { ShoperShopContextProvider } from '../../shop-context/shoper-shop-context.provider';
import type { ShoperParcelShippingRefusalProvider } from '../../shop-context/shoper-parcel-shipping-refusal.provider';
import { ShoperOrderStatusWriter } from '../order-status/shoper-order-status-writer';
import type { ShoperOrderOptionsProvider } from '../../shop-context/shoper-order-options.provider';
import type { ShoperTaxTableProvider } from '../../shop-context/shoper-tax-table.provider';

/** Shoper rounds to cents, so a smaller gap is not a real mismatch. */
const SUM_TOLERANCE = 0.011;

/**
 * Sent when the source order carries no phone. Shoper refuses an empty phone and
 * also validates its format: all zeros and too-short values are rejected (live,
 * 26 Oct 2026), while this value passes for PL, DE and CZ addresses. In Poland a
 * leading 1 is never a subscriber number, so it cannot reach a real person.
 */
export const SHOPER_PHONE_PLACEHOLDER = '100000000';

/**
 * The order note that explains the placeholder to whoever opens the order in
 * Shoper. The placeholder is written back: on the next sync after the
 * marketplace provides the phone (for Allegro, once the order is paid),
 * `refreshOrderContact` replaces it and clears this note - but only while the
 * shop order still carries the placeholder and this exact note, so an operator
 * who fixed either by hand keeps their version.
 */
export const SHOPER_PHONE_PLACEHOLDER_NOTE =
  `Phone number ${SHOPER_PHONE_PLACEHOLDER} is a placeholder: the marketplace did not provide the buyer's phone (for example, the order was not paid yet). It is replaced automatically once the marketplace provides the phone.`;

/**
 * The buyer's phone as the source reports it: billing first, then delivery,
 * each with the other as its fallback address (the same pairing the create
 * uses). Blank counts as absent.
 */
function readSourcePhone(order: OrderCreate): string | undefined {
  const billing = order.billingAddress ?? order.shippingAddress;
  const delivery = order.shippingAddress ?? order.billingAddress;
  return billing?.phone?.trim() || delivery?.phone?.trim() || undefined;
}

export class ShoperOrderProcessorAdapter
  implements
    OrderProcessorManagerPort,
    DestinationOptionsReader,
    OrderStatusWriteback,
    FulfillmentStatusReader,
    OrderCreateStockEffect,
    OrderContactRefresher
{
  private readonly logger = new Logger(ShoperOrderProcessorAdapter.name);
  private readonly statusWriter: ShoperOrderStatusWriter;

  constructor(
    private readonly client: ShoperHttpClient,
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly customerProvisioner: ShoperCustomerProvisioner,
    private readonly taxTable: ShoperTaxTableProvider,
    private readonly options: ShoperOrderOptionsProvider,
    private readonly shopContext: ShoperShopContextProvider,
    private readonly connection: Connection,
    private readonly mappingConfig?: IMappingConfigService,
    /**
     * Connections already warned that their shop keeps its own stock. Owned by the
     * factory so it spans the per-resolution adapters of ONE plugin instance
     * (a fresh adapter is built per `getCapabilityAdapter` call) without being
     * process-global state.
     */
    private readonly warnedStockFlagConnections: Set<string> = new Set<string>(),
    /**
     * The shop's status table. The factory passes the cache-backed instance it
     * shares with the order source; the default (no cache) serves a bare build.
     */
    private readonly reference: ShoperOrderReferenceProvider = new ShoperOrderReferenceProvider(client),
    /** Shared with the order source by the factory, so both roles remember one shop's refused parcel methods. */
    parcelShippingRefusals?: ShoperParcelShippingRefusalProvider,
  ) {
    this.statusWriter = new ShoperOrderStatusWriter(client, connection, reference, parcelShippingRefusals);
  }

  /**
   * `OrderCreateStockEffect`: whether the order this adapter just created
   * lowered the shop's stock. Answered from the shop's own
   * `shopping_update_stock_on_buy` setting (the same cached context
   * `warnIfShopKeepsStock` reads), not a platform-wide claim: with it off the
   * shop kept its stock, so core must keep the order's holds rather than
   * consume them as already absorbed.
   */
  async lowersStockOnOrderCreate(): Promise<boolean> {
    const context = await this.shopContext.get();
    return context.decrementsStockOnOrder;
  }

  async createOrder(order: OrderCreate): Promise<OrderRef> {
    // Phase 1 - resolve everything; nothing is written yet except the user.
    const prepared = await this.prepare(order);

    // Shoper has no idempotency of its own (SPIKE-3638 O5), and core's per-order
    // lock only covers the window it can see: a create that succeeded on Shoper
    // whose mapping write then failed leaves a retry with nothing to skip on.
    // The marker we write on every order closes that window (see `recoverExisting`).
    const existing = await this.recoverExisting(
      prepared.marker,
      prepared.lines.length,
      prepared.header.status_id,
    );
    if (existing !== null) {
      return { orderId: existing };
    }


    const userId = await this.resolveCustomer(order);

    // Phase 2 - header, then lines.
    const created = await this.client.post<unknown>('/orders', { ...prepared.header, user_id: Number(userId) });
    const orderId = readId(created.data);
    if (orderId === null) {
      throw new ShoperOrderUnbuildableException(
        this.connection.id,
        'Shoper accepted POST /orders but returned no order id',
      );
    }

    let linesCreated = 0;
    try {
      for (const line of prepared.lines) {
        await this.client.post<unknown>('/order-products', { ...line, order_id: Number(orderId) });
        linesCreated += 1;
      }
    } catch (error) {
      throw await this.rollBack(orderId, linesCreated, prepared.lines.length, error);
    }

    // Diagnostics only: the order already exists, so a failure reading the shop
    // context must not fail (and so retry) a create that succeeded.
    try {
      await this.warnIfShopKeepsStock(order);
    } catch (error) {
      this.logger.debug(
        `Could not check the Shoper stock flag after creating order ${orderId} ` +
          `(connection: ${this.connection.id}): ${String(error)}`,
      );
    }
    this.warnOnSumMismatch(order, prepared, orderId);
    return { orderId };
  }

  /**
   * `OrderContactRefresher`: replace the placeholder phone on an order this
   * adapter created before the source knew the buyer's phone.
   *
   * Only the placeholder is replaced. An address whose phone is anything else
   * (the real number, or one an operator typed in) is left alone, and the
   * remark is cleared only when it is still exactly
   * {@link SHOPER_PHONE_PLACEHOLDER_NOTE}, so operator-written notes survive.
   *
   * Cost: nothing when the incoming order still has no phone; otherwise one
   * `GET /orders/:id` per call (core asks on every re-ingestion of an order
   * already in the shop), plus one `PUT` only when a placeholder is found.
   */
  async refreshOrderContact(input: { externalOrderId: string; order: OrderCreate }): Promise<void> {
    const { externalOrderId, order } = input;
    const phone = readSourcePhone(order);
    if (phone === undefined) {
      return;
    }
    if (!/^\d+$/.test(externalOrderId)) {
      throw new RangeError(
        `Shoper order id must be numeric, got "${externalOrderId}" (connection: ${this.connection.id})`,
      );
    }

    const { data: current } = await this.client.get<ShoperOrderContact>(`/orders/${externalOrderId}`);
    const billingIsPlaceholder = current.billing_address?.phone?.trim() === SHOPER_PHONE_PLACEHOLDER;
    const deliveryIsPlaceholder = current.delivery_address?.phone?.trim() === SHOPER_PHONE_PLACEHOLDER;
    if (!billingIsPlaceholder && !deliveryIsPlaceholder) {
      return;
    }

    // Each address gets its own phone, else the other's - what the create would
    // have sent had the phone been known then (`mapShoperOrderAddress`).
    const billingPhone = (order.billingAddress ?? order.shippingAddress)?.phone?.trim() || phone;
    const deliveryPhone = (order.shippingAddress ?? order.billingAddress)?.phone?.trim() || phone;
    const body: ShoperOrderContactUpdate = {
      ...(billingIsPlaceholder ? { billing_address: { phone: billingPhone } } : {}),
      ...(deliveryIsPlaceholder ? { delivery_address: { phone: deliveryPhone } } : {}),
      ...(current.notes === SHOPER_PHONE_PLACEHOLDER_NOTE ? { notes: '' } : {}),
    };
    await this.client.put(`/orders/${externalOrderId}`, body);
    this.logger.log(
      `Replaced the placeholder phone on Shoper order ${externalOrderId} ` +
        `(order: ${order.internalOrderId ?? '<unknown>'}, connection: ${this.connection.id})`,
    );
  }

  /** The Shoper `user_id` the order must reference. */
  private resolveCustomer(order: OrderCreate): Promise<string> {
    return this.customerProvisioner.resolveOrCreateCustomer({
      internalCustomerId: order.customerId,
      buyerEmail: readBuyerEmail(order),
      firstName: order.billingAddress?.firstName ?? order.shippingAddress?.firstName ?? '',
      lastName: order.billingAddress?.lastName ?? order.shippingAddress?.lastName ?? '',
      connectionId: this.connection.id,
      client: this.client,
      identifierMapping: this.identifierMapping,
    });
  }

  // ─── Duplicate recovery ────────────────────────────────────────────────────

  /**
   * An order already created for this marker. Complete -> its id (nothing is
   * written). Incomplete -> deleted ONLY if it is still in the status OpenLinker
   * created it in: that restores the stock its lines took, and null is returned so
   * the caller recreates it (lines already written may be wrong, so a half order is
   * never completed in place). Several -> refused.
   *
   * A line-count mismatch is also what a merchant editing the order looks like, so
   * a mismatch alone never authorises a delete: an order that has since left its
   * creation status is left alone (`ShoperOrderModifiedException`). And an
   * unreadable line count is an error, never "incomplete" - a guard that deletes on
   * a value it could not read would destroy good orders.
   *
   * The status check is best-effort, not atomic with the `DELETE`: the status is read
   * here and the delete is a separate call, and Shoper offers no conditional delete.
   * A merchant who advances the order inside that window loses the guard.
   *
   * "Complete" compares the NUMBER of lines only. An order that changed at the
   * source between two attempts is therefore returned as it stands; `createOrder`
   * does not re-sync content.
   */
  private async recoverExisting(
    marker: string,
    expectedLines: number,
    createdInStatusId: number,
  ): Promise<string | null> {
    // The default page (10) is plenty for an exact marker match; it also caps the
    // ids a duplicate report can name.
    const found = await this.client.get<{ list?: readonly ShoperOrderRef[] }>('/orders', {
      'filters[notes_priv]': marker,
    });
    const rows = (found.data.list ?? []).filter((row) => row.notes_priv === marker);
    if (rows.length === 0) {
      return null;
    }
    if (rows.length > 1) {
      throw new ShoperDuplicateOrderException(
        this.connection.id,
        marker,
        rows.map((row) => String(row.order_id)),
      );
    }

    const orderId = String(rows[0].order_id);
    const lines = await this.client.get<{ count?: string | number }>('/order-products', {
      'filters[order_id]': orderId,
    });
    const count = Number(lines.data.count);
    if (lines.data.count === undefined || lines.data.count === null || !Number.isFinite(count)) {
      throw new ShoperNetworkError(
        `Shoper returned no readable line count for order ${orderId} (${marker}); not deleting it`,
      );
    }
    if (count === expectedLines) {
      this.logger.log(
        `Shoper order ${orderId} already exists for ${marker} (connection: ${this.connection.id}); skipping create`,
      );
      return orderId;
    }

    if (Number(rows[0].status_id) !== createdInStatusId) {
      throw new ShoperOrderModifiedException(
        this.connection.id,
        orderId,
        marker,
        `${count}/${expectedLines} lines and status ${String(rows[0].status_id)} instead of ${createdInStatusId}`,
      );
    }

    this.logger.warn(
      `Shoper order ${orderId} for ${marker} has ${count}/${expectedLines} lines and is still in status ` +
        `${createdInStatusId} (connection: ${this.connection.id}); deleting it and recreating`,
    );
    await this.client.delete(`/orders/${orderId}`);
    return null;
  }

  // ─── Preparation (no writes) ───────────────────────────────────────────────

  private async prepare(order: OrderCreate): Promise<PreparedShoperOrder> {
    if (order.internalOrderId === undefined) {
      // No key means no way to recognise this order on a retry, i.e. an order
      // that can be duplicated for good. Refuse rather than create one.
      throw this.unbuildable('the order has no internalOrderId, which duplicate recovery is keyed on');
    }
    const marker = orderMarker(order.internalOrderId);
    const email = readBuyerEmail(order);
    if (email === undefined) {
      // The same condition the customer provisioner refuses, reported before any lookup.
      throw this.unbuildable('no buyer email on the order');
    }
    if (order.items.length === 0) {
      throw this.unbuildable('the order has no lines');
    }

    const billing = order.billingAddress ?? order.shippingAddress;
    const delivery = order.shippingAddress ?? order.billingAddress;
    if (billing === undefined || delivery === undefined) {
      throw this.unbuildable('the order has no billing or shipping address');
    }

    // Shoper refuses an address with no phone, and a marketplace may not hand
    // one over yet (Allegro shows it only once the checkout is paid). The order
    // still belongs in the shop, so it goes in under a phone that is visibly not
    // a real number, and the order's note says why.
    const sourcePhone = readSourcePhone(order);
    const phone = sourcePhone || SHOPER_PHONE_PLACEHOLDER;
    if (!sourcePhone) {
      this.logger.warn(
        `Order ${order.internalOrderId} has no phone number; creating it on Shoper connection ` +
          `${this.connection.id} with the placeholder ${SHOPER_PHONE_PLACEHOLDER}`,
      );
    }

    const lines = await this.buildLines(order);

    const defaults = readDefaults(this.connection);
    const shippingId = await this.resolveShippingId(order, defaults);
    const statusId = await this.resolveStatusId(order, defaults);
    const paymentId = await this.resolvePaymentId(order, defaults);

    const shippingTaxId = await this.resolveShippingTaxId(shippingId);
    const currencyId = await this.options.getCurrencyId(order.totals.currency);
    if (currencyId === null) {
      throw this.unbuildable(`the shop has no currency "${order.totals.currency}"`);
    }

    const shippingCost = this.resolveShippingCost(order);
    const header: Omit<ShoperOrderCreateRequest, 'user_id'> = {
      email,
      status_id: statusId,
      payment_id: paymentId,
      shipping_id: shippingId,
      shipping_tax_id: shippingTaxId,
      shipping_cost: shippingCost,
      currency_id: Number(currencyId),
      ...(order.paymentStatus === 'paid'
        ? { paid: expectedOrderSum(lines, shippingCost) }
        : {}),
      billing_address: mapShoperOrderAddress(billing, phone),
      delivery_address: mapShoperOrderAddress(delivery, phone),
      notes_priv: marker,
      ...(sourcePhone ? {} : { notes: SHOPER_PHONE_PLACEHOLDER_NOTE }),
    };
    return { header, lines, shippingCost, marker };
  }

  private async buildLines(order: OrderCreate): Promise<Array<Omit<ShoperOrderProductCreateRequest, 'order_id'>>> {
    const taxes = await this.taxTable.get();
    const lines: Array<Omit<ShoperOrderProductCreateRequest, 'order_id'>> = [];
    const giftIndexes: number[] = [];
    for (const item of order.items) {
      const price = resolveGrossUnitPrice(item, order.totals.taxTreatment);
      if (price === null) {
        throw this.unbuildable(
          `line "${item.sku ?? item.id}" is net-priced and the source reported no gross price; ` +
            'Shoper line prices are gross and OpenLinker does not compute tax',
        );
      }
      const isFreeGift = item.gift !== undefined && price === 0;
      if (price <= 0 && !isFreeGift) {
        throw this.unbuildable(`line "${item.sku ?? item.id}" has a price of ${price}`);
      }
      if (item.taxRate === undefined) {
        throw this.unbuildable(`line "${item.sku ?? item.id}" has no tax rate`);
      }
      const tax = findShoperTaxForRate(taxes, item.taxRate);
      if (tax === null) {
        throw this.unbuildable(`the shop has no tax for rate "${item.taxRate}" (line "${item.sku ?? item.id}")`);
      }

      // Only the stock row is sent. Shoper documents that when a line carries
      // both `product_id` and `stock_id`, `product_id` wins and the product's
      // DEFAULT stock is used - so every variant line landed on the base stock
      // (no option, the base code) and the variant's own stock was never
      // decremented. The stock row names its product, so nothing is lost.
      lines.push({
        stock_id: Number(await this.externalVariantId(item)),
        price,
        quantity: item.quantity,
        name: item.name ?? item.sku ?? item.id,
        tax: tax.name,
        tax_value: Number(tax.value),
      });
      if (isFreeGift) giftIndexes.push(lines.length - 1);
    }
    return this.absorbGiftCents(lines, giftIndexes, minorUnitExponentFor(order.totals.currency));
  }

  /**
   * Shoper refuses a line priced 0 (HTTP 400 "'0' is less than '0'", live, #3939),
   * so a free gift goes in at one minor unit per unit and those units are taken
   * from a paid line (the BaseLinker practice), so the order total still equals
   * what the buyer paid. The donor is chosen exactly like core's gift
   * presentation: the highest LINE total first, falling to the next candidate
   * when it cannot spare the units and still keep one minor unit each. When the
   * units do not divide over the donor's quantity it is split in two, so the sum
   * stays exact. The minor unit follows the order's currency.
   */
  private absorbGiftCents(
    lines: Array<Omit<ShoperOrderProductCreateRequest, 'order_id'>>,
    giftIndexes: readonly number[],
    minorUnitExponent: number,
  ): Array<Omit<ShoperOrderProductCreateRequest, 'order_id'>> {
    if (giftIndexes.length === 0) return lines;
    const factor = 10 ** minorUnitExponent;
    const gifts = new Set(giftIndexes);
    const cents = giftIndexes.reduce((sum, index) => sum + lines[index].quantity, 0);
    const lineTotalMinor = (line: (typeof lines)[number]): number =>
      Math.round(line.price * factor) * line.quantity;
    const candidates = lines
      .map((line, index) => ({ index, total: lineTotalMinor(line) }))
      .filter((candidate) => !gifts.has(candidate.index))
      .sort((a, b) => b.total - a.total || a.index - b.index);
    if (candidates.length === 0) {
      throw this.unbuildable('the order has only free lines; Shoper does not accept a 0,00 line');
    }
    let donor = -1;
    let base = 0;
    let remainder = 0;
    for (const candidate of candidates) {
      const source = lines[candidate.index];
      const unitMinor = Math.round(source.price * factor);
      const candidateBase = Math.floor(cents / source.quantity);
      const candidateRemainder = cents % source.quantity;
      if (unitMinor - candidateBase - (candidateRemainder > 0 ? 1 : 0) >= 1) {
        donor = candidate.index;
        base = candidateBase;
        remainder = candidateRemainder;
        break;
      }
    }
    if (donor === -1) {
      throw this.unbuildable(
        `no paid line can give ${cents} minor unit(s) to the free gift line(s) and still keep one per unit`,
      );
    }
    const unitMinor = Math.round(lines[donor].price * factor);
    const reduced: Array<Omit<ShoperOrderProductCreateRequest, 'order_id'>> = [];
    lines.forEach((line, index) => {
      if (gifts.has(index)) {
        reduced.push({ ...line, price: 1 / factor });
      } else if (index !== donor) {
        reduced.push(line);
      } else if (remainder === 0) {
        reduced.push({ ...line, price: (unitMinor - base) / factor });
      } else {
        reduced.push({ ...line, quantity: remainder, price: (unitMinor - base - 1) / factor });
        reduced.push({ ...line, quantity: line.quantity - remainder, price: (unitMinor - base) / factor });
      }
    });
    return reduced;
  }

  /**
   * The Shoper stock row an order line names, through the shared
   * {@link resolveDestinationLineIds} rule (#4795). A product the shop holds in
   * its own catalogue resolves through its `ProductVariant` mapping. A product
   * OpenLinker published to the shop resolves through the `ShopProductVariant`
   * mapping, which the publish writes with the stock id of each variant.
   */
  private async externalVariantId(item: OrderItem): Promise<string> {
    // A simple product needs no special case: the product master keeps its base
    // stock row as its single ProductVariant (`partitionSellableShoperStocks`),
    // and the publisher reports the default stock row of a simple product, so
    // either mapping resolves straight to that row's `stock_id`.
    if (item.variantId === undefined) {
      throw new ShoperNotMappedException(item.productId, this.connection.id);
    }
    const ids = await resolveDestinationLineIds(this.identifierMapping, this.connection.id, item);
    const stockId =
      ids.source === 'catalogue'
        ? ids.variantId
        : ids.source === 'published'
          ? ids.variantGrainId
          : undefined;
    if (stockId === undefined) {
      throw new ShoperNotMappedException(item.variantId, this.connection.id);
    }
    return stockId;
  }

  private async resolveShippingId(order: OrderCreate, defaults: ShoperOrderDefaults): Promise<number> {
    const sourceConnectionId = order.source?.connectionId;
    const methodId = order.shipping?.methodId;
    if (this.mappingConfig !== undefined && sourceConnectionId !== undefined && methodId !== undefined) {
      const mapped = toPositiveInt(await this.mappingConfig.resolveCarrierMapping(sourceConnectionId, methodId));
      if (mapped !== null) {
        return mapped;
      }
    }
    return requireDefault(defaults.shippingId, 'defaults.shippingId', 'shipping method', this.connection.id);
  }

  /**
   * The Shoper `payment_id` (#3294): the operator's payment mapping for the
   * source's own payment type, else the connection default. Shoper's payment
   * rows carry only an id and labels, so no row can be inferred from a neutral
   * method - without a mapping the default stays the only source.
   */
  private async resolvePaymentId(order: OrderCreate, defaults: ShoperOrderDefaults): Promise<number> {
    const sourceConnectionId = order.source?.connectionId;
    const sourcePaymentMethod = order.sourcePaymentMethod;
    if (this.mappingConfig !== undefined && sourceConnectionId !== undefined && sourcePaymentMethod !== undefined) {
      try {
        const mapped = toPositiveInt(
          await this.mappingConfig.resolvePaymentMapping(sourceConnectionId, sourcePaymentMethod),
        );
        if (mapped !== null) {
          return mapped;
        }
      } catch (error) {
        // The default is a safe answer, so a failed lookup degrades to it
        // rather than costing the order - the PrestaShop and WooCommerce
        // adapters do the same.
        this.logger.warn(
          `Payment mapping lookup failed for sourcePaymentMethod=${sourcePaymentMethod} ` +
            `(sourceConnectionId=${sourceConnectionId}); using defaults.paymentId: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return requireDefault(defaults.paymentId, 'defaults.paymentId', 'payment method', this.connection.id);
  }

  private async resolveStatusId(order: OrderCreate, defaults: ShoperOrderDefaults): Promise<number> {
    if (this.mappingConfig !== undefined) {
      const mapped = toPositiveInt(await this.mappingConfig.resolveOrderStateMapping(this.connection.id, order.status));
      if (mapped !== null) {
        return mapped;
      }
    }
    return requireDefault(defaults.statusId, 'defaults.statusId', 'order status', this.connection.id);
  }

  private async resolveShippingTaxId(shippingId: number): Promise<number> {
    try {
      return Number(await this.options.getShippingTaxId(shippingId));
    } catch (error) {
      if (error instanceof ShoperApiError && error.isResourceNotFound()) {
        throw this.unbuildable(`the shop has no shipping method ${shippingId}`);
      }
      throw error;
    }
  }

  /**
   * Shoper amounts are gross. Shipping is held to the same rule as the lines: on a
   * net-priced source (`exclusive`) the net `shipping` would be written as gross
   * and under-charge the order by the VAT on shipping, so without the source's own
   * `shippingGross` it is refused (a zero cost needs no gross figure).
   */
  private resolveShippingCost(order: OrderCreate): number {
    const { shippingGross, shipping, taxTreatment } = order.totals;
    if (shippingGross !== undefined) {
      return shippingGross;
    }
    if (taxTreatment === 'exclusive' && shipping > 0) {
      throw this.unbuildable(
        'shipping is net-priced and the source reported no gross shipping; ' +
          'Shoper amounts are gross and OpenLinker does not compute tax',
      );
    }
    return shipping;
  }

  // ─── DestinationOptionsReader (mapping UI) ─────────────────────────────────
  //
  // The operator maps a source delivery method / order state onto one of the
  // shop's own rows; `value` is the Shoper id `createOrder` writes. Payments follow
  // the same rule, keyed on the source's own payment type (`sourcePaymentMethod`);
  // `defaults.paymentId` is the fallback when no mapping applies.

  listCarriers(): Promise<MappingOption[]> {
    return listShoperMappingOptions(this.client, 'shippings');
  }

  listOrderStatuses(): Promise<MappingOption[]> {
    return listShoperMappingOptions(this.client, 'statuses');
  }

  listPaymentMethods(): Promise<MappingOption[]> {
    return listShoperMappingOptions(this.client, 'payments');
  }

  // ─── OrderStatusWriteback (#3643) ──────────────────────────────────────────

  /** Delegated: the order source writes the same events the same way (see `ShoperOrderStatusWriter`). */
  write(event: OrderLifecycleEvent): Promise<OrderWritebackResult> {
    return this.statusWriter.write(event);
  }

  // ─── FulfillmentStatusReader (#834) ────────────────────────────────────────

  /**
   * The shop's view of an order OpenLinker created there, for the branch-1
   * shipment read-back. Shoper has no "delivered" status, so `delivered` is never
   * reported; what it does record is a SENT parcel (with the carrier's tracking
   * number) and a terminal status.
   *
   * A cancelled-type status wins over a sent parcel: an order cancelled after its
   * parcel left is cancelled. A refund or return status does not: those follow a
   * shipment, so a sent parcel still reads as dispatched, and only a refunded
   * order that never shipped reads as cancelled. Anything else is `null` - the
   * shop has not acted on the order yet.
   */
  async getFulfillmentStatus(input: { externalOrderId: string }): Promise<FulfillmentStatusSnapshot> {
    const { externalOrderId } = input;
    if (!/^\d+$/.test(externalOrderId)) {
      throw new RangeError(
        `Shoper order id must be numeric, got "${externalOrderId}" (connection: ${this.connection.id})`,
      );
    }

    const { data: order } = await this.client.get<ShoperOrderShipping>(`/orders/${externalOrderId}`);
    const statusId = toPositiveInt(order.status_id);
    const neutral = mapShoperOrderStatus(statusId === null ? null : await this.reference.getStatus(String(statusId)));
    if (neutral === 'cancelled') {
      return { status: FULFILLMENT_STATUS.Cancelled, trackingNumber: null, deliveredAt: null };
    }

    const { rows } = await readShoperOrderParcels(this.client, externalOrderId);
    const sent = rows.filter(isShoperParcelSent);
    if (sent.length > 0) {
      const tracked = sent.map((parcel) => normalizeTrackingNumber(parcel.shipping_code ?? undefined)).find(Boolean);
      return { status: FULFILLMENT_STATUS.Dispatched, trackingNumber: tracked ?? null, deliveredAt: null };
    }
    if (neutral === 'refunded') {
      return { status: FULFILLMENT_STATUS.Cancelled, trackingNumber: null, deliveredAt: null };
    }
    return { status: null, trackingNumber: null, deliveredAt: null };
  }

  // ─── Failure handling ──────────────────────────────────────────────────────

  private async rollBack(
    orderId: string,
    linesCreated: number,
    linesTotal: number,
    cause: unknown,
  ): Promise<Error> {
    try {
      await this.client.delete(`/orders/${orderId}`);
      this.logger.warn(
        `Removed incomplete Shoper order ${orderId} after ${linesCreated}/${linesTotal} lines ` +
          `(connection: ${this.connection.id}): ${String(cause)}`,
      );
      return cause instanceof Error ? cause : new Error(String(cause));
    } catch (deleteError) {
      this.logger.error(
        `Could not remove incomplete Shoper order ${orderId} (connection: ${this.connection.id}): ${String(deleteError)}`,
      );
      return new ShoperPartialOrderException(this.connection.id, orderId, linesCreated, linesTotal, cause);
    }
  }

  /**
   * Stock policy (#3695): Shoper is authoritative for its own decrement. This
   * adapter never writes stock for an order it creates and never compensates;
   * with `shopping_update_stock_on_buy` off the shop keeps its stock unchanged
   * (the owner may run an ERP/WMS that does it), which is worth one warning. Read
   * after the order exists so a failed create costs no extra request.
   */
  private async warnIfShopKeepsStock(order: OrderCreate): Promise<void> {
    const context = await this.shopContext.get();
    if (context.decrementsStockOnOrder) {
      return;
    }
    // Once per connection per process: on a shop that keeps stock elsewhere on
    // purpose this is the normal state, and a warning for every sale is noise.
    const message =
      `Shoper connection ${this.connection.id} has shopping_update_stock_on_buy off: creating order ` +
      `${order.internalOrderId ?? '<unknown>'} did NOT reduce the shop's stock, and OpenLinker does not ` +
      'compensate with a stock write';
    if (this.warnedStockFlagConnections.has(this.connection.id)) {
      this.logger.debug(message);
      return;
    }
    this.warnedStockFlagConnections.add(this.connection.id);
    this.logger.warn(message);
  }

  private warnOnSumMismatch(order: OrderCreate, prepared: PreparedShoperOrder, orderId: string): void {
    const sent = expectedOrderSum(prepared.lines, prepared.shippingCost);
    // A discount the source reports may or may not already be in the line prices
    // (the buyer-paid price usually is), so either reading is a match.
    const accepted = [order.totals.total, order.totals.total + (order.totals.discountTotal ?? 0)];
    if (accepted.every((total) => Math.abs(sent - total) > SUM_TOLERANCE)) {
      this.logger.warn(
        `Shoper order ${orderId} totals ${sent} but the source order totals ${order.totals.total} ` +
          `(connection: ${this.connection.id}) - a discount or rounding the lines do not carry`,
      );
    }
  }

  private unbuildable(reason: string): ShoperOrderUnbuildableException {
    return new ShoperOrderUnbuildableException(this.connection.id, reason);
  }
}
