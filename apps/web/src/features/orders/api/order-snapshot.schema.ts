/**
 * Order Snapshot Schema
 *
 * Zod schemas for extracting typed view-model data from an OrderRecord's
 * opaque `orderSnapshot` field. Parses each sub-tree (items, totals,
 * shipping/billing address) independently so that a single malformed
 * section never blanks the whole detail page. Non-fatal parse failures
 * are surfaced via `parseWarnings` so the page can show a "why is this
 * empty?" breadcrumb rather than failing silently.
 *
 * @module apps/web/src/features/orders/api
 */
import { z } from 'zod/v4';
import { PaymentMethodValues, type PaymentMethod } from '../../../shared/types/payment-method.types';

// Re-exported so existing readers keep importing it from the snapshot schema.
export { PaymentMethodValues, type PaymentMethod };

// Optional string fields use `.nullish()` (string | null | undefined), not
// `.optional()` (string | undefined): the persisted snapshot serialises absent
// values as JSON `null` (e.g. the Allegro adapter emits `company: null`), and a
// bare `.optional()` rejects `null` — failing the whole sub-tree's `safeParse`
// and blanking the entire address from one empty field. `.nullish()` tolerates
// both shapes so a single null never drops the section.
const addressSchema = z.object({
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  company: z.string().nullish(),
  address1: z.string(),
  address2: z.string().nullish(),
  city: z.string(),
  state: z.string().nullish(),
  postalCode: z.string(),
  country: z.string(),
  phone: z.string().nullish(),
});

const orderItemSchema = z.object({
  id: z.string(),
  productId: z.string().nullish(),
  variantId: z.string().nullish(),
  quantity: z.number(),
  price: z.number(),
  /**
   * Tax-inclusive unit price, present when the source priced the line net
   * (`price` is then the net figure). The shipping-split weight uses it so the
   * preview divides delivery by the same gross the document does (#3909).
   */
  unitPriceGross: z.number().nullish(),
  sku: z.string().nullish(),
  name: z.string().nullish(),
  imageUrl: z.string().nullish(),
  /**
   * Per-line tax (#2054 / #2254). The neutral percent-as-string code, plus the
   * provenance the column's caption needs.
   *
   * `taxSource` and `taxRateReadAt` are on the SNAPSHOT line rather than only on
   * a line-item table, and that is what makes the column buildable: without
   * them, *no rate*, *never read* and *pre-rollout* all arrive as the same
   * `null` and a caption has no source to name.
   *
   * `taxRateChannel` is written only when the channel disagreed with the shop,
   * so its presence IS the conflict - no client-side comparison, and nothing to
   * get wrong when only one side answered.
   */
  taxRate: z.string().nullish(),
  taxRateCountry: z.string().nullish(),
  /**
   * `'backfill'` (#2440) is a rate derived from the CURRENT catalogue by the
   * backfill sweep, for a line that predates the per-line tax-rate epic —
   * best-effort provenance, never a confirmed shop/channel read. Render it
   * as "estimated from catalogue", distinct from both other sources.
   */
  // `'operator'` (#4461): picked by an operator for a line with no catalogue product.
  taxSource: z.enum(['shop', 'channel', 'backfill', 'operator']).nullish(),
  taxRateReadAt: z.string().nullish(),
  taxRateChannel: z.string().nullish(),
  /**
   * Present on a gift line (#3940): who decided it was a gift. Absent means an
   * ordinary line. A source this build does not know drops the mark rather than
   * the line, so an unfamiliar value shows an ordinary line, never an error.
   */
  gift: z
    .object({
      source: z.enum(['channel', 'cart-rule', 'ol-rule', 'operator']),
      ruleRef: z.string().nullish(),
      documentForm: z.string().nullish(),
    })
    .nullish()
    .catch(undefined),
});

/**
 * Tax-treatment values — hand-mirrored from `PriceTaxTreatmentValues` in
 * `libs/core/src/orders/domain/types/order.types.ts` per the FE-001 contract
 * strategy. The backend already pins `totals.taxTreatment` into the persisted
 * snapshot (#895/ADR-014); surfacing it here is a read-only extension, not a
 * new field. Keep in sync with the core constant if the vocabulary changes.
 */
export const ParsedOrderTaxTreatmentValues = ['inclusive', 'exclusive'] as const;
export type ParsedOrderTaxTreatment = (typeof ParsedOrderTaxTreatmentValues)[number];

