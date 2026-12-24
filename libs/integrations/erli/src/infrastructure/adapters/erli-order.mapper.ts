/**
 * Erli Order → IncomingOrder Mapper
 *
 * Pure translation from Erli's order wire shape (`ErliOrder`) to the neutral
 * `IncomingOrder` DTO returned by `OrderSourcePort.getOrder`. The
 * `ErliOrderSourceAdapter` (#993) composes this function, exactly as
 * `PrestashopOrderSourceAdapter` composes `PrestashopOrderMapper`.
 *
 * Verified against the live Erli API (#992 spike):
 *  - Money is INTEGER minor units (grosze); the neutral DTO is decimal-major, so
 *    every amount is divided by 100 at this boundary.
 *  - The buyer is `user` (NO buyer id); `user.email` rides `customerEmail` for
 *    email-fallback identity (#995). `customerExternalId` is intentionally
 *    omitted — Erli has no buyer id.
 *  - COD is the `delivery.cod` boolean (not a payment-method string).
 *  - Status enum is `pending | purchased | cancelled | returned`.
 *  - Erli reports buyer-paid GROSS prices → `taxTreatment: 'inclusive'`.
 *
 * Ship-by / dispatch deadline (#1776): the Erli order resource exposes no
 * per-order dispatch deadline field. Because deriving one requires per-offer
 * `GET /products/{externalId}` reads (I/O), the derivation lives in
 * `ErliOrderSourceAdapter.getOrder` (post-mapping), NOT here — this mapper stays
 * pure and never sets `dispatchTime`. The adapter stamps `estimated: true` on
 * the derived window.
 *
 * Identity resolution is DEFERRED to #995 and happens downstream in core
 * (`OrderIngestionService`) — this mapper carries buyer email + the line-item
 * product reference through RAW (external-only), never emitting internal `ol_*`
 * ids.
 *
 * Pure + total: no `Logger`, no DI, no I/O. Because it cannot log, raw buyer PII
 * never reaches the logger. It does not throw for missing optional fields
 * (returns safe defaults); a genuinely malformed wire object is the #993
 * adapter's concern (`assertErliOrder`).
 *
 * @module libs/integrations/erli/src/infrastructure/adapters
 */

