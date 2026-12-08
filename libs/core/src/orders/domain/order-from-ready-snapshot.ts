/**
 * orderFromReadySnapshot — rehydrate a persisted `ready` OrderRecord into a typed Order (#1119)
 *
 * Pure derivation (no I/O): the only `Order` producer today is private to the
 * ingestion service, so invoicing needs a typed accessor to reconstruct an
 * `Order` from `OrderRecord.orderSnapshot` for command composition. Asserts the
 * record is `ready` (a `recordStatus: 'awaiting_mapping'` snapshot holds a raw
 * IncomingOrder, NOT a resolved Order), rehydrates ISO date strings back to
 * `Date`, and throws `OrderSnapshotUnavailableError` (PII-clean) when buyer
 * identity/address is redacted/missing under the PII-storage configuration.
 *
 * That buyer gate is OPT-OUTABLE (`{ requireBuyer: false }`, #1908): it exists
 * because an invoice must name its buyer, which is not true of every document a
 * caller composes from an order. A fiscal registration needs no named buyer
 * (ADR-042), so requiring one would make fiscalization unusable under
 * `OL_STORE_PII=false`, where every persisted address is a `[REDACTED]`
 * placeholder. The opt-out is a flag on THIS reader rather than a second
 * snapshot reader, which would drift from it field by field.
 *
 * @module libs/core/src/orders/domain
 */
import type { OrderRecord } from './entities/order-record.entity';
import type {
  Address,
  Order,
  OrderItem,
  OrderPickupPoint,
  OrderShipping,
  OrderTotals,
} from './types/order.types';
import { OrderPickupPointTypeValues } from './types/order.types';
import { OrderSnapshotUnavailableError } from './exceptions/order-snapshot-unavailable.error';
import { REDACTED_PLACEHOLDER } from './order-address-redaction';
import { isTaxRateSource } from '@openlinker/core/products';
import { isPaymentMethod } from './types/payment-method.types';
import { readLineGift } from './types/incoming-order.types';
import { isPaymentStatus } from './types/payment-status.types';

/**
 * The placeholder `redactAddress` writes for a PII-redacted field. Imported
 * from the one implementation (#2283) rather than re-declared, so a change to
 * the redaction rule cannot leave this reader silently matching the old token.
 */
const REDACTED = REDACTED_PLACEHOLDER;

/** Caller-declared expectations of the rehydrated order. */
export interface OrderFromReadySnapshotOptions {
  /**
   * Refuse a snapshot carrying no usable (non-redacted) buyer address.
   *
   * Defaults to `true`, which is the invoicing contract: a buyer profile is
   * mandatory on an invoice, so a redacted snapshot must fail loudly rather
   * than emit `[REDACTED]` onto a fiscal document. A caller composing a document
   * that names no buyer passes `false`; the addresses are still rehydrated
   * verbatim, redaction placeholders included, so such a caller must not read
   * buyer identity off them.
   */
  requireBuyer?: boolean;
}

/**
 * Reconstruct a typed {@link Order} from a `ready` {@link OrderRecord}.
 *
 * @throws {OrderSnapshotUnavailableError} when the record is not `ready`, or -
 *   unless `options.requireBuyer` is `false` - its buyer identity/address is
 *   redacted/missing so no buyer profile can derive.
 */