const orderTotalsSchema = z.object({
  subtotal: z.number(),
  tax: z.number(),
  shipping: z.number(),
  /** Tax-inclusive shipping, when the source priced shipping net (#3909). */
  shippingGross: z.number().nullish(),
  total: z.number(),
  currency: z.string(),
  /** Whole-order discount the channel applied (absent = not reported). Optional so older snapshots still parse (E-44). */
  discountTotal: z.number().nullish(),
  /** Whether `total` is tax-inclusive (gross) or tax-exclusive (net). Optional —
   *  absent for sources that don't report it. */
  // `.nullish()`, not `.optional()` (#939): core documents `null` as "the source
  // did not assert a treatment", and totals are parsed as ONE section — so a
  // `null` here dropped subtotal, tax, shipping, total and currency together.
  taxTreatment: z.enum(ParsedOrderTaxTreatmentValues).nullish(),
});

const orderShippingSchema = z.object({
  /** Source-side delivery-method id (routing-rule lookup key). */
  methodId: z.string(),
  /** Operator-facing label (e.g. "InPost Paczkomaty"). `.nullish()` — see addressSchema. */
  methodName: z.string().nullish(),
});

/**
 * Pickup-point kind (#1433) — hand-mirrored from the backend
 * `OrderPickupPointType` union (`@openlinker/core/orders`). `apm` = InPost
 * Paczkomat, `pop` = PaczkoPunkt. Keep in sync with the core union.
 */
export const ParsedOrderPickupPointTypeValues = ['apm', 'pop'] as const;
export type ParsedOrderPickupPointType = (typeof ParsedOrderPickupPointTypeValues)[number];

const orderPickupPointSchema = z.object({
  /** Bare locker code (e.g. `POZ08A`). */
  id: z.string(),
  /** Operator-facing label (e.g. `Paczkomat POZ08A`). `.nullish()` — see addressSchema. */
  name: z.string().nullish(),
  /** Locker-side description (e.g. `Stacja paliw BP`). `.nullish()` — see addressSchema. */
  description: z.string().nullish(),
  /** Classified point kind (#1433). Absent when the source gave no signal. */
  pointType: z.enum(ParsedOrderPickupPointTypeValues).nullish(),
});

/**
 * Marketplace-sourced cash-on-delivery collect amount (#1435). Persisted onto
 * the snapshot by the backend for a COD order whose source exposes the amount
 * (Allegro `summary.totalToPay`). Absent for prepaid orders and legacy /
 * non-Allegro COD. `amount` is a decimal string (money crosses the boundary as
 * a string to avoid float drift), currency an ISO 4217 code.
 */
const codToCollectSchema = z.object({
  amount: z.string(),
  currency: z.string(),
});

/**
 * Invoice lifecycle values — hand-mirrored from `InvoiceStatusValues` /
 * `RegulatoryStatusValues` in `@openlinker/core/invoicing` per the FE-001
 * contract strategy. `status` is the issue lifecycle, `regulatoryStatus` the
 * neutral CTC clearance lifecycle. Keep in sync with the core unions.
 */
export const InvoiceStatusValues = ['pending', 'issuing', 'issued', 'failed'] as const;
export type InvoiceStatus = (typeof InvoiceStatusValues)[number];
export const RegulatoryStatusValues = [
  'not-applicable',
  'submitted',
  'cleared',
  'accepted',
  'rejected',
] as const;
export type RegulatoryStatus = (typeof RegulatoryStatusValues)[number];

/**
 * Order invoice projection (#1224/#1713) — merged onto `orderSnapshot.invoice`
 * by the API (order-detail read AND, since #1713, the orders-list read). Drives
 * the invoice-status pill / "Issue invoice" action and the accordion clearance
 * reference. Absent ⇒ no invoice record yet.
 */
