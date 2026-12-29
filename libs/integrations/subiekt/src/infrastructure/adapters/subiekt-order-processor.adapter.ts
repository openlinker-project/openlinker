/**
 * Subiekt Order Processor Adapter
 *
 * Implements `OrderProcessorManagerPort.createOrder` over
 * `SubiektOrdersBridgeClient`, writing a ZK (Zamówienie od Klienta) into
 * Subiekt GT via `Sfera.CreateZk` on the bridge side (already shipped for the
 * WooCommerce-shim spike; this adapter is the first REAL, port-typed caller).
 *
 * Per the port's own contract this adapter creates UNCONDITIONALLY at the OL
 * layer — idempotency (skip-if-already-created) and the external<->internal
 * mapping write are owned by `OrderSyncService` under a per-(order,
 * destination) lock. It carries no create-or-skip guard of its own.
 *
 * #3369: the BRIDGE itself now guards against a duplicate ZK/kontrahent —
 * `createOrder` checks `dok_NrPelnyOryg` for an existing document before
 * inserting, and `EnsureKontrahent` is now given a resolved existing id
 * (by NIP, else by the deterministic derived symbol) rather than always
 * `existingId: 0`. This closes the gap `OrderSyncService`'s own comment names
 * as "the adapter's own platform-side duplicate recovery" — Subiekt had none
 * before this fix, confirmed live to create duplicate kontrahent rows under a
 * retried createOrder call.
 *
 * ## Source-authoritative pricing (#895, ADR-014)
 *
 * Every line is priced at `order.items[].price` (the buyer-paid source price),
 * never a catalogue lookup — matching `Sfera.CreateZk`'s own
 * `LiczonyOdCenBrutto = true` / `WartoscBruttoPrzedRabatem` convention.
 *
 * ## Product resolution
 *
 * A line's Subiekt `symbol` is resolved via `identifier_mappings` for THIS
 * connection (`item.productId` -> external symbol) — mirrors
 * `PrestashopOrderProcessorManagerAdapter`'s "Product not found in PrestaShop"
 * guard, not a bare `item.sku` read. A raw `item.sku` is the SOURCE's own SKU
 * spelling and only accidentally equals the Subiekt symbol; trusting it would
 * silently create a ZK line against the wrong towar (or an empty-symbol
 * service line) whenever the two diverge. A product with no mapping for this
 * connection — i.e. never synced from Subiekt via ProductMaster — throws
 * `SubiektOrderProductMappingException` rather than guessing.
 *
 * ## Buyer resolution
 *
 * `OrderCreate` carries no buyer name/NIP field directly (only an internal
 * `customerId`) — the buyer is derived from `billingAddress ?? shippingAddress`
 * (`company` for the name, falling back to `firstName lastName`; `taxId` for
 * the NIP). An order with neither address creates a kontrahent with an empty
 * name, which the bridge is expected to reject the same way `Invoicing.cs`'s
 * `UpsertCustomer` would (no name to save).
 *
 * ## NOT LIVE-VERIFIED (built with no Windows access) — see
 * `subiekt-order-source.adapter.ts`'s header for the same caveat.
 *
 * @module libs/integrations/subiekt/src/infrastructure/adapters
 */
import type { LoggerPort } from '@openlinker/shared/logging';
import type {
  OrderProcessorManagerPort,
  OrderCreate,
  OrderRef,
  Address,
  OrderStatus,
  OrderLifecycleEvent,
  OrderWritebackResult,
} from '@openlinker/core/orders';
import { describeNetPricedOrderRefusal, minorUnitExponentFor } from '@openlinker/core/sales-documents';
import { splitTotalByUnits } from '../mappers/subiekt-line.mapper';
import { distributeOrderDiscount } from '@openlinker/core/orders';
import type { OrderFulfillmentUpdater, OrderStatusWriteback } from '@openlinker/core/orders';
import type { IdentifierMappingPort } from '@openlinker/core/identifier-mapping';
import { CORE_ENTITY_TYPE } from '@openlinker/core/identifier-mapping';
import { modelIdFromProductKey } from './subiekt-model-key';
import { towarSymbolFromVariantExternalId } from './subiekt-variant-identity';
import type { SubiektOrdersBridgeClient } from '../../bridge/subiekt-orders-bridge.client';
import type { BridgeOrderLine, BridgeOrderBuyer } from '../../bridge/subiekt-bridge-orders.types';
import { SubiektOrderProductMappingException } from '../../domain/exceptions/subiekt-order-product-mapping.exception';
import { SubiektNetPricedOrderException } from '../../domain/exceptions/subiekt-net-priced-order.exception';
import { SubiektOrderKeyMissingException } from '../../domain/exceptions/subiekt-order-key-missing.exception';
import { SubiektBridgeUnreachableError, SubiektRejectedError } from '../../bridge/subiekt-bridge.errors';
import { SubiektBridgeAuthError } from '../../domain/exceptions/subiekt-bridge-auth.exception';
import { SubiektBridgeTransportError } from '../../domain/exceptions/subiekt-bridge-transport.exception';
import type { SubiektTransportRetryability } from '../../domain/types/subiekt-transport-retryability.types';