export function orderFromReadySnapshot(
  record: OrderRecord,
  options: OrderFromReadySnapshotOptions = {},
): Order {
  if (record.recordStatus !== 'ready') {
    throw new OrderSnapshotUnavailableError(
      record.internalOrderId,
      'order record is not in `ready` recordStatus (snapshot holds a raw incoming order, not a resolved order)',
    );
  }

  const snapshot = record.orderSnapshot;

  const billingAddress = readAddress(snapshot.billingAddress);
  const shippingAddress = readAddress(snapshot.shippingAddress);

  // The invoicing command composer derives the buyer profile from billing,
  // falling back to shipping. When PII storage is off, addresses are persisted
  // with `[REDACTED]` placeholders, so no usable buyer profile can be
  // reconstructed. Fail PII-clean (cites only the order id) rather than emit a
  // `[REDACTED]` buyer onto a fiscal document. A caller whose document names no
  // buyer opts out - the gate is about the BUYER PROFILE, not about the snapshot
  // being readable.
  if (options.requireBuyer !== false) {
    const usable = firstUsableAddress(billingAddress, shippingAddress);
    if (!usable) {
      throw new OrderSnapshotUnavailableError(
        record.internalOrderId,
        'no usable buyer address in the order snapshot (missing or PII-redacted)',
      );
    }
  }

  const order: Order = {
    id: asString(snapshot.id, record.internalOrderId),
    status: asString(snapshot.status, 'unknown'),
    items: readItems(snapshot.items),
    totals: readTotals(snapshot.totals),
    createdAt: asDate(snapshot.createdAt, record.createdAt),
    updatedAt: asDate(snapshot.updatedAt, record.updatedAt),
  };

  if (typeof snapshot.orderNumber === 'string') {
    order.orderNumber = snapshot.orderNumber;
  }
  // placedAt is optional on Order (unlike createdAt/updatedAt) so there is no
  // record-level fallback to substitute - a snapshot without it stays without
  // it (invoicing then omits the sale date rather than guessing, #1525).
  const placedAt = asOptionalDate(snapshot.placedAt);
  if (placedAt !== undefined) {
    order.placedAt = placedAt;
  }
  if (typeof snapshot.customerId === 'string') {
    order.customerId = snapshot.customerId;
  }
  // #1797: without this, a manually re-issued/bulk-issued/corrected invoice
  // (every path that goes through `rehydrateOrder` → `orderFromReadySnapshot`)
  // silently drops the buyer's e-mail even though the snapshot has it, so
  // `BuyerProfile.email` ends up `null` and `sendByEmail` 422s regardless of
  // the mapper fix.
  if (typeof snapshot.customerEmail === 'string') {
    order.customerEmail = snapshot.customerEmail;
  }
  // #3294: without this every invoice path that rehydrates an order (auto-issue,
  // manual, bulk, correction) composed its command with no payment method, so
  // the form of payment never reached the provider. Present-only, and an
  // unrecognised stored value reads as absent rather than being passed on.
  const paymentMethod = isPaymentMethod(snapshot.paymentMethod)
    ? snapshot.paymentMethod
    : record.paymentMethod;
  if (paymentMethod !== null && paymentMethod !== undefined) {
    order.paymentMethod = paymentMethod;
  }
  // #4437: the auto-issue gate rehydrates through here too, so dropping the
  // fact would make a `buyerWantsInvoice` rule silently stop matching.
  const buyerWantsInvoice =
    typeof snapshot.buyerWantsInvoice === 'boolean' ? snapshot.buyerWantsInvoice : record.buyerWantsInvoice;
  if (buyerWantsInvoice !== null && buyerWantsInvoice !== undefined) {
    order.buyerWantsInvoice = buyerWantsInvoice;
  }
  // #3583: a batch run rebuilds each queued order from its snapshot and asks
  // the auto-issue gate again, which issues a batched order only when it is
  // paid. Dropping the status made every queued order read as "not paid yet",
  // so the run issued nothing and cleared the queue. Present-only, and an
  // unrecognised stored value reads as absent.
  if (isPaymentStatus(snapshot.paymentStatus)) {
    order.paymentStatus = snapshot.paymentStatus;
  }
  if (billingAddress) {
    order.billingAddress = billingAddress;
  }
  if (shippingAddress) {
    order.shippingAddress = shippingAddress;
  }
  // Source-side delivery method + pickup point (#3340/#2729): needed by the
  // auto-dispatch trigger to resolve a carrier-neutral `DeliveryIntent`
  // (locker vs courier) and a paczkomat id, mirroring the
  // `OrderRecordService.persistOrder` writer's own present-only convention -
  // absent from the snapshot means the source didn't expose one, never a
  // synthesized default.
  const shipping = readShipping(snapshot.shipping);
  if (shipping) {
    order.shipping = shipping;
  }
  const pickupPoint = readPickupPoint(snapshot.pickupPoint);
  if (pickupPoint) {
    order.pickupPoint = pickupPoint;
  }

  return order;
}

/** Narrow an unknown snapshot value into an {@link OrderShipping}; `undefined` when absent/malformed. */
function readShipping(value: unknown): OrderShipping | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.methodId !== 'string') {
    return undefined;
  }
  const shipping: OrderShipping = { methodId: raw.methodId };
  if (typeof raw.methodName === 'string') shipping.methodName = raw.methodName;
  return shipping;
}

