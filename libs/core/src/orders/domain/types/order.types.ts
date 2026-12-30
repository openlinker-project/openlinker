/**
 * Order Domain Types
 *
 * Type definitions for order domain operations. Defines core order structures
 * (Order, OrderItem, OrderTotals, Address), status values, and legacy filter
 * criteria. Consumed by application services that materialize unified orders
 * after ingestion through `OrderSourcePort`.
 *
 * @module libs/core/src/orders/domain/types
 */
import type { PickupPointType } from '@openlinker/core/shipping';
import type { TaxRateSource } from '@openlinker/core/products';

import type { PaymentMethod } from './payment-method.types';
import type { PaymentStatus } from './payment-status.types';
import type { CodToCollect } from './cod-to-collect.types';
import type { LineGift } from './incoming-order.types';
import type { OrderDeliveryWindow } from './order-delivery-window.types';

/**
 * Order status values
 *
 * Runtime array of all valid order status values. Used for validation,
 * Swagger documentation, and UI dropdowns. Follows OpenLinker engineering
 * standards: `as const` + derived union type pattern.
 */
export const OrderStatusValues = [
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;

/**
 * Order status type
 *
 * Derived union type from OrderStatusValues. Provides type safety
 * without runtime overhead.
 */
export type OrderStatus = (typeof OrderStatusValues)[number];

/**
 * Order filters
 *
 * Legacy filter criteria retained for `OrderProcessorManagerPort.getOrders`
 * and administrative queries. Not used by `OrderSourcePort`, which uses
 * cursor-based `OrderFeedInput` instead.
 */
export interface OrderFilters {
  /**
   * Start date for date range filter (inclusive)
   */
  dateFrom?: Date;

  /**
   * End date for date range filter (inclusive)
   */
  dateTo?: Date;

  /**
   * Filter orders updated since this date (for delta sync)
   */
  updatedSince?: Date;

  /**
   * Filter by order status(es)
   */
  status?: OrderStatus | OrderStatus[];

  /**
   * Maximum number of orders to return
   */
  limit?: number;

  /**
   * Number of orders to skip (for pagination)
   */
  offset?: number;
}

/**
 * Unified order structure used across the orders domain after ingestion.
 *
 * Populated by `OrderIngestionService.buildUnifiedOrder` from an `IncomingOrder`
 * once all item references are resolved to internal IDs.
 */
export interface Order {
  id: string;
  orderNumber?: string;
  status: string;
  customerId?: string;
  /**
   * Buyer email from the source platform (#948), carried through from
   * `IncomingOrder.customerEmail`. Persisted into the order snapshot (PII-gated)
   * so the Generate-Label recipient can be built without re-fetching the source.
   * Absent when the source didn't expose one.
   */
  customerEmail?: string;
  items: OrderItem[];
  totals: OrderTotals;
  shippingAddress?: Address;
  billingAddress?: Address;
  /**
   * Source-side shipping method reference. Carries `methodId` (the carrier-mapping
   * lookup key on the source connection) and an optional human label. Optional
   * because not every source platform exposes a method id (e.g. PrestaShop's
   * `OrderSourcePort` doesn't surface one today).
   */
  shipping?: OrderShipping;
  /**
   * Pickup-point (locker) reference. Present on Allegro orders shipped via InPost
   * Paczkomat or similar pickup networks. Carries the bare locker id alongside an
   * optional human label so destination adapters can either stamp the id into the
   * shipping address (MVP) or hand it to a module-aware carrier integration
   * (future). Decoupled from `shippingAddress` so it survives address normalization
   * and is greppable for downstream features.
   */
  pickupPoint?: OrderPickupPoint;
  /**
   * Allegro Smart! free-delivery eligibility flag, carried through from the
   * source `IncomingOrder`. Informational only — no business logic depends on
   * it in v1; future surfaces (filtering, analytics, badges) read this signal.
   * Absent (`undefined`) for non-Allegro sources and for Allegro orders
   * predating the Smart! program.
   */
  deliverySmart?: boolean;
  /**
   * The source says it ships this order itself (#3636), carried through from
   * `IncomingOrder`. Absent means "not asserted", never "the seller ships".
   */
  fulfilledBySource?: true;
  /** Source-reported payment status (#928); absent when the source did not report it. */
  paymentStatus?: PaymentStatus;
  /** How the buyer pays (#3294); see `IncomingOrder.paymentMethod`. Absent = not reported. */
  paymentMethod?: PaymentMethod;
  /** Carried through from `IncomingOrder` (#4368); only ever `true`. */
  isGiftOrder?: true;
  /** Whether the buyer asked for an invoice (#4437); see `IncomingOrder.buyerWantsInvoice`. Absent = not reported. */
  buyerWantsInvoice?: boolean;
  /**
   * Carried through from `IncomingOrder`. The buyer's checkout message to the seller (#3538). Three states, like
   * `buyerTaxId` (#2599): a string is the note verbatim, `null` means the
   * source asserted the buyer left none, absent means the adapter could not
   * read the field - never "no note". Coerce a raw source value with
   * `readSourceBuyerNote`. Free text, so it is PII-gated at persistence.
   */
  buyerNote?: string | null;
  /** Source's own opaque payment-method id (#3474); see `IncomingOrder.sourcePaymentMethod`. */
  sourcePaymentMethod?: string;
  /** Display name for `sourcePaymentMethod` (#3775); see `IncomingOrder.sourcePaymentMethodLabel`. */
  sourcePaymentMethodLabel?: string;
  /**
   * Marketplace-sourced cash-on-delivery collect amount (#1435). Present only
   * for a cash-on-delivery order whose source exposes the collectable amount
   * (Allegro `summary.totalToPay`). Absent for prepaid orders and for sources
   * that don't surface it (legacy / non-Allegro COD → operator-typed fallback).
   * The dispatch gate prefers this over the operator-supplied dispatch amount.
   */
  codToCollect?: CodToCollect;
  /**
   * When the buyer placed the order on the source marketplace (#926). Distinct
   * from `createdAt`/`updatedAt`, which are OpenLinker's ingestion clocks — this
   * is the operationally meaningful date for SLA and "how old is this order"
   * judgments. Optional: absent for sources that don't expose a placed time and
   * for records ingested before this field existed.
   */
  placedAt?: Date;
  /**
   * Marketplace dispatch (ship-by) commitment window, carried through from the
   * source `IncomingOrder` (#927). The SLA deadline is `dispatchTime.to`. A
   * platform-agnostic concept — Allegro maps its `delivery.time.dispatch` here,
   * future sources map their own handling-time/ship-by. Absent for sources that
   * don't express a dispatch SLA (e.g. PrestaShop shop orders).
   */
  dispatchTime?: OrderDispatchWindow;
  /** When the channel promised the parcel to the buyer (#4663). Absent when it does not say. */
  deliveryTime?: OrderDeliveryWindow;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Source-side shipping reference attached to an `Order` / `IncomingOrder` /
 * `OrderCreate`. `methodId` is required when the object is present — it's the
 * carrier-mapping lookup key and the whole point of having the object. The
 * outer `shipping?:` carries the optionality.
 */
export interface OrderShipping {
  methodId: string;
  methodName?: string;
}

/**
 * Marketplace dispatch (ship-by) commitment window (#927). Both bounds are ISO
 * 8601 timestamp strings. `from` is when dispatch may begin; `to` is the
 * **ship-by deadline** the SLA surfaces (the latest acceptable dispatch). A
 * neutral concept: every order-source maps its platform-native dispatch
 * commitment onto this shape (Allegro `delivery.time.dispatch`). Either bound
 * may be absent.
 */
export interface OrderDispatchWindow {
  from?: string;
  to?: string;
  /**
   * True when the deadline is an OL-side ESTIMATE rather than a
   * marketplace-authoritative commitment (#1776). Erli derives its window from
   * per-offer (falling back to connection-default) handling time and marks it
   * `estimated: true`; Allegro carries the platform-authoritative
   * `delivery.time.dispatch` and leaves this absent. Rides the JSONB snapshot
   * verbatim; the API surfaces it as the derived `dispatchByEstimated` flag.
   */
  estimated?: boolean;
}

/**
 * Pickup-point kind (#1433) carried on a source order — `apm` (InPost
 * Paczkomat / unattended locker) vs `pop` (PaczkoPunkt / attended partner
 * point). Defined locally in `orders` (its own runtime `as const` source of
 * truth) rather than value-imported from `@openlinker/core/shipping`, to avoid
 * a runtime `orders → shipping` edge (shipping already depends on orders). Kept
 * value-identical to `PickupPointType` in shipping — enforced at type-check
 * time by the `_OrderPickupPointTypeParity` drift guard below (type-only, so it
 * erases at build time).
 */
export const OrderPickupPointTypeValues = ['apm', 'pop'] as const;
export type OrderPickupPointType = (typeof OrderPickupPointTypeValues)[number];

/**
 * Compile-time drift guard (#1433): `OrderPickupPointType` must stay
 * value-identical to shipping's `PickupPointType`. The `import type` above
 * erases at build time, so this adds NO runtime `orders → shipping` edge — the
 * local `OrderPickupPointTypeValues` remains the runtime source of truth; this
 * only borrows the shipping type at the type level. If either union gains or
 * drops a member the two stop being mutually assignable and
 * `OrderPickupPointTypeParity` fails its `extends true` constraint at
 * type-check time. Exported (not re-exported from the `orders` barrel) so the
 * `tsc -b` unused-declaration check counts it as used.
 */
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type AssertTrue<T extends true> = T;
export type OrderPickupPointTypeParity = AssertTrue<
  MutuallyAssignable<OrderPickupPointType, PickupPointType>
>;

/**
 * Pickup-point reference (InPost Paczkomat locker etc.). `id` is the bare
 * locker code (e.g. `POZ08A`); `name` and `description` are operator-facing
 * labels (`Paczkomat POZ08A` / `Stacja paliw BP`).
 */
export interface OrderPickupPoint {
  id: string;
  name?: string;
  description?: string;
  /**
   * Classified point kind (#1433). For Allegro pickup-point orders the
   * ingestion adapter infers this from the id/name heuristic (no network
   * call in the hot path). Absent when no signal is available.
   */
  pointType?: OrderPickupPointType;
}

export interface OrderItem {
  id: string;
  productId: string;
  variantId?: string;
  quantity: number;
  price: number;
  sku?: string;

  /**
   * The gross (tax-inclusive) UNIT price the SOURCE itself reported for this
   * line, when it reports one. Absent means the source did not.
   *
   * It exists because a document's lines are gross by contract
   * (`InvoiceLine.unitPriceGross`, `FiscalTransactionLine.unitPriceGross`) and
   * `price` is net on a net-priced source, so without a carrier those sources
   * could not produce a document at all. `describeNetPricedOrderRefusal`
   * (`@openlinker/core/sales-documents`) names this exact escape hatch: the
   * refusal "clears only if the source adapter itself starts reporting gross
   * line prices". This field is how an adapter reports them.
   *
   * **Carrying a reported figure is not computing tax.** ADR-063 § 5 forbids
   * core from `net * (1 + rate)`; nothing here multiplies by a rate. An adapter
   * reads the value its platform already stores (PrestaShop
   * `order_detail.unit_price_tax_incl`) or sums components the platform already
   * reported (WooCommerce `total + total_tax`, divided by quantity) - summing
   * and dividing are exactly what ADR-063 permits.
   *
   * It is a SECOND field rather than a change to `price` on purpose. `price`
   * and `totals.taxTreatment` describe each other, and `taxTreatment` also
   * drives destination-side net conversion (PrestaShop `specific_price`
   * pinning, the ADR-063 net-sales path). Moving gross into `price` would
   * silently re-price those paths; adding a field beside it cannot.
   */
  unitPriceGross?: number;

  /**
   * Source-reported display label, propagated from `IncomingOrderItem.name`
   * by `OrderIngestionService.buildUnifiedOrder`. Optional because not every
   * order-source adapter populates it.
   */
  name?: string;

  /**
   * Absolute product-image URL when the source supplies one. Reserved for
   * future enrichment — no current adapter sets this on ingestion.
   */
  imageUrl?: string;

  /**
   * The tax rate this line carries, as a neutral percent-as-string code
   * (`'23'`, `'8'`, `'5'`, `'0'`, `'zw'`, `'np'`, `'oo'`) — #2054, ADR-063.
   *
   * **The stored order snapshot is the only place a rate is settled.** It is
   * resolved once at ingestion from OpenLinker's own catalogue projection
   * (variant override first, then the product), so issuance never depends on
   * the shop being reachable and re-reading the order cannot move a figure a
   * document was already issued against.
   *
   * Absent means the rate was never established, which HOLDS the document
   * rather than defaulting it. `'0'` is a rate, not an absence.
   */
  taxRate?: string;

  /**
   * ISO 3166-1 alpha-2 the rate was resolved against. **Provenance only** — it
   * is never compared with the buyer's country and blocks nothing.
   */
  taxRateCountry?: string;

  /**
   * Which system stated the rate: the shop (ProductMaster) or the sales
   * channel. Absent alongside an absent `taxRate` means it was never read.
   *
   * Carried on the line rather than derived downstream (#2245 F3): without it
   * *no rate*, *never read* and *pre-rollout* all reach a reader as the same
   * `undefined`, and a provenance caption has nothing to render.
   */
  taxSource?: TaxRateSource;

  /**
   * When the rate was read from that system, ISO 8601. Shown rather than
   * enforced — there is no freshness rule, because rate changes are announced
   * ahead and do not apply retroactively (ADR-063 § 4).
   */
  taxRateReadAt?: string;

  /**
   * The rate the CHANNEL reported, recorded ONLY when it disagreed with the
   * shop's (#2254, epic F1).
   *
   * Present means a conflict: the shop won, the document was issued on its
   * rate, and this is the other number so the operator can see both and decide
   * which system to correct. Absent means the two agreed, or only one of them
   * answered - neither of which is a conflict.
   *
   * It is deliberately NOT a gate reason. `invoicingBlockedBadge` suppresses a
   * badge whenever an invoice exists, and a non-blocking conflict always has
   * one, so routing this through the block machinery would make it unrenderable
   * on the very rows it describes.
   */
  taxRateChannel?: string;

  /** Present when the line is a gift. Absent means an ordinary line. */
  gift?: LineGift;

  /**
   * Units of the mapped variant per sold unit (e.g. an Allegro multipack).
   * Absent means 1. A value above 1 on a variant with no bundle definition
   * holds the order, since reserving or shipping one unit would under-deliver.
   */
  packQuantity?: number;
}

/**
 * How monetary amounts express tax.
 *
 * `inclusive` (gross) — `OrderItem.price`, `subtotal`, and `total` INCLUDE tax;
 * marketplaces (e.g. Allegro) report buyer-paid gross prices this way.
 * `exclusive` (net) — those amounts EXCLUDE tax.
 */
export const PriceTaxTreatmentValues = ['inclusive', 'exclusive'] as const;
export type PriceTaxTreatment = (typeof PriceTaxTreatmentValues)[number];

export interface OrderTotals {
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  currency: string;

  /**
   * Whether `subtotal` / `total` and the per-line `OrderItem.price` include tax
   * (`inclusive`/gross) or exclude it (`exclusive`/net). Optional and
   * source-uniform: absent means "not asserted by the source", and a
   * destination falls back to its prior assumption. Destinations that price
   * net (e.g. PrestaShop `specific_price`) use this to decide whether the
   * buyer-paid amount must be converted to net before pinning.
   *
   * **This is the order-wide inclusivity flag, and it is all it is.** It used
   * to add that "the tax *rate* itself stays destination-side, never on the
   * order contract"; ADR-063 reverses that half (adopting ADR-014's own
   * amendment), because one aggregate `tax` plus one order-wide treatment
   * cannot describe a mixed-rate basket. The per-line rate now lives on
   * `OrderItem.taxRate`. The inclusivity half is unchanged: it really is
   * source-uniform, and it stays here.
   */
  taxTreatment?: PriceTaxTreatment;

  /**
   * How `total` ALONE expresses tax, when that diverges from `taxTreatment`
   * (#2829). `taxTreatment` is source-uniform by design (it also governs
   * per-line/`subtotal` net-conversion, e.g. PrestaShop's `specific_price`
   * pinning and the ADR-063 net-sales tax-rate resolution) and MUST NOT be
   * repurposed to describe `total` alone — a source whose line prices are
   * genuinely net but whose `total` is genuinely gross (PrestaShop:
   * `order_details.product_price` is net per #2440, `total_paid_tax_incl` is
   * gross) cannot express that with one flag.
   *
   * Absent means "same as `taxTreatment`" — every consumer of `total`'s own
   * inclusivity (today: the sales-document `orderTotalGross` rule condition
   * via `toSalesDocumentOrderFacts`, and its operator-facing projection
   * counterpart `SalesDocumentViewService.toOrderFacts`, both of which read
   * `totalTaxTreatment ?? taxTreatment` — the two must agree, or an order
   * could be ROUTED as gross while the surface that reports which document it
   * gets still evaluates it as net-priced) falls back to `taxTreatment` when
   * this is unset, so a source that doesn't set it behaves exactly as before.
   * Never read by `convertGrossToNet` or the net-sales tax-rate path — those
   * describe the per-line/subtotal treatment and must keep reading
   * `taxTreatment`.
   *
   * WooCommerce has the identical structural split (net line prices, genuinely
   * gross `total`) and sets this field too (#2836), mirroring PrestaShop.
   */
  totalTaxTreatment?: PriceTaxTreatment;

  /**
   * Gross (tax-inclusive) shipping as the SOURCE reported it, when it reports
   * it. Absent means it did not; `shipping` stays whatever `taxTreatment` says
   * it is and is untouched by this field.
   *
   * The per-line counterpart of `OrderItem.unitPriceGross`, and needed for the
   * same reason: a document's shipping line is gross, so on a net-priced source
   * composing it from `shipping` would mislabel a net figure. PrestaShop reports
   * `total_shipping_tax_incl`; WooCommerce reports `shipping_total` and
   * `shipping_tax` separately and the adapter sums them.
   *
   * Distinct from `totalTaxTreatment`, which says how `total` ALONE expresses
   * tax and carries no shipping figure of its own.
   */
  shippingGross?: number;

  /**
   * The VAT rate the SOURCE charged on delivery, as a percent-as-string code
   * (`'23'`, `'8'`, `'0'`; ADR-063 vocabulary). Absent means the source did not
   * report exactly one rate - never `0`. Carried, never computed (ADR-063): it
   * only lets a document state the delivery rate when the basket's items carry
   * none, and an operator `fixed` delivery rate always wins over it.
   */
  shippingTaxRate?: string;

  /**
   * A whole-order discount the SOURCE applied and did NOT put on any line,
   * as the source itself reports it. Absent means it reported none - never
   * that there was none, and never `0`.
   *
   * It exists because such a discount is otherwise invisible in an order's own
   * arithmetic: PrestaShop applies a `CartRule` outside
   * `OrderDetail::setSpecificPrice()`, so the per-line `reduction_*` fields
   * read `0.00` while `total` is net of it. The lines then sum to more than the
   * total, and a document composed from them asks the buyer for more than they
   * were charged.
   *
   * Carried, never acted on. OpenLinker does not apportion it across the lines:
   * it does not know which lines it belonged to, and FA(3) can only express a
   * discount per line (`P_10`, inside `FaWiersz`), so folding it in would mean
   * inventing an attribution for a legal document. What it does is let a
   * refusal say WHY the figures disagree instead of only that they do.
   *
   * The source's own figure, on the same terms as `shippingGross` - gross when
   * the source reports it gross, and never derived here.
   */
  discountTotal?: number;
}

export interface Address {
  /**
   * Buyer tax identifier as the source reported it (#2599). Three states, and
   * they are not interchangeable: absent = the source asserted nothing, `null`
   * = the source asserted the buyer has none, a string = the id verbatim.
   *
   * Carried unvalidated, and normalised only by trimming surrounding
   * whitespace - no national format is applied here
   * (ADR-026 keeps country specifics in the provider adapter). Read it through
   * `readBuyerTaxId` rather than reaching for the field, so billing-first
   * precedence lives in one place.
   */
  taxId?: string | null;
  firstName?: string;
  lastName?: string;
  company?: string;
  address1: string;
  address2?: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
  phone?: string;
}