const orderInvoiceSchema = z.object({
  invoiceId: z.string(),
  /** Neutral document type (open-world) — correction documents (`corrected` /
   *  `credit-note`) are distinguished from a plain invoice so the badge can
   *  prefix them. Optional for backward-compat with pre-#1713 snapshots. */
  documentType: z.string().nullish(),
  status: z.enum(InvoiceStatusValues),
  regulatoryStatus: z.enum(RegulatoryStatusValues),
  clearanceReference: z.string().nullish(),
  confirmationDocumentAvailable: z.boolean().optional(),
  /** Mirrors `InvoiceRecord.blocksIssuanceElsewhere` (#2100): does a fiscal
   *  document plausibly exist at the provider? The sales-document block surfaces
   *  suppress on this, not on "an invoice row exists" — the backend gate applies
   *  the identical predicate before persisting a block, so the two agree on which
   *  blocks are still worth explaining. Optional: a snapshot written before this
   *  field existed is treated as suppressing, matching the pre-#2100 behaviour. */
  blocksIssuanceElsewhere: z.boolean().optional(),
  /** How many of the document's lines the provider could not link to its own
   *  catalogue and issued as free text - on Subiekt such a line does not move
   *  warehouse stock, so the document looks correct while the sale never
   *  reaches the warehouse. TRI-STATE, and `nullish` is load-bearing: absent /
   *  `null` means the provider does not report linkage (inFakt, KSeF and
   *  eparagony never will), `0` means every line was linked, `> 0` is the
   *  badge. Read it through `unlinkedCatalogueLineCount`, never as a
   *  truthiness test, which reports false for `0` and for `null` alike while
   *  meaning two different things. */
  unlinkedCatalogueLines: z.number().int().nullish(),
  /** Whether the goods this document billed for left the warehouse in the
   *  provider's own books. FOUR states and only one of them is a claim:
   *  `'not-released'` means a release was expected and none was made - the
   *  badge. `'released'` is the ordinary success (its number is below),
   *  `'not-applicable'` means there was nothing to release, and absent /
   *  `null` means this provider has no warehouse and never reports (inFakt,
   *  KSeF and eparagony never will). Read the OUTCOME, never the number's
   *  nullability: the number is legitimately absent on three of the four, so a
   *  test on it reports "nothing released" for a service-only document and for
   *  a provider that was never asked. */
  warehouseReleaseOutcome: z
    .enum(['released', 'not-released', 'not-applicable'])
    .nullish()
    .catch(null),
  /** The release document number the provider created or detected (Subiekt:
   *  the WZ). Present only when the outcome is `'released'`. */
  warehouseReleaseNumber: z.string().nullish(),
});
export type ParsedOrderInvoice = z.infer<typeof orderInvoiceSchema>;

export type ParsedOrderItem = z.infer<typeof orderItemSchema>;
export type ParsedAddress = z.infer<typeof addressSchema>;
export type ParsedOrderTotals = z.infer<typeof orderTotalsSchema>;
export type ParsedOrderShipping = z.infer<typeof orderShippingSchema>;
export type ParsedOrderPickupPoint = z.infer<typeof orderPickupPointSchema>;
export type ParsedCodToCollect = z.infer<typeof codToCollectSchema>;

export interface ParseWarning {
  field: string;
  message: string;
}

/**
 * Payment status (#928) — hand-mirrored from the backend `PaymentStatus` union
 * (`@openlinker/core/orders`) per the FE-001 contract strategy (the web app
 * mirrors backend contracts rather than importing core). Drives the payment
 * chip and the dispatch (Generate-label) gate. Keep in sync with the core union.
 */
export const PaymentStatusValues = ['paid', 'cod', 'awaiting', 'refunded'] as const;
export type PaymentStatus = (typeof PaymentStatusValues)[number];