/** Narrow an unknown snapshot value into an {@link OrderPickupPoint}; `undefined` when absent/malformed. */
function readPickupPoint(value: unknown): OrderPickupPoint | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string') {
    return undefined;
  }
  const pickupPoint: OrderPickupPoint = { id: raw.id };
  if (typeof raw.name === 'string') pickupPoint.name = raw.name;
  if (typeof raw.description === 'string') pickupPoint.description = raw.description;
  if (
    typeof raw.pointType === 'string' &&
    (OrderPickupPointTypeValues as readonly string[]).includes(raw.pointType)
  ) {
    pickupPoint.pointType = raw.pointType as OrderPickupPoint['pointType'];
  }
  return pickupPoint;
}

/** Pick the first address the command composer would accept (billing wins). */
function firstUsableAddress(
  billing: Address | undefined,
  shipping: Address | undefined,
): Address | undefined {
  if (billing && !isRedactedAddress(billing)) {
    return billing;
  }
  if (shipping && !isRedactedAddress(shipping)) {
    return shipping;
  }
  return undefined;
}

/** An address whose load-bearing fields were PII-redacted yields no buyer profile. */
function isRedactedAddress(address: Address): boolean {
  return address.address1 === REDACTED || address.city === REDACTED;
}

/** Narrow an unknown snapshot value into an {@link Address}; `undefined` when absent/malformed. */
function readAddress(value: unknown): Address | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.address1 !== 'string' || typeof raw.city !== 'string') {
    return undefined;
  }
  const address: Address = {
    address1: raw.address1,
    city: raw.city,
    postalCode: typeof raw.postalCode === 'string' ? raw.postalCode : '',
    country: typeof raw.country === 'string' ? raw.country : '',
  };
  if (typeof raw.firstName === 'string') address.firstName = raw.firstName;
  if (typeof raw.lastName === 'string') address.lastName = raw.lastName;
  if (typeof raw.company === 'string') address.company = raw.company;
  // Three states, so `null` is admitted alongside a string: the snapshot key
  // being absent means the source asserted nothing, while a stored `null` means
  // it asserted the buyer has none. Collapsing them here would hand the
  // manual-issuance path a different answer than the auto-issue path gets from
  // the live Order.
  if (typeof raw.taxId === 'string' || raw.taxId === null) {
    address.taxId = raw.taxId;
  }
  if (typeof raw.address2 === 'string') address.address2 = raw.address2;
  if (typeof raw.state === 'string') address.state = raw.state;
  if (typeof raw.phone === 'string') address.phone = raw.phone;
  return address;
}

/** Narrow the snapshot's `items` array into typed {@link OrderItem}s. */
function readItems(value: unknown): OrderItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((raw): OrderItem => {
    const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const orderItem: OrderItem = {
      id: asString(item.id, ''),
      productId: asString(item.productId, ''),
      quantity: typeof item.quantity === 'number' ? item.quantity : 0,
      price: typeof item.price === 'number' ? item.price : 0,
    };
    if (typeof item.variantId === 'string') orderItem.variantId = item.variantId;
    if (typeof item.sku === 'string') orderItem.sku = item.sku;
    if (typeof item.name === 'string') orderItem.name = item.name;
    if (typeof item.imageUrl === 'string') orderItem.imageUrl = item.imageUrl;
    // #2054/#2254 — the per-line tax fields. This function is an ALLOWLIST, so
    // a field omitted here is silently dropped, and every MANUAL issuance path
    // (`POST /invoices`, bulk issue, corrections) rehydrates through it. Leaving
    // the rate out made a correctly rated order read as rate-less and refused by
    // the #2248 gate, while the auto-issue path - which composes from the live
    // `Order` and never touches this function - was fine. Caught by a curl pass,
    // not by a unit test, precisely because the two paths diverge here.
    if (typeof item.taxRate === 'string') orderItem.taxRate = item.taxRate;
    if (typeof item.taxRateCountry === 'string') orderItem.taxRateCountry = item.taxRateCountry;
    if (isTaxRateSource(item.taxSource)) {
      orderItem.taxSource = item.taxSource;
    }
    if (typeof item.taxRateReadAt === 'string') orderItem.taxRateReadAt = item.taxRateReadAt;
    if (typeof item.taxRateChannel === 'string') orderItem.taxRateChannel = item.taxRateChannel;
    // The source-reported gross unit price. Same allowlist trap as the rate
    // fields above: omitted here, a net-priced order that CAN be invoiced would
    // be refused on every manual-issuance path while the auto path succeeded.
    // `Number.isFinite` rather than the bare `typeof` used above, because this
    // figure lands on a fiscal document and a NaN there is not recoverable.
    if (typeof item.unitPriceGross === 'number' && Number.isFinite(item.unitPriceGross)) {
      orderItem.unitPriceGross = item.unitPriceGross;
    }
    // #3929 - same allowlist trap: a multipack size lost on read would let the
    // hold re-check treat the line as one unit and let it through. Only a
    // finite value above zero is a pack size.
    const gift = readLineGift(item.gift);
    if (gift) orderItem.gift = gift;
    if (
      typeof item.packQuantity === 'number' &&
      Number.isFinite(item.packQuantity) &&
      item.packQuantity > 0
    ) {
      orderItem.packQuantity = item.packQuantity;
    }
    return orderItem;
  });
}