/** Read the retryability phase, defaulting to the fiscal-safe `'indeterminate'` (mirrors the Inventory/Invoicing/ProductMaster adapters' identical helper). */
function readRetryability(error: SubiektBridgeUnreachableError): SubiektTransportRetryability {
  const phase = (error as { retryability?: unknown }).retryability;
  return phase === 'safe' || phase === 'indeterminate' ? phase : 'indeterminate';
}

/**
 * Neutral `OrderStatus` -> Polish operator-facing label, written into the
 * ZK's `Uwagi`/`UwagiExt` remarks fields (`Sfera.WriteShipping` — Subiekt
 * exposes no dedicated fulfillment-status field on a ZK to write a real enum
 * onto). Not a Subiekt-native status code; a human label only.
 */
const STATUS_LABEL_PL: Record<OrderStatus, string> = {
  pending: 'Oczekujące',
  processing: 'W realizacji',
  shipped: 'Wysłane',
  delivered: 'Dostarczone',
  cancelled: 'Anulowane',
  refunded: 'Zwrócone',
};

function resolveBuyer(order: OrderCreate): BridgeOrderBuyer {
  const addr: Address | undefined = order.billingAddress ?? order.shippingAddress;
  const fullName = [addr?.firstName, addr?.lastName].filter(Boolean).join(' ').trim();
  const name = addr?.company ?? (fullName.length > 0 ? fullName : '');

  return {
    nazwa: name,
    nip: addr?.taxId ?? null,
    // The buyer's IDENTITY, as opposed to every other field here, which only
    // describes them. Without it the bridge tells two buyers apart by the
    // symbol it derives from `nazwa`, so two unrelated people sharing a name
    // and carrying no NIP share one kontrahent and the second one's document
    // is billed to the first one's card - see `BridgeOrderBuyer.olBuyerId`.
    //
    // Omitted rather than sent blank when absent, the `countryCode` discipline
    // below: an empty string is not an identity, and the bridge must be able
    // to tell "this buyer has no id" from "this buyer's id is nothing".
    ...(order.customerId !== undefined && order.customerId.trim() !== ''
      ? { olBuyerId: order.customerId.trim() }
      : {}),
    telefon: addr?.phone,
    ulica: addr?.address1,
    kodPocztowy: addr?.postalCode,
    miejscowosc: addr?.city,
    // Carried verbatim and never interpreted here (ADR-026 keeps country
    // specifics in the provider): the bridge resolves it against
    // `sl_Panstwo`, and Subiekt decides what the country MEANS for VAT. A
    // blank is omitted rather than sent, so an address with no country leaves
    // the column NULL instead of resolving to nothing bridge-side.
    ...(addr?.country !== undefined && addr.country.trim() !== ''
      ? { countryCode: addr.country.trim() }
      : {}),
  };
}