import type {
  IncomingOrder,
  IncomingOrderAddress,
  IncomingOrderItem,
  IncomingOrderTotals,
  OrderPickupPoint,
  OrderPickupPointType,
  OrderShipping,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '@openlinker/core/orders';
import {
  PAYMENT_METHOD,
  readSourceBuyerNote,
  resolveSourcePaymentMethod,
  readSourceBuyerTaxId,
  toCodToCollect,
} from '@openlinker/core/orders';

import type {
  ErliOrder,
  ErliOrderAddress,
  ErliOrderDelivery,
  ErliOrderItem,
  ErliOrderPickupPlace,
  ErliOrderStatus,
} from './erli-order.types';
import { classifyErliPaymentMethodCode, type ErliPaymentRecord } from './erli-payment-method';
import { toNeutralTaxRate } from './erli-tax-rate.mapper';

/** Erli prices are integer minor units (grosze); the neutral DTO is decimal PLN. */
function toMajorUnits(minor: number | undefined): number {
  return Math.round(minor ?? 0) / 100;
}

/**
 * Maps an Erli order resource onto the neutral `IncomingOrder` DTO.
 *
 * Raw passthrough only — no identifier mapping (#995). Pure + total.
 */
export function mapErliOrderToIncomingOrder(
  order: ErliOrder,
  payment?: ErliPaymentRecord,
  paymentMethodMap: ReadonlyMap<string, PaymentMethod> = new Map(),
): IncomingOrder {
  const items = order.items.map(mapItem);
  const nowIso = new Date().toISOString();
  const totals = mapTotals(order);
  const paymentStatus = derivePaymentStatus(order.status, order.delivery.cod);
  // The courier collects the whole order on delivery (#3294): nothing is paid
  // in advance on a COD order, and Erli states no separate "amount to collect".
  // Only for an order that is actually COD-committed (`paymentStatus === 'cod'`,
  // i.e. `purchased`), so a pending, cancelled or returned COD order never
  // carries an amount a label could pre-fill.
  const codToCollect =
    paymentStatus === 'cod' ? toCodToCollect(totals.total, totals.currency) : undefined;

  return {
    externalOrderId: order.id,
    status: mapStatus(order.status),
    // No customerExternalId: Erli carries no buyer id — identity keys on email
    // (#995, email_fallback). The email rides the typed field, never metadata.
    customerEmail: order.user.email,
    items,
    totals,
    shippingAddress: mapAddress(order.user.deliveryAddress),
    billingAddress: mapAddress(order.user.invoiceAddress, { isInvoiceAddress: true }),
    // No `buyerWantsInvoice` (#4437): Erli sends no explicit invoice flag, and an
    // invoice address alone is not that statement, so the fact stays unknown.
    shipping: mapShipping(order.delivery),
    pickupPoint: mapPickupPoint(order.delivery.pickupPlace),
    paymentStatus,
    ...derivePaymentMethod(order.delivery.cod, payment, paymentMethodMap),
    // The buyer's checkout comment (#3538). The mapper reads the whole order
    // resource, so an absent or blank `comment` means the buyer left none.
    buyerNote: readSourceBuyerNote(order.comment) ?? null,
    ...(codToCollect === undefined ? {} : { codToCollect }),
    placedAt: order.purchasedAt,
    // Derived ship-by (#1776) is attached by ErliOrderSourceAdapter.getOrder
    // (needs per-offer GETs → I/O), never in this pure mapper.
    createdAt: order.created ?? nowIso,
    updatedAt: order.updated ?? nowIso,
    // Non-PII breadcrumb only — the seller-side status. Buyer email is kept OFF
    // the untyped metadata bag so no consumer logging `metadata` leaks PII.
    metadata: order.sellerStatus ? { sellerStatus: order.sellerStatus } : undefined,
  };
}

/**
 * Maps Erli's wire status onto the neutral closed `OrderStatus` set:
 *  - `purchased` → `processing` (committed; COD-vs-online rides `paymentStatus`)
 *  - `cancelled` → `cancelled`
 *  - `returned`  → `refunded` (closest neutral terminal "goods back" state)
 *  - `pending` / unknown → `pending` (conservative)
 *
 * NOTE (#1081 review): `OrderStatus` (libs/core/.../order.types.ts) has no
 * `returned` member today, so a physical return collapses to `refunded` — which
 * can mark an order refunded even if no money moved. Acceptable as the nearest
 * terminal goods-back state; switch the `returned` arm to `'returned'` if/when
 * `OrderStatusValues` gains it.
 */
function mapStatus(status: ErliOrderStatus): OrderStatus {
  switch (status) {
    case 'purchased':
      return 'processing';
    case 'cancelled':
      return 'cancelled';
    case 'returned':
      return 'refunded';
    case 'pending':
      return 'pending';
    default:
      return 'pending';
  }
}

/**
 * Derives the neutral payment method (#3294, #3774).
 *
 * `delivery.cod: true` is cash on delivery and nothing overrides it. Otherwise
 * the payment record's `methodCode` (fetched by the adapter) is the answer and
 * the identifier reported for the operator's map; without a record the method
 * stays `unknown` rather than a guess, since a wrong `online` on a transfer
 * order would select a wrong invoice payment form.
 */
function derivePaymentMethod(
  cod: boolean,
  payment: ErliPaymentRecord | undefined,
  map: ReadonlyMap<string, PaymentMethod>,
): { paymentMethod: PaymentMethod; sourcePaymentMethod?: string; sourcePaymentMethodLabel?: string } {
  if (cod) {
    return { paymentMethod: PAYMENT_METHOD.CashOnDelivery };
  }
  const code = payment?.methodCode?.trim();
  if (code === undefined || code === '') {
    return { paymentMethod: PAYMENT_METHOD.Unknown };
  }
  const { method } = resolveSourcePaymentMethod({
    platformMethod: classifyErliPaymentMethodCode(code),
    sourcePaymentMethod: code,
    map,
  });
  const label = payment?.methodName?.trim();
  return {
    paymentMethod: method,
    sourcePaymentMethod: code,
    ...(label !== undefined && label !== '' && { sourcePaymentMethodLabel: label }),
  };
}

/**
 * Derives the neutral payment status from `(status, delivery.cod)`:
 *  - `purchased` + COD  → `cod`      (committed, paid-on-delivery)
 *  - `purchased` + !COD → `paid`     (settled online at purchase)
 *  - `pending`          → `awaiting` (online not yet settled)
 *  - `returned`         → `refunded`
 *  - `cancelled` / unknown → undefined (no payment signal in v1)
 */
function derivePaymentStatus(status: ErliOrderStatus, cod: boolean): PaymentStatus | undefined {
  switch (status) {
    case 'purchased':
      return cod ? 'cod' : 'paid';
    case 'pending':
      return 'awaiting';
    case 'returned':
      return 'refunded';
    default:
      return undefined;
  }
}

/**
 * Maps an Erli line item onto the neutral `IncomingOrderItem`. Emits an
 * `{ type: 'offer', externalId }` reference: `item.externalId` is the seller-keyed
 * product id OL set on create, which the offer-creation flow registered as an
 * `Offer` identifier mapping (`Offer: <externalId> → variant`) on this Erli
 * connection. Core resolves it via that Offer mapping — NOT a `ProductVariant`
 * mapping, which only exists on the master/shop connection (#995/#1096).
 * `price` is the per-unit amount in decimal PLN.
 */
function mapItem(item: ErliOrderItem): IncomingOrderItem {
  // #2249: Erli reports a REQUIRED per-line tax rate and OL used to discard it.
  // It is the channel rung of the resolution chain (ADR-063 § 1) - consulted
  // only when the shop does not know, but the only rate that exists at all for
  // a product that lives solely as an Erli offer.
  //
  // An unrecognised value maps to `undefined`, never to `'0'`: Erli's enum is
  // category-dependent and may gain values, and reading an unknown token as a
  // zero-rated sale is exactly the conflation this epic removes. The line then
  // simply carries no channel rate, and the gate treats it as unresolved.
  const neutralTaxRate = toNeutralTaxRate(item.taxRate);
  return {
    id: String(item.id),
    productRef: { type: 'offer', externalId: item.externalId },
    quantity: item.quantity,
    price: toMajorUnits(item.unitPrice),
    sku: item.sku,
    name: item.name,
    ...(neutralTaxRate ? { taxRate: neutralTaxRate, taxRateCountry: 'PL' } : {}),
  };
}

/**
 * Maps Erli order totals onto the neutral `IncomingOrderTotals`. Erli reports a
 * gross grand total (`totalPrice`) and a gross delivery price; prices are
 * tax-inclusive (`taxTreatment: 'inclusive'`), so there is no separately broken-
 * out tax. `subtotal` is derived as `total − shipping` so the components
 * reconcile exactly against the source-authoritative `total` (the destination's
 * total-reconciliation gate compares `subtotal + tax + shipping`).
 *
 * `tax: 0` is safe here (#1081 review): no downstream consumer reads
 * `totals.tax` as an embedded VAT amount — `OrderSyncService` passes it straight
 * through to the destination `OrderCreate` alongside `taxTreatment: 'inclusive'`
 * (which already signals VAT is folded into the gross prices), and invoicing
 * derives VAT from `unitPriceGross` + neutral `taxRate`, never from `totals.tax`.
 */
function mapTotals(order: ErliOrder): IncomingOrderTotals {
  const total = toMajorUnits(order.totalPrice);
  const shipping = toMajorUnits(order.delivery.price);
  const subtotal = round2(Math.max(0, total - shipping));

  return {
    subtotal,
    tax: 0,
    shipping,
    total,
    currency: 'PLN',
    taxTreatment: 'inclusive',
  };
}

/** Round a monetary amount to 2 decimals (guards IEEE-754 residue). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Maps Erli's `delivery.typeId`/`name` onto the neutral `OrderShipping`
 * reference (#1738). `methodId` is the routing-rule lookup key consumed by
 * `FulfillmentRoutingService.resolve` (via the order snapshot), so an Erli
 * order can divert to an OL-managed carrier per delivery method exactly like
 * an Allegro order. Returns `undefined` when Erli reports no `typeId` (older
 * orders / edge payloads) so the optional `shipping` key stays absent and
 * routing falls back to the omp_fulfilled default.
 */
function mapShipping(delivery: ErliOrderDelivery): OrderShipping | undefined {
  if (!delivery.typeId) {
    return undefined;
  }
  return {
    methodId: delivery.typeId,
    ...(delivery.name !== undefined && { methodName: delivery.name }),
  };
}

/**
 * Maps an Erli address onto the neutral `IncomingOrderAddress`. `address1` uses
 * Erli's full formatted street line when present, else composes
 * `street buildingNumber`; `flatNumber` (when not already folded into the full
 * line) rides `address2`. Field remap: `zip → postalCode`, `country → country`,
 * `companyName → company`. Returns `undefined` when the source address is absent.
 *
 * `nip` (#2822) is read only when `isInvoiceAddress` is set — Erli's own
 * schema declares the field on `invoiceAddress` only, and this function is
 * also called for `deliveryAddress`, so the flag is what keeps a wire field
 * that could later gain a value on the delivery side from silently becoming
 * a buyer tax id.
 */
function mapAddress(
  address: ErliOrderAddress | undefined,
  options: { isInvoiceAddress?: boolean } = {}
): IncomingOrderAddress | undefined {
  if (!address) {
    return undefined;
  }

  const composed = [address.street, address.buildingNumber].filter(Boolean).join(' ').trim();
  const address1 = address.address ?? composed;
  // Only surface flatNumber separately when address1 came from the structured
  // parts (the full formatted line already includes it). The `m.` prefix is the
  // Polish flat-number abbreviation — a deliberate PL-locale assumption, fine
  // while Erli is PL-only (#1081 review); revisit if Erli ever ships non-PL.
  const address2 =
    address.address === undefined && address.flatNumber ? `m. ${address.flatNumber}` : undefined;

  return {
    firstName: address.firstName,
    lastName: address.lastName,
    company: address.companyName,
    address1,
    address2,
    city: address.city ?? '',
    postalCode: address.zip ?? '',
    country: address.country ?? '',
    phone: address.phone,
    // Read only for the invoice address (#2822) — see the function docblock.
    ...(options.isInvoiceAddress ? { taxId: readSourceBuyerTaxId(address.nip) } : {}),
  };
}

/**
 * Projects Erli's `delivery.pickupPlace` onto the neutral `OrderPickupPoint`,
 * mirroring the shape produced by Allegro's `resolvePickupPoint`. The neutral
 * `id` is the buyer-selected locker code — Erli's `externalId` (the carrier-side
 * point code, e.g. `POZ08A`) when present, else the numeric internal `id`
 * stringified. Returns `undefined` for courier / home-delivery orders (no
 * `pickupPlace`) or when no locker id is resolvable, so the optional
 * `pickupPoint` field stays absent.
 *
 * `pointType` is classified from Erli's free-form `type`/`provider` when a
 * signal is present; absent a signal it is left unset (best-effort, mirroring
 * Allegro — the authoritative InPost classification happens downstream when the
 * point is resolved against `/v1/points`).
 */
function mapPickupPoint(pickupPlace?: ErliOrderPickupPlace): OrderPickupPoint | undefined {
  if (!pickupPlace) {
    return undefined;
  }

  const id = pickupPlace.externalId ?? (pickupPlace.id !== undefined ? String(pickupPlace.id) : undefined);
  if (!id) {
    return undefined;
  }

  return {
    id,
    name: pickupPlace.name,
    description: pickupPlace.address,
    pointType: classifyPickupPointType(id, pickupPlace.type, pickupPlace.name),
  };
}

/**
 * Best-effort InPost point-kind classification from Erli's free-form
 * `type`/`name`/id signals: a `pop`/`paczkopunkt` marker ⇒ `pop`, an
 * `apm`/`paczkomat`/`locker` marker ⇒ `apm`. Returns `undefined` when nothing
 * is classifiable — the neutral field then stays unset rather than guessing.
 */
function classifyPickupPointType(
  id: string,
  type?: string,
  name?: string,
): OrderPickupPointType | undefined {
  const haystack = `${id} ${type ?? ''} ${name ?? ''}`.toLowerCase();
  if (haystack.includes('pop') || haystack.includes('paczkopunkt')) {
    return 'pop';
  }
  if (haystack.includes('apm') || haystack.includes('paczkomat') || haystack.includes('locker')) {
    return 'apm';
  }
  return undefined;
}