/** Narrow the snapshot's `totals` object into typed {@link OrderTotals}. */
function readTotals(value: unknown): OrderTotals {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const totals: OrderTotals = {
    subtotal: typeof raw.subtotal === 'number' ? raw.subtotal : 0,
    tax: typeof raw.tax === 'number' ? raw.tax : 0,
    shipping: typeof raw.shipping === 'number' ? raw.shipping : 0,
    total: typeof raw.total === 'number' ? raw.total : 0,
    currency: typeof raw.currency === 'string' ? raw.currency : '',
  };
  if (raw.taxTreatment === 'inclusive' || raw.taxTreatment === 'exclusive') {
    totals.taxTreatment = raw.taxTreatment;
  }
  // #2829/#2832 — same allowlist, same failure mode as the per-line tax
  // fields above: an omitted field here is silently dropped from every
  // rehydrated `Order`, and a PrestaShop order's total-only gross assertion
  // would vanish on any manual-issuance path that reaches this function.
  if (raw.totalTaxTreatment === 'inclusive' || raw.totalTaxTreatment === 'exclusive') {
    totals.totalTaxTreatment = raw.totalTaxTreatment;
  }
  if (typeof raw.shippingGross === 'number' && Number.isFinite(raw.shippingGross)) {
    totals.shippingGross = raw.shippingGross;
  }
  if (typeof raw.shippingTaxRate === 'string' && raw.shippingTaxRate.trim() !== '') {
    totals.shippingTaxRate = raw.shippingTaxRate.trim();
  }
  if (typeof raw.discountTotal === 'number' && Number.isFinite(raw.discountTotal)) {
    totals.discountTotal = raw.discountTotal;
  }
  return totals;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * The instant a sales-document rule's dates are compared with (#4488): the
 * source's `placedAt`, else the source's `createdAt` - read off the snapshot
 * exactly as {@link orderFromReadySnapshot} rehydrates them, so the routing
 * facts built from a record (job, preview, order check) and the gate's facts
 * built from the `Order` (`placedAt ?? createdAt`) name the same instant. The
 * record's own `createdAt` (when OpenLinker stored the row) stands in only
 * when the snapshot carries no usable time, as it does in the rehydration.
 */
export function salesDocumentPlacedAt(record: Pick<OrderRecord, 'orderSnapshot' | 'createdAt'>): Date {
  const snapshot = record.orderSnapshot;
  return asOptionalDate(snapshot['placedAt']) ?? asDate(snapshot['createdAt'], record.createdAt);
}

/**
 * Nullable variant of {@link asDate}: rehydrate an ISO date string (the
 * persisted snapshot shape) or a `Date` instance to a VALID `Date`, or
 * `undefined` when the value is absent/unparseable/invalid - the no-fallback
 * semantics optional fields like `placedAt` need (#1525 review round 2).
 */
function asOptionalDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' && !(value instanceof Date)) {
    return undefined;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/** Rehydrate an ISO date string (the persisted snapshot shape) back to a `Date`. */
function asDate(value: unknown, fallback: Date): Date {
  return asOptionalDate(value) ?? fallback;
}