export class SubiektOrderProcessorAdapter
  implements OrderProcessorManagerPort, OrderFulfillmentUpdater, OrderStatusWriteback
{
  constructor(
    private readonly bridge: SubiektOrdersBridgeClient,
    private readonly identifierMapping: IdentifierMappingPort,
    private readonly connectionId: string,
    private readonly logger: LoggerPort,
    /**
     * The operator's release warehouse (#3365), from
     * `SubiektConnectionConfig.stockMagazynId`. Absent means the Sfera session
     * decides, which is the pre-#3365 behaviour.
     */
    private readonly stockMagazynId?: number,
  ) {}

  /**
   * Resolves each line's Subiekt symbol via `identifier_mappings` for this
   * connection — see the class docblock. Throws
   * `SubiektOrderProductMappingException` on the first unmapped product,
   * rather than creating a ZK with a wrong or empty symbol.
   */
  /**
   * The Subiekt `tw_Symbol` an order line sells.
   *
   * The product mapping is the answer for an ordinary towar and is NOT the
   * answer for a MODEL product, whose `Product` external id is `model:{id}` -
   * a grouping, not a catalogue item. Sending it reaches
   * `d.Pozycje.Dodaj("model:5")`, which Sfera rejects, so an order for exactly
   * the products this integration's model support exists to introduce could
   * not reach Subiekt at all, and failed with a raw COM message naming neither
   * the model nor the remedy.
   *
   * A model member's towar symbol lives on the VARIANT mapping, which the line
   * already carries (`OrderItem.variantId`, threaded onto the destination
   * command by `OrderSyncService`). So a model product resolves through the
   * variant and every other product resolves as it always did.
   *
   * Refusing is still the answer when neither resolves: a line with no towar
   * would go to Subiekt as a free-text service position that no warehouse
   * document can release, which is a sale whose stock never moves.
   */
  private async resolveTowarSymbol(item: OrderCreate['items'][number]): Promise<string> {
    const productMappings = await this.identifierMapping.getExternalIds(
      CORE_ENTITY_TYPE.Product,
      item.productId,
    );
    const productMapping = productMappings.find((e) => e.connectionId === this.connectionId);
    const isModel =
      productMapping !== undefined && modelIdFromProductKey(productMapping.externalId) !== null;

    // `!== ''` matters as much as the model test. A blank external id reaches
    // the bridge as a blank symbol, which takes the `DodajUslugeJednorazowa`
    // branch - a one-time service position named "Pozycja" that no warehouse
    // document can release. That is the outcome this method refuses below, so
    // it must not be produced here by omission.
    if (productMapping && productMapping.externalId !== '' && !isModel) {
      return productMapping.externalId;
    }

    if (item.variantId) {
      const variantMappings = await this.identifierMapping.getExternalIds(
        CORE_ENTITY_TYPE.ProductVariant,
        item.variantId,
      );
      const variantMapping = variantMappings.find((e) => e.connectionId === this.connectionId);
      if (variantMapping) {
        const symbol = towarSymbolFromVariantExternalId(variantMapping.externalId);
        // `towarSymbolFromVariantExternalId('::variant')` is `''`, and a blank
        // symbol is the service-line branch again.
        if (symbol !== '') {
          return symbol;
        }
      }
    }

    throw new SubiektOrderProductMappingException(item.productId, this.connectionId);
  }

  /**
   * The lines to sell, and the gross total each carries (#3607, ADR-083).
   *
   * Subiekt moves stock off the document, so a bundle or multipack must be sold
   * as its COMPONENTS: the placeholder towar of a set has no stock of its own
   * and a receipt for it fails. When ingestion expanded a line
   * (`order.physicalItems`), each component carries `parentLineId` and the
   * commercial line's gross total is divided over its paid components by unit
   * share, the remainder going to the last one so the parts add up to exactly
   * what the buyer paid. A gift slot is sold at 0. A line nothing expanded is
   * priced exactly as before.
   */
  private physicalLinePrices(order: OrderCreate): Array<{
    item: OrderCreate['items'][number];
    gross: number;
  }> {
    const physical = order.physicalItems;
    if (physical === undefined || physical.length === 0) {
      return order.items.map((item) => ({
        item,
        gross: (item.unitPriceGross ?? item.price) * item.quantity,
      }));
    }
    const exponent = minorUnitExponentFor(order.totals.currency);
    const factor = 10 ** exponent;
    const round = (value: number): number => Math.round(value * factor) / factor;
    const parentTotals = new Map<string, number>();
    for (const item of order.items) {
      parentTotals.set(item.id, round((item.unitPriceGross ?? item.price) * item.quantity));
    }
    const paidUnitsByParent = new Map<string, number>();
    for (const line of physical) {
      if (line.parentLineId !== undefined && line.giftSlot !== true) {
        paidUnitsByParent.set(
          line.parentLineId,
          (paidUnitsByParent.get(line.parentLineId) ?? 0) + line.quantity,
        );
      }
    }
    // Per parent, the paid components that carry no core-computed share are
    // divided by unit count through the one shared helper.
    const fallbackByIndex = new Map<number, number>();
    for (const parentId of paidUnitsByParent.keys()) {
      const indexes: number[] = [];
      physical.forEach((line, index) => {
        if (line.parentLineId === parentId && line.giftSlot !== true) indexes.push(index);
      });
      if (indexes.every((i) => physical[i].shareGross !== undefined)) continue;
      const shares = splitTotalByUnits(
        parentTotals.get(parentId) ?? 0,
        indexes.map((i) => physical[i].quantity),
        order.totals.currency,
      );
      indexes.forEach((i, n) => fallbackByIndex.set(i, shares[n]));
    }
    return physical.map((item, index) => {
      if (item.parentLineId === undefined) {
        return { item, gross: (item.unitPriceGross ?? item.price) * item.quantity };
      }
      if (item.giftSlot === true) {
        return { item, gross: 0 };
      }
      if (item.shareGross !== undefined) {
        return { item, gross: item.shareGross };
      }
      return { item, gross: fallbackByIndex.get(index) ?? 0 };
    });
  }

  private async resolveLines(order: OrderCreate): Promise<BridgeOrderLine[]> {
    const lines: BridgeOrderLine[] = [];
    for (const { item, gross } of this.physicalLinePrices(order)) {
      const symbol = await this.resolveTowarSymbol(item);
      lines.push({
        symbol,
        ilosc: item.quantity,
        // Buyer-paid TOTAL for the line, not the unit price — mirrors
        // `Sfera.CreateZk`'s `GrossTotal` convention (`ZkLine.GrossTotal`).
        //
        // The gross UNIT price the source reported, times the quantity (#3365);
        // `price` only when the source prices gross already, in which case it IS
        // the gross unit price. The guard in `createOrder` has refused the order
        // unless one of the two is genuinely gross, so this multiplication scales
        // a gross figure by a count - it never applies a tax rate.
        wartoscBrutto: gross,
      });
    }
    // #3347: the item loop above never carried shipping — every ZK silently
    // under-recorded the buyer-paid order value by the shipping amount. A
    // symbol-less service line (mirroring the invoicing bridge's identical
    // convention for a line with no catalogue match) carries it explicitly.
    if (order.totals.shipping > 0) {
      lines.push({
        symbol: '',
        ilosc: 1,
        // Gross shipping when the source reported one, else `shipping` - which
        // on a gross-priced source already is gross. The presence test above
        // stays on `shipping`, because that is the field that says whether the
        // buyer was charged for delivery at all.
        wartoscBrutto: order.totals.shippingGross ?? order.totals.shipping,
        nazwa: 'Dostawa',
      });
    }
    return this.applyOrderDiscount(lines, order);
  }

  /**
   * Record what the buyer actually paid, when the source discounted the ORDER
   * rather than its lines (#3365 audit).
   *
   * Allegro moves `summary.totalToPay` and leaves every line price untouched,
   * so OpenLinker infers `discountTotal` as the residual - and this adapter
   * ignored it entirely (`discountTotal` had zero occurrences in the whole
   * package). The ZK was therefore written at the UNDISCOUNTED sum: a coupon
   * sale recorded in the ERP for more money than changed hands, with the order
   * reading `synced` and the document looking normal.
   *
   * The two sibling destinations already diverged here - the invoicing mapper
   * REFUSES such an order and names the cause, and the PrestaShop processor at
   * least warns. A commercial order document is the third case: it should
   * record the sale, at the amount that changed hands, which is exactly what
   * Subiekt's `WartoscBruttoPrzedRabatem` / `WartoscBruttoPoRabacie` pair is
   * for. The bridge was writing the same number into both.
   *
   * `distributeOrderDiscount` refuses rather than guesses - no discount, a
   * discount at least as large as the order, a non-positive line sum - and a
   * refusal returns the lines as listed, which is the pre-#3365 behaviour. A
   * refusal on a real discount is warned about rather than passed over
   * silently, because that is the case where the ZK is about to be wrong.
   */
  private applyOrderDiscount(lines: BridgeOrderLine[], order: OrderCreate): BridgeOrderLine[] {
    const discountTotal = order.totals.discountTotal;
    if (discountTotal === undefined || discountTotal <= 0) return lines;

    const split = distributeOrderDiscount(
      lines.map((line) => line.wartoscBrutto),
      discountTotal,
      minorUnitExponentFor(order.totals.currency),
    );
    if (split === null) {
      this.logger.warn(
        `subiekt_order_discount_not_distributable orderNumber=${order.orderNumber ?? 'none'} ` +
          `discountTotal=${discountTotal} lineSum=${lines.reduce((s, l) => s + l.wartoscBrutto, 0)} ` +
          `connection=${this.connectionId} — the ZK records the lines as listed, which is MORE ` +
          `than the buyer paid.`,
      );
      return lines;
    }
    return lines.map((line, index) => ({
      ...line,
      wartoscBruttoPoRabacie: split[index].grossTotalAfterDiscount,
    }));
  }

  async createOrder(order: OrderCreate): Promise<OrderRef> {
    // Refuse BEFORE anything is written, and ask CORE whether to refuse rather
    // than testing `taxTreatment` here (#3365). The adapter used to carry its
    // own copy of that test; the rule has since been narrowed - a net-priced
    // source that reports its own gross amounts is issuable - and a private
    // copy would have gone on refusing those orders while the shared rule let
    // them through, with nothing to say why.
    // `OrderCreate` carries no internal id - the order exists, but this shape is
    // the destination-facing projection of it - so the operator-facing reference
    // is the order number, which is what an operator would search Subiekt by.
    const refusal = describeNetPricedOrderRefusal(
      {
        id: order.orderNumber ?? '(no order number)',
        totals: order.totals,
        items: order.items,
      },
      'recorded in the destination system',
    );
    if (refusal !== null) {
      throw new SubiektNetPricedOrderException(order.orderNumber ?? '(no order number)', refusal);
    }

    const buyer = resolveBuyer(order);
    const lines = await this.resolveLines(order);

    if (buyer.nazwa === '') {
      this.logger.warn(
        'Creating a Subiekt ZK with no resolvable buyer name (no billing/shipping company or first/last name on the order)',
      );
    }

    // THE IDEMPOTENCY KEY, and it must be globally unique.
    //
    // The bridge uses `orderRef` for two things: it serializes the whole
    // check-then-create sequence on it, and it looks for an already-created ZK
    // by it - an exact match on `dok_NrPelnyOryg` with no scoping of any kind.
    //
    // It used to be the SOURCE's own order number, which is unique only within
    // ONE shop. Those are per-shop sequential on PrestaShop, WooCommerce and
    // Subiekt itself; only Allegro is immune, its number being a checkout-form
    // UUID. So a PrestaShop order 1001 and a WooCommerce order 1001 landing on
    // one Subiekt collided: the second found the first's ZK, got it back, and
    // OpenLinker recorded the sync as SUCCESSFUL while that sale was never
    // written. Worse than a failure, because a failure is visible.
    //
    // `internalOrderId` is unique by construction and always present, so it is
    // the key now. The source's number is not lost - it leads `uwagi`, which
    // Subiekt shows on the document - and this additionally REPAIRS the
    // bridge's own `FindZkIdByOrderRef` fallback, which
    // `subiekt-invoicing.adapter.ts` records as searching `dok_NrPelnyOryg` for
    // exactly this id and never matching.
    //
    // `legacyOrderRef` carries what a pre-upgrade OpenLinker would have sent,
    // so an order whose create was mid-retry across the deploy is still found
    // rather than duplicated. The bridge probes it only after the real key
    // misses AND only accepts a hit whose gross total matches, because that
    // value is the colliding one - see the block in `OrdersEndpoints.cs` for
    // why, and for when both halves can be deleted.
    //
    // Neither present is refused rather than written. A create with no key is
    // the one failure no retry can recover from safely, and a caller that
    // reached here without one has a defect this cannot paper over. Erli's
    // order source sets no `orderNumber` at all, which is how an empty key used
    // to reach the bridge and run unlocked there.
    const orderRef = order.internalOrderId ?? order.orderNumber ?? '';
    if (orderRef === '') {
      throw new SubiektOrderKeyMissingException();
    }
    const legacyOrderRef =
      order.orderNumber !== undefined && order.orderNumber !== orderRef
        ? order.orderNumber
        : undefined;

    let response;
    try {
      response = await this.bridge.createOrder({
        buyer,
        lines,
        orderRef,
        ...(legacyOrderRef !== undefined ? { legacyOrderRef } : {}),
        // What an operator reads on the document, now that the key itself is an
        // internal id. The source's number LEADS it rather than trailing an
        // explanation, because that is the value they are looking for.
        uwagi: order.orderNumber
          ? `${order.orderNumber} (OpenLinker ${orderRef})`
          : `OpenLinker ${orderRef}`,
        // The line amounts below are the buyer-paid figures in the SOURCE's
        // currency (ADR-014). Sending it keeps the ZK denominated in what the
        // buyer actually paid instead of Subiekt's default.
        ...(order.totals.currency ? { waluta: order.totals.currency } : {}),
        // #3365 - the ZK names the warehouse its WZ will later release from.
        // The ZK reserves nothing (Rezerwacja is false bridge-side), so this
        // is not a stock movement; it is what keeps the release consistent
        // with the quantity OpenLinker published.
        ...(this.stockMagazynId !== undefined ? { magazynId: this.stockMagazynId } : {}),
      });
    } catch (error) {
      throw this.translateBridgeError(error);
    }

    this.logger.log(`Created Subiekt ZK ${response.numer} (id ${response.id})`);

    return {
      orderId: String(response.id),
      orderNumber: response.numer,
    };
  }

  /**
   * `OrderFulfillmentUpdater` (#837) — writes a post-create status + tracking
   * update onto the ZK via `Sfera.WriteShipping`.
   *
   * This is a REMARKS write, and that is a narrower statement than it used to
   * be. The old wording said Subiekt "exposes no fulfillment-status field on a
   * ZK", which is false: `SuDokument.StatusDokumentu` is settable and
   * `SubiektDokumentStatusEnum` carries four order-specific values, 8 being
   * `zrealizowane`. What is true is that the status belongs to a DIFFERENT
   * event - a ZK becomes realized when its goods are released, not when a
   * marketplace reports a parcel moving - so the bridge writes it from the
   * warehouse-release path (`Invoicing.EnsureWarehouseRelease`) rather than
   * from here. Carrier, waybill and status genuinely have no native ZK field
   * and stay in the remarks.
   *
   * The carrier is passed through (#3365) because the bridge composes a
   * `Przewoznik:` line from it, and because the remarks write MERGES since the
   * same change - so a field sent once survives every later status-only write
   * instead of being erased by it.
   */
  async updateFulfillment(input: {
    externalOrderId: string;
    status: OrderStatus;
    trackingNumber?: string;
    carrier?: string;
  }): Promise<void> {
    let numer: string;
    try {
      ({ numer } = await this.bridge.writeShipping(input.externalOrderId, {
        status: STATUS_LABEL_PL[input.status],
        trackingNumber: input.trackingNumber,
        ...(input.carrier !== undefined && input.carrier !== '' ? { carrier: input.carrier } : {}),
      }));
    } catch (error) {
      throw this.translateBridgeError(error);
    }
    this.logger.log(
      `Wrote fulfillment status '${input.status}' onto Subiekt ${numer} ` +
        `(id ${input.externalOrderId})${input.trackingNumber ? `, tracking ${input.trackingNumber}` : ''}`,
    );
  }

  /**
   * `OrderStatusWriteback` (#3349) — the single event-as-data writeback the
   * lifecycle relay dispatches through. Before this method existed the class
   * implemented only `OrderFulfillmentUpdater`, whose `updateFulfillment` is
   * never reachable from the relay path (`OrderLifecycleRelayService`
   * resolves candidates exclusively via `isOrderStatusWriteback`) — so no
   * status update from OL ever reached Subiekt in production. Delegates to
   * the existing `updateFulfillment` remarks write, mirroring PrestaShop's/
   * WooCommerce's own thin delegation. Subiekt carries no dedicated
   * "already shipped" field on a ZK to refuse a cancel against (unlike
   * PrestaShop's richer state read), so the `cancelled` arm writes the
   * cancelled label unconditionally rather than refusing.
   */
  async write(event: OrderLifecycleEvent): Promise<OrderWritebackResult> {
    try {
      switch (event.type) {
        case 'dispatched': {
          await this.updateFulfillment({
            externalOrderId: event.externalOrderId,
            status: 'shipped',
            trackingNumber: event.trackingNumber,
            // The neutral carrier identity the relay already carries. Sent so
            // the remarks block names WHO is carrying the parcel, which is the
            // first thing an operator looks for when a buyer calls. A broker
            // (Furgonetka) is not a carrier, so the real one wins when known.
            carrier: event.carrier?.carrier ?? event.carrier?.platformType,
          });
          return { outcome: 'applied' };
        }

        // The cancel reason stays in OpenLinker (#3540): the ZK status write has no
        // reason field, so `event.reason` is not sent.
        case 'cancelled': {
          await this.updateFulfillment({
            externalOrderId: event.externalOrderId,
            status: 'cancelled',
          });
          return { outcome: 'applied' };
        }

        // #3526 added both events. Declined until a write is verified against
        // a real bridge, the Allegro/Erli posture: the remarks label the
        // bridge would get for them has never been checked by anyone reading
        // a Subiekt document.
        case 'delivered':
        case 'paid': {
          // #3963: a Subiekt GT sales order (ZK) carries no payment status, so
          // there is nothing to mark paid. `unsupported` reads as "not tracked
          // here" on the order, never as a failure.
          return {
            outcome: 'unsupported',
            detail: 'Subiekt GT sales orders have no payment status',
          };
        }

        case 'in-progress': {
          return {
            outcome: 'unsupported',
            detail: `Subiekt writeback has no verified '${event.type}' status - needs-bridge-probe`,
          };
        }

        default: {
          // Unreachable in-tree: the binding is the compile break when an
          // `OrderLifecycleEvent` member is added without an arm here
          // (#2286). Returns rather than throws so a caller compiled
          // against a widened union gets a surfaced no-op (ADR-055
          // forward-compat), never a `rejected` from the enclosing catch.
          const unhandled: never = event;
          return {
            outcome: 'unsupported',
            detail: `unsupported order lifecycle event: ${JSON.stringify(unhandled)}`,
          };
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `OrderStatusWriteback '${event.type}' failed for Subiekt order ` +
          `${event.externalOrderId}: ${detail}`,
        error instanceof Error ? error.stack : undefined,
      );
      return { outcome: 'rejected', detail };
    }
  }

  /**
   * #3369/#3373 fix: before this method existed, a transport failure from
   * `this.bridge` propagated raw — `SubiektRetryClassifierAdapter` only
   * pattern-matches `SubiektBridgeTransportError`, so the raw
   * `SubiektBridgeUnreachableError` (including the phase-carrying
   * `SubiektBridgeUnreachableWithPhaseError` subclass thrown by
   * `SubiektOrdersBridgeClient`) was never recognized, the classifier
   * abstained, and the job runner's UNCLASSIFIED DEFAULT applied to an
   * ambiguous `createOrder` timeout — exactly the condition under which a
   * duplicate ZK/kontrahent risk exists. Mirrors the identical pattern
   * already correct in `SubiektInventoryMasterAdapter`/`SubiektInvoicingAdapter`.
   */
  private translateBridgeError(error: unknown): Error {
    if (error instanceof SubiektBridgeUnreachableError) {
      return new SubiektBridgeTransportError(error.message, readRetryability(error));
    }
    if (
      error instanceof SubiektBridgeAuthError ||
      error instanceof SubiektRejectedError ||
      error instanceof SubiektOrderProductMappingException
    ) {
      return error;
    }
    return new SubiektBridgeTransportError(
      error instanceof Error ? error.message : 'Unknown Subiekt orders bridge error',
      'indeterminate',
      { cause: error },
    );
  }
}