export interface ParsedOrderSnapshot {
  id?: string;
  orderNumber?: string;
  status?: string;
  /**
   * Deep link to this order in the source platform's own UI (#1713), built by
   * the source adapter (Allegro Sales Center today; other sources hide the link
   * until a stable URL scheme is confirmed). Absent ⇒ no source link rendered.
   */
  sourceExternalUrl?: string;
  /**
   * Buyer email from the source platform — adapters typically populate from
   * `IncomingOrder.customerEmail`. Consumed by the Generate Label form
   * (#769) to pre-fill the recipient.email field; absent for sources that
   * don't expose it (in which case the operator types it).
   */
  customerEmail?: string;
  /**
   * When the buyer placed the order on the source marketplace (#926) — ISO
   * string. The operationally meaningful order date; the detail/list surfaces
   * lead with it and fall back to the record's ingestion `createdAt` when
   * absent (older records, sources that don't expose a placed time).
   */
  placedAt?: string;
  items: ParsedOrderItem[];
  totals?: ParsedOrderTotals;
  shippingAddress?: ParsedAddress;
  billingAddress?: ParsedAddress;
  /**
   * Source-side shipping reference (#769). When present, `methodId` is the
   * routing-rule lookup key the dispatch seam consumes. Absent for sources
   * that don't expose a delivery-method id.
   */
  shipping?: ParsedOrderShipping;
  /**
   * Pickup-point reference (#769). Present only for pickup-point orders
   * (Allegro brokered paczkomats, InPost-direct locker orders). The
   * Generate Label form pre-fills this as the `paczkomatId` for the
   * Allegro Delivery flow — buyer-selected per AC-3.
   */
  pickupPoint?: ParsedOrderPickupPoint;
  /** Source-reported payment status (#928); absent when the source didn't report it. */
  paymentStatus?: PaymentStatus;
  /**
   * How the buyer pays (#3294); absent for an order ingested before the field
   * existed or when the source reported nothing. An absent value and an
   * explicit `'unknown'` must be rendered identically.
   */
  paymentMethod?: PaymentMethod;
  /** The source's own payment id (#3774), the key an operator maps; absent when not reported. */
  sourcePaymentMethod?: string;
  /** The source's name for that id (#3775); display only. */
  sourcePaymentMethodLabel?: string;
  /** Invoice projection (#1713); absent when the order has no invoice record. */
  invoice?: ParsedOrderInvoice;
  /**
   * Marketplace-sourced COD collect amount (#1435). Present only for a COD order
   * whose source exposed the amount; drives the read-only "from Allegro" COD
   * panel on the Generate-label form. Absent ⇒ the operator-typed COD fallback.
   */
  codToCollect?: ParsedCodToCollect;
  parseWarnings: ParseWarning[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Read the optional payment status (#928), validating against the known value
 * set. An unrecognised non-empty value is captured as a warning and treated as
 * absent so a future backend value never crashes render or silently gates
 * dispatch — the chip just doesn't show until the FE learns the value.
 */
function readPaymentStatus(value: unknown, warnings: ParseWarning[]): PaymentStatus | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string' && (PaymentStatusValues as readonly string[]).includes(value)) {
    return value as PaymentStatus;
  }
  warnings.push({
    field: 'paymentStatus',
    message: `unrecognised payment status: ${String(value)}`,
  });
  return undefined;
}

/**
 * Read the optional payment method (#3294) with the same degrade-to-absent rule
 * as {@link readPaymentStatus}: an unrecognised value is a warning, never a
 * crash and never a guess.
 */
function readPaymentMethod(value: unknown, warnings: ParseWarning[]): PaymentMethod | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string' && (PaymentMethodValues as readonly string[]).includes(value)) {
    return value as PaymentMethod;
  }
  warnings.push({
    field: 'paymentMethod',
    message: `unrecognised payment method: ${String(value)}`,
  });
  return undefined;
}

/** A trimmed string, or `undefined` for anything else or a blank one. */
function readNonBlankString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function firstZodMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'invalid value';
}

/**
 * Soft-parse an order snapshot: each sub-tree is validated independently
 * via `safeParse`, failures are pushed to `parseWarnings`, and the caller
 * gets back whatever could be parsed. Never throws, never returns null.
 */
export function parseOrderSnapshot(snapshot: Record<string, unknown>): ParsedOrderSnapshot {
  const warnings: ParseWarning[] = [];

  // Top-level scalar fields — tolerate missing / wrong-typed silently.
  const id = typeof snapshot.id === 'string' ? snapshot.id : undefined;
  const orderNumber =
    typeof snapshot.orderNumber === 'string' ? snapshot.orderNumber : undefined;
  const status = typeof snapshot.status === 'string' ? snapshot.status : undefined;
  const sourceExternalUrl =
    typeof snapshot.sourceExternalUrl === 'string' && snapshot.sourceExternalUrl.length > 0
      ? snapshot.sourceExternalUrl
      : undefined;
  const customerEmail =
    typeof snapshot.customerEmail === 'string' && snapshot.customerEmail.length > 0
      ? snapshot.customerEmail
      : undefined;
  const placedAt =
    typeof snapshot.placedAt === 'string' && snapshot.placedAt.length > 0
      ? snapshot.placedAt
      : undefined;

  // Items — parse each element independently so one bad row doesn't drop the rest.
  const items: ParsedOrderItem[] = [];
  if (Array.isArray(snapshot.items)) {
    snapshot.items.forEach((raw, index) => {
      const result = orderItemSchema.safeParse(raw);
      if (result.success) {
        items.push(result.data);
      } else {
        warnings.push({
          field: `items[${index}]`,
          message: firstZodMessage(result.error),
        });
      }
    });
  } else if (snapshot.items !== undefined) {
    warnings.push({ field: 'items', message: 'expected an array' });
  }

  // Totals — optional; only warn when present-but-wrong.
  let totals: ParsedOrderTotals | undefined;
  if (snapshot.totals !== undefined) {
    const result = orderTotalsSchema.safeParse(snapshot.totals);
    if (result.success) {
      totals = result.data;
    } else {
      warnings.push({ field: 'totals', message: firstZodMessage(result.error) });
    }
  }

  // Shipping + billing addresses — same pattern as totals.
  let shippingAddress: ParsedAddress | undefined;
  if (snapshot.shippingAddress !== undefined) {
    const candidate = asRecord(snapshot.shippingAddress);
    if (candidate === null) {
      warnings.push({ field: 'shippingAddress', message: 'expected an object' });
    } else {
      const result = addressSchema.safeParse(candidate);
      if (result.success) {
        shippingAddress = result.data;
      } else {
        warnings.push({ field: 'shippingAddress', message: firstZodMessage(result.error) });
      }
    }
  }

  let billingAddress: ParsedAddress | undefined;
  if (snapshot.billingAddress !== undefined) {
    const candidate = asRecord(snapshot.billingAddress);
    if (candidate === null) {
      warnings.push({ field: 'billingAddress', message: 'expected an object' });
    } else {
      const result = addressSchema.safeParse(candidate);
      if (result.success) {
        billingAddress = result.data;
      } else {
        warnings.push({ field: 'billingAddress', message: firstZodMessage(result.error) });
      }
    }
  }

  // Shipping reference (routing-rule key) — optional.
  let shipping: ParsedOrderShipping | undefined;
  if (snapshot.shipping !== undefined) {
    const candidate = asRecord(snapshot.shipping);
    if (candidate === null) {
      warnings.push({ field: 'shipping', message: 'expected an object' });
    } else {
      const result = orderShippingSchema.safeParse(candidate);
      if (result.success) {
        shipping = result.data;
      } else {
        warnings.push({ field: 'shipping', message: firstZodMessage(result.error) });
      }
    }
  }

  // Pickup-point — optional (paczkomat orders only).
  let pickupPoint: ParsedOrderPickupPoint | undefined;
  if (snapshot.pickupPoint !== undefined) {
    const candidate = asRecord(snapshot.pickupPoint);
    if (candidate === null) {
      warnings.push({ field: 'pickupPoint', message: 'expected an object' });
    } else {
      const result = orderPickupPointSchema.safeParse(candidate);
      if (result.success) {
        pickupPoint = result.data;
      } else {
        warnings.push({ field: 'pickupPoint', message: firstZodMessage(result.error) });
      }
    }
  }

  // Sourced COD collect amount (#1435) — optional (COD orders with a sourced amount).
  let codToCollect: ParsedCodToCollect | undefined;
  if (snapshot.codToCollect !== undefined && snapshot.codToCollect !== null) {
    const candidate = asRecord(snapshot.codToCollect);
    if (candidate === null) {
      warnings.push({ field: 'codToCollect', message: 'expected an object' });
    } else {
      const result = codToCollectSchema.safeParse(candidate);
      if (result.success) {
        codToCollect = result.data;
      } else {
        warnings.push({ field: 'codToCollect', message: firstZodMessage(result.error) });
      }
    }
  }

  // Invoice projection — optional; only warn when present-but-malformed.
  let invoice: ParsedOrderInvoice | undefined;
  if (snapshot.invoice !== undefined && snapshot.invoice !== null) {
    const candidate = asRecord(snapshot.invoice);
    if (candidate === null) {
      warnings.push({ field: 'invoice', message: 'expected an object' });
    } else {
      const result = orderInvoiceSchema.safeParse(candidate);
      if (result.success) {
        invoice = result.data;
      } else {
        warnings.push({ field: 'invoice', message: firstZodMessage(result.error) });
      }
    }
  }

  return {
    id,
    orderNumber,
    status,
    sourceExternalUrl,
    customerEmail,
    placedAt,
    items,
    totals,
    shippingAddress,
    billingAddress,
    shipping,
    pickupPoint,
    paymentStatus: readPaymentStatus(snapshot.paymentStatus, warnings),
    paymentMethod: readPaymentMethod(snapshot.paymentMethod, warnings),
    sourcePaymentMethod: readNonBlankString(snapshot.sourcePaymentMethod),
    sourcePaymentMethodLabel: readNonBlankString(snapshot.sourcePaymentMethodLabel),
    invoice,
    codToCollect,
    parseWarnings: warnings,
  };
}
