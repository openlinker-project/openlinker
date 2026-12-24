/**
 * Invoicing Domain Types
 *
 * Country/regulatory-agnostic vocabulary for the invoicing bounded context
 * (ADR-026). Names are drawn from international standards — never a country's
 * tax system: scheme-tagged tax identifiers (EN 16931 BT-30 / ISO 6523),
 * open-world document types (UNTDID 1001 functional types + `receipt`), a
 * neutral CTC clearance lifecycle, and ISO-4217 currency on the command.
 * Litmus test: no `nip`/`ksef`/`vat`/`jpk`/`faktura` appears here — those live
 * behind the provider adapter.
 *
 * @module libs/core/src/invoicing/domain/types
 */
import type { PaymentMethod } from '@openlinker/core/orders/types';
import type { BuyerProfile } from '../entities/buyer-profile.entity';
import type { InvoiceRecord } from '../entities/invoice-record.entity';

/**
 * Document type — OPEN-WORLD (regimes vary unbounded). Well-known neutral
 * values align to UNTDID 1001 functional types, plus `receipt` (the simplified
 * B2C document the international standard deliberately omits but PL/EU regimes
 * need). Adapters may issue additional neutral types; the boundary accepts any
 * string (mirrors the `CoreCapability` open-world idiom, #576).
 */
export const DocumentTypeValues = [
  'invoice',
  'receipt',
  'credit-note',
  'corrected',
  'proforma',
  'prepayment',
] as const;
export type DocumentType = (typeof DocumentTypeValues)[number];

/**
 * Issuance lifecycle of an `InvoiceRecord` (distinct from payment — see ADR-026).
 *
 * `issuing` (#1200) is the in-flight CLAIM state: a record an attempt has leased
 * to cross the provider boundary. It sits between `pending` (intent persisted,
 * not yet claimed) and the terminal `issued`/`failed`. A concurrent same-key
 * retry that finds a record under a LIVE `issuing` lease must NOT re-cross the
 * boundary — exactly one attempt may hold the slot (closes R2 + the `pending`
 * half of R3). The lease has an expiry (`leaseExpiresAt`) so a crash mid-call
 * does not orphan the record forever.
 */
export const InvoiceStatusValues = ['pending', 'issuing', 'issued', 'failed'] as const;
export type InvoiceStatus = (typeof InvoiceStatusValues)[number];

/**
 * Neutral failure discriminator (#1200) — the fiscal-safety pivot for re-attempt.
 * Carried from the provider adapter into the neutral outcome WITHOUT core ever
 * value-importing an adapter error subclass: the service reads it STRUCTURALLY
 * off the caught throwable (see `InvoiceService.classifyFailure`).
 *
 *   - `rejected`: a TERMINAL provider rejection — the provider DEFINITELY did not
 *     create a document (e.g. invalid tax data). A `failed` row of this kind is
 *     SAFE to re-attempt: re-crossing the boundary cannot double-issue.
 *   - `in-doubt`: a transient/indeterminate transport failure — the request MAY
 *     have reached the provider and a document MAY have been created (timeout,
 *     reset, unknown error). A `failed` row of this kind is UNSAFE to re-attempt:
 *     it is surfaced for manual reconciliation, never auto-re-issued. This is the
 *     FISCAL-SAFE DEFAULT: any failure whose mode the service cannot read
 *     structurally is treated as `in-doubt`.
 */
export const InvoiceFailureModeValues = ['rejected', 'in-doubt'] as const;
export type InvoiceFailureMode = (typeof InvoiceFailureModeValues)[number];

/**
 * Closed neutral failure-code taxonomy (#1214 / W1) — the machine-readable
 * companion to {@link InvoiceFailureMode}. The FE distinguishes failure causes
 * off this code without parsing the free-text (PII-tainted) `errorMessage`,
 * which is never exposed to API callers. PII-free by construction — the values
 * are fixed neutral discriminators, never an echo of provider/buyer data. Closed
 * (not open-world) because every value must map onto a deliberate FE affordance.
 *
 *   - `buyer-tax-id-invalid`: a TERMINAL `rejected` failure caused by an invalid
 *     buyer tax identifier — the operator can fix the buyer data and re-issue.
 *   - `invalid-currency`: a TERMINAL `rejected` failure caused by the document's
 *     settlement currency. In practice this is an ADAPTER PRE-CALL REFUSAL —
 *     the adapter rejected a missing or malformed currency before any provider
 *     round-trip (#2103) — which is precisely why it must not collapse into
 *     `provider-rejected`, whose copy asserts the PROVIDER rejected a request
 *     it never saw. A genuine provider-side currency rejection would classify
 *     here too if its text reached `classifyFailureCode`, but no shipped
 *     adapter routes one: inFakt's HTTP client deliberately keeps the provider
 *     body out of the error message (it can echo buyer PII) and core never
 *     reads `responseBody`, so such a rejection lands on `provider-rejected` —
 *     accurately, since the provider did reject it. Operator-fixable on the
 *     source order either way. Currency and ISO 4217 are country-agnostic
 *     vocabulary, so this stays ADR-026-clean.
 *   - `sale-classification-required`: a TERMINAL `rejected` failure caused by a
 *     missing per-connection sale classification (goods vs. services) — a
 *     required-but-unconfigured PLUGIN SETTING, not an order-data problem
 *     (#3031). Unlike `invalid-currency` this genuinely IS a provider-side
 *     rejection (the adapter has no signal to refuse the call pre-emptively —
 *     #2177/#2995 deliberately did not add a goods/service field to
 *     `InvoiceLine`), so it can only be detected reactively, by an adapter
 *     recognising its own provider's shape for "you must configure this" and
 *     re-throwing with a `reason` one of {@link SALE_CLASSIFICATION_REJECTION_MARKERS}
 *     matches. The operator-fixable remedy is a one-field connection config
 *     change, which is why this must not collapse into `provider-rejected` —
 *     that copy gives no clue there is a config knob to set at all.
 *   - `connection-setup-incomplete`: a TERMINAL `rejected` failure the
 *     ADAPTER raised before contacting the provider, because the connection
 *     is missing a setting it needs (#3772) - e.g. an invoicing connection
 *     with no seller tax number. Reached only when the adapter DECLARES it,
 *     via `failureCause: 'connection-setup'` on its throwable, never by
 *     matching words; and only for this code is `failureReason` the
 *     adapter's own sentence, because declaring the cause is the adapter's
 *     promise that the sentence comes from connection config, not buyer data.
 *     Must not collapse into `provider-rejected`, whose copy asserts the
 *     provider rejected a request it never received and sends the operator
 *     to the order's data when the fix is on the connection.
 *   - `acknowledgement-required`: a TERMINAL `rejected` failure the ADAPTER
 *     raised before contacting the provider because the document rests on a
 *     reading of the law OpenLinker cannot be sure of (OpenLinker suggests,
 *     the operator decides). Declared via `failureCause: 'needs-acknowledgement'`
 *     with a `warningCode`; `failureReason` is the adapter's own PII-free
 *     sentence. Re-issuing with that code in `acknowledgedWarnings` proceeds.
 *   - `connection-setting-rejected`: a TERMINAL `rejected` failure where the
 *     PROVIDER was contacted and refused a value that comes from the
 *     connection's own settings - e.g. a seller tax number that is not the one
 *     registered on the provider account. The sibling of
 *     `connection-setup-incomplete`, with one difference that changes the copy:
 *     the request DID reach the provider, so nothing may claim it was never
 *     sent. Reached only when the adapter DECLARES it via `failureCause`, and,
 *     like its sibling, `failureReason` is then the adapter's own sentence.
 *     Must not collapse into `provider-rejected`, whose copy sends the operator
 *     to the order's data when the fix is on the connection.
 *   - `provider-rejected`: any other TERMINAL `rejected` failure (safe to
 *     re-attempt once the underlying input is corrected).
 *   - `transport-timeout`: an `in-doubt` transport failure — the document MAY
 *     exist; NEVER auto-re-attempted, surfaced for manual reconciliation. The
 *     DEFAULT in-doubt code, so an adapter that declares nothing keeps it.
 *   - `provider-answer-inconclusive`: an `in-doubt` failure where the provider
 *     DID answer, but with something that does not settle whether a document
 *     exists (a conflict, a replayed-key refusal, a server error). Same safety
 *     as `transport-timeout` - never auto-re-attempted - but saying "did not
 *     answer in time" about a provider that answered would send the operator
 *     looking for an outage that never happened. Reached only when the adapter
 *     declares it via `failureCause`.
 *   - `provider-error`: an unclassifiable failure (the fiscal-safe default code,
 *     paired with the `in-doubt` mode).
 */
export const InvoiceFailureCodeValues = [
  'buyer-tax-id-invalid',
  'invalid-currency',
  'sale-classification-required',
  'connection-setup-incomplete',
  'acknowledgement-required',
  'connection-setting-rejected',
  'provider-rejected',
  'transport-timeout',
  'provider-answer-inconclusive',
  'provider-error',
] as const;
export type InvoiceFailureCode = (typeof InvoiceFailureCodeValues)[number];

/**
 * Substrings (case-insensitive) that mark a `rejected` failure as a settlement-
 * currency problem, so `classifyFailureCode` can resolve `invalid-currency`
 * instead of the generic `provider-rejected` — whose operator-facing copy
 * asserts the PROVIDER rejected the request, which is untrue when an adapter
 * refuses the currency shape BEFORE any provider call (#2103).
 *
 * Deliberately narrow phrases rather than the bare word `currency`, which would
 * also match an unrelated provider message that merely mentions a currency
 * (e.g. an amount-formatting rejection) and mis-route the operator's fix.
 *
 * PUBLISHED (unlike the sibling tax-id markers, which stay private to
 * `InvoiceService`) because for this code BOTH ends of the structural read live
 * in this repo: the phrase an adapter throws pre-call is OL-authored, so an
 * adapter spec can assert its own message still matches one of these markers
 * and a reword breaks the build rather than silently degrading the operator's
 * failure reason (#2103 review). Neutral vocabulary only — "currency" and
 * "ISO 4217" name no country or tax system (ADR-026).
 */
export const CURRENCY_REJECTION_MARKERS = [
  'iso 4217',
  'invalid currency',
  'unsupported currency',
  'currency is required',
  'currency code',
] as const;

/**
 * Substrings (case-insensitive) that mark a `rejected` failure as a missing
 * per-connection sale-classification (goods vs. services) setting, so
 * `classifyFailureCode` can resolve `sale-classification-required` instead of
 * the generic `provider-rejected` (#3031, follow-up to #2177/#2995).
 *
 * Unlike the currency markers this is a genuine POST-CALL provider rejection —
 * core cannot know ahead of time whether the buyer's country needs the field,
 * and #2995 deliberately declined to add a goods/service signal to
 * `InvoiceLine` (a national VAT-classification concept ADR-026 keeps out of
 * `libs/core`). An adapter that recognises its own provider's "you must
 * configure a sale classification" response re-throws with a `reason`
 * matching one of these markers instead of propagating the provider's raw
 * (possibly buyer-PII-echoing) message.
 *
 * PUBLISHED for the same reason {@link CURRENCY_REJECTION_MARKERS} is: both
 * ends of the structural read live in this repo (the reason text an adapter
 * throws is OL-authored, never a verbatim provider string), so an adapter
 * spec can assert its own message still matches one of these markers and a
 * reword breaks the build rather than silently degrading the operator's
 * failure reason. Neutral vocabulary only — "sale classification" names no
 * country or tax system (ADR-026); it deliberately avoids inFakt's own wire
 * field name (`sale_type`) so the marker itself never leaks one provider's
 * naming into a cross-provider vocabulary, even though inFakt is the only
 * shipped adapter that triggers it today.
 */
export const SALE_CLASSIFICATION_REJECTION_MARKERS = ['sale classification'] as const;

/**
 * Neutral Continuous-Transaction-Controls clearance lifecycle. The adapter maps
 * a regime's native states (KSeF, IT SDI, ES SII…) onto these. `not-applicable`
 * is the default for providers without regulatory transmission.
 *
 * `pending-submission` (#1700) is the deferred-submission window: a document
 * that has been ISSUED with legal effect but not yet transmitted to the
 * authority, because the authority was unreachable at issuance and the regime
 * permits a bounded degraded-mode grace period. It is regime-neutral by design
 * — several CTC regimes offer an analogous outage-tolerance window, so the
 * name deliberately avoids any single regime's label. It is NON-terminal: a
 * background sweep later resubmits the document and advances it to `submitted`
 * (see {@link OfflineResubmitter}).
 */
export const RegulatoryStatusValues = [
  'not-applicable',
  'pending-submission',
  'submitted',
  'cleared',
  'accepted',
  'rejected',
] as const;
export type RegulatoryStatus = (typeof RegulatoryStatusValues)[number];

/**
 * Outcome of a regulatory clearance submit/read (#1143). Returned by both
 * `RegulatoryTransmitter.submitForClearance` and `RegulatoryStatusReader.
 * getClearanceStatus`, so it is named `…Result` (not `…Snapshot`, which would
 * mislead as read-only). Maps 1:1 onto `InvoiceOutcomePatch`
 * (`regulatoryStatus` + `clearanceReference`) so the future service/job persists
 * it via `updateOutcome` with no translation. A business verdict (incl.
 * `rejected`) is carried here as data; a transport/infra failure throws.
 */
export interface RegulatoryClearanceResult {
  /** Neutral CTC clearance lifecycle the adapter mapped the regime's state onto. */
  regulatoryStatus: RegulatoryStatus;
  /**
   * Authority-assigned reference (KSeF number, SDI id, …) when present — typically
   * knowable only after the authority clears the document, so a read can surface
   * a reference a prior submit could not. `null`/absent until assigned.
   */
  clearanceReference?: string | null;
  /**
   * Opaque operator-facing diagnostic the authority returned for the clearance
   * verdict (#1582) - typically the provider's `description`/`details` on a
   * `rejected` read, so an operator can see WHY the authority refused the
   * document rather than only that it was rejected. Country/provider-agnostic
   * (ADR-026): a free-text blob the adapter fills from its regime's rejection
   * fields, never interpreted in core. Absent on non-rejection reads.
   */
  clearanceDetail?: string | null;
}

/**
 * Outcome of an offline-resubmission attempt (#1700). Returned by
 * `OfflineResubmitter.resubmit` when a background sweep retransmits a document
 * that was issued during a degraded-mode outage (`pending-submission`). Carries
 * the full triple the caller persists via `updateOutcome` so no field is lost
 * when a resubmit both advances the status AND surfaces the authority reference
 * the original offline issuance could not know. A business verdict (incl.
 * `rejected`) is carried as data; a transport/infra failure throws.
 */
export interface OfflineResubmitResult {
  /** Neutral CTC clearance lifecycle the resubmit yielded (`submitted`/`cleared`/…). */
  regulatoryStatus: RegulatoryStatus;
  /** Provider-native document id assigned at (re)submission, or `null` if unchanged. */
  providerInvoiceId: string | null;
  /** Authority-assigned reference now known, or `null` until the authority assigns one. */
  clearanceReference: string | null;
}

/**
 * Neutral criteria for the last-resort "find it on the authority's side" lookup
 * (#1700). Backs crash recovery: after a process died mid-submit, OL cannot know
 * from its own state whether the authority actually received the document, so it
 * queries the authority by whatever business coordinates it holds. Every field is
 * optional — an adapter uses the subset its provider's query surface supports.
 * Country/regulatory-agnostic: `sellerTaxId` is a scheme-tagged identifier value
 * the adapter interprets, never a named national id.
 *
 * `idempotencyKey` (#3389) is additive: `documentNumber` reliably survives a
 * mid-submit crash only for a `DocumentNumberConsumer` provider (KSeF — core
 * allocates the number BEFORE the request, so it is persisted before the crash
 * can happen). A self-numbering provider (Subiekt — the authority assigns its
 * own number only in the response) has no `documentNumber` to give for exactly
 * the crash this capability exists to recover from, so its only reliable locate
 * key is the OL-supplied idempotency key it stamped on the request. Optional so
 * a caller/adapter written before this field existed is unaffected — `undefined`
 * simply means "not available for this record" (a keyless issuance), never
 * "excluded from the query" for an adapter that reads it.
 */
export interface RegulatoryLocateCriteria {
  sellerTaxId?: string;
  documentNumber?: string;
  issuedFrom?: Date;
  issuedTo?: Date;
  idempotencyKey?: string;
}

/**
 * Outcome of a {@link RegulatoryLocateCriteria} lookup (#1700). Returned by
 * `RegulatoryRecordLocator.locateByQuery` when the authority holds a matching
 * document, or `null` when it does not (the caller then treats the original
 * attempt as never having landed). Mirrors the persist-triple shape so the
 * recovery sweep reconciles OL's record with no translation.
 */
export interface RegulatoryLocateResult {
  /** Provider-native document id the authority reports for the match, or `null`. */
  providerInvoiceId: string | null;
  /** Neutral CTC clearance lifecycle the authority reports for the located document. */
  regulatoryStatus: RegulatoryStatus;
  /** Authority-assigned reference for the located document, or `null` if none yet. */
  clearanceReference: string | null;
}

/**
 * Terminal regulatory statuses — once a record reaches one of these the
 * reconciliation job (#1121) stops polling it. `not-applicable` (receipts not
 * sent to a CTC authority) is terminal-from-birth and never polled. Single
 * source of truth for the non-terminal selection predicate; mirrored in the
 * repository query and the `IDX_invoice_records_reconcile` partial index.
 */
export const TerminalRegulatoryStatusValues = [
  'accepted',
  'rejected',
  'not-applicable',
] as const;
export type TerminalRegulatoryStatus = (typeof TerminalRegulatoryStatusValues)[number];

/** True when `status` is a terminal regulatory status (no longer polled). */
export function isTerminalRegulatoryStatus(status: RegulatoryStatus): boolean {
  return (TerminalRegulatoryStatusValues as readonly string[]).includes(status);
}

/**
 * Neutral PAYMENT lifecycle of an issued document (#1354, ADR-026) — orthogonal
 * to both the issuance `status` and the regulatory clearance `RegulatoryStatus`.
 * A provider adapter maps its native payment state onto these; `unknown` is the
 * default until OL has read an authoritative payment state (a document whose
 * provider payment state OL has never read stays `unknown`). Country/
 * provider-agnostic: no `paid_date`/`left_to_pay`/`faktura` vocabulary — those
 * live behind the adapter.
 *
 *   - `unknown`: OL has not (yet) read a payment state for this document.
 *   - `unpaid`: the provider reports nothing paid.
 *   - `partially-paid`: some but not all of the amount is settled.
 *   - `paid`: the provider reports the document fully settled.
 */
export const PaymentStatusValues = ['unknown', 'unpaid', 'partially-paid', 'paid'] as const;
export type PaymentStatus = (typeof PaymentStatusValues)[number];

/**
 * Outcome of an authoritative payment-status read (#1354). Returned by the
 * `PaymentStatusReader` sub-capability so the core refresh service persists it
 * via `updateOutcome` without translation (maps onto `InvoiceOutcomePatch.
 * paymentStatus`). A payment verdict is carried as data; a transport/infra
 * failure throws for the caller to handle.
 */
export interface PaymentStatusResult {
  /** Neutral payment lifecycle the adapter mapped the provider's state onto. */
  paymentStatus: PaymentStatus;
}

/**
 * Command to push an authoritative "paid" state to the provider for an
 * already-issued document (#1362) - the OUTBOUND counterpart to
 * `PaymentStatusReader`. `externalInvoiceId` is always the provider-native id
 * read from a previously-issued `InvoiceRecord.providerInvoiceId` - never
 * client-supplied directly. Country/provider-agnostic: no `paid_date`
 * vocabulary here - the adapter formats `paidDate` in whatever wire shape its
 * provider expects.
 */
export interface MarkInvoicePaidCommand {
  externalInvoiceId: string;
  paidDate: Date;
}

/** Neutral B2B/B2C axis. Drives document-type policy in a future rules layer, not here. */
export const BuyerTypeValues = ['company', 'private'] as const;
export type BuyerType = (typeof BuyerTypeValues)[number];

/**
 * Tax identifier — EN 16931 BT-30 / ISO 6523 / Stripe `tax_ids` shape.
 *
 * `scheme` is an OPEN string the adapter interprets (`pl-nip`, `eu-vat`,
 * `de-ustid`); core never names a country's identifier system.
 *
 * It is OPTIONAL, and the absence is meaningful rather than a convenience
 * (#3224, ADR-073 decision 1). An `Order` stores a bare tax number with no
 * tag, so the auto-issue path has a value and no scheme — and minting one
 * in core is exactly what ADR-073 forbids, because the tag names a country's
 * identifier system and a mis-set one silently mislabels every document.
 * ADR-073's own words: *"An adapter needing a tag supplies it."* The seller's
 * identity already works this way (the KSeF adapter resolves `pl-nip` from its
 * own connection config), so this is the same rule applied to the buyer.
 *
 * **An adapter must therefore treat an absent `scheme` as "untagged, decide
 * for your own market", never as "not a tax id".** Dropping the value there
 * silently omits the buyer's tax number from a document that legally needs it.
 * A value the provider then refuses is surfaced verbatim (ADR-073 decision 5);
 * core never pre-judges which identifiers a provider accepts.
 */
export interface TaxIdentifier {
  scheme?: string;
  value: string;
}

/** Postal address on a buyer profile. `countryIso2` is ISO 3166-1 alpha-2. */
export interface BuyerAddress {
  line1: string;
  line2: string | null;
  city: string;
  postalCode: string;
  countryIso2: string;
}

/**
 * One invoice line. `unitPriceGross` is numeric (matches core's `number` money
 * idiom); `taxRate` is a neutral string code the provider resolves to its
 * regime (a PL adapter maps `zw`/`np` onto UNCL 5305 `E`/`O`).
 *
 * **`taxRate` notation is percent-as-string (#2247):** `'23'` means twenty-three
 * percent, `'0'` means a zero rate, and a non-numeric code (`zw`, `np`, `oo`)
 * names an exemption that carries no percentage. Fractional notation (`'0.23'`)
 * is **not** an alternative spelling - it is rejected, because read as a
 * percentage it means 0.23% and nothing in the value says which was intended.
 * Every reader goes through `parseTaxRatePercent` / `taxRatePercentToFraction`
 * (`./tax-rate-notation.types`) rather than parsing the string itself.
 */
export interface InvoiceLine {
  name: string;
  quantity: number;
  unitPriceGross: number;
  taxRate: string;
  /**
   * Unit of measure for the quantity (free text, e.g. a piece/kg/hour label in
   * the seller's language). Country-agnostic (#1525): a neutral commercial
   * concept, not a regime code. Optional - marketplace orders carry no unit,
   * so the order mapper never sets it; the field is the seam for future
   * sources that do. Providers without a unit concept ignore it.
   */
  unit?: string;
  /**
   * The OL-internal product id this line sells, when the caller knows it - the
   * same id `OrderItem.productId` carries, so a provider resolves it to its own
   * catalogue key through `identifier_mappings` exactly as the order-creation
   * path already does.
   *
   * OPTIONAL and provider-ignorable, the `unit` precedent above: a line that is
   * not a catalogue item at all (a shipping charge, a manual adjustment) has no
   * product and legitimately omits it, and a provider whose documents carry no
   * catalogue concept never reads it.
   *
   * It exists because a document whose lines name a product only in free text
   * is not linked to the goods: on Subiekt such a line is a "usługa
   * jednorazowa" (one-time service) and therefore moves no stock, so the seller
   * sells an item and their warehouse never registers it leaving. Carrying the
   * id lets the provider emit a real catalogue line instead. NEVER a substitute
   * for `name`, which stays the human-readable text the document prints.
   */
  productId?: string;

  /**
   * The OL-internal VARIANT id this line sells, when the caller knows it -
   * the same id `OrderItem.variantId` carries.
   *
   * Optional and provider-ignorable on exactly the terms `productId` above is,
   * and it exists because for some destinations `productId` is not enough to
   * name a catalogue item. A Subiekt MODEL is one OL product standing for
   * several towary, so its product-level external id is a grouping key
   * (`model:{id}`) rather than a `tw_Symbol`; only the variant names goods the
   * warehouse can release. Without it such a line does not degrade to free
   * text - it is sent as the grouping key and the document fails outright.
   *
   * A provider whose catalogue has no variant concept ignores it and reads
   * `productId`, exactly as before.
   */
  variantId?: string;
  /**
   * The order line (`OrderItem.id`) this invoice line was built from (#3312).
   * Present only for a line minted from an `OrderItem` (`toInvoiceLine`) -
   * absent for a synthesized line such as shipping (`toShippingLines`), since
   * no single order item backs a delivery cost. Optional and additive: a
   * snapshot issued before this field existed simply carries it as `undefined`
   * on every line, which every reader must treat as "not resolvable this way",
   * never as a guess.
   */
  orderLineId?: string;
  /**
   * What this line charges for: a product (or set) the buyer bought, or the
   * delivery (#3290). Set by the order mapper so a later correction can find the
   * delivery without reading the line's name: the delivery label is operator
   * configurable and a mixed-rate basket prints it on several lines. Absent on
   * lines built before the field existed; a snapshot with no line carrying it
   * cannot say which line is delivery.
   */
  lineKind?: InvoiceLineKind;
  /**
   * Set only on a line that is a COMPONENT of a set (`{lineId}~c:{variantId}`
   * order line id): the number of set units the whole component line covers.
   * It lets a return credit a returned set across its component lines
   * (`component units x returned set units / this`) without re-reading the
   * order. Absent everywhere else; additive, ignorable by providers.
   */
  bundleSetQuantity?: number;
  /**
   * Set only on a line that stays ONE line although it is a bundle (the
   * document shows "set", #3934): the physical goods that leave the warehouse
   * for it, with the units for the WHOLE line. A provider whose document moves
   * stock (Subiekt) sells these instead, because the set's own catalogue item
   * has no stock; a provider whose document is only a statement of the sale
   * ignores it. Additive and provider-ignorable.
   */
  stockComponents?: ReadonlyArray<{
    productId: string;
    variantId: string;
    quantity: number;
    name?: string | null;
    giftSlot?: boolean;
    /**
     * The gross value of this component for the WHOLE line, as OpenLinker split the
     * paid set total (0 for a gift slot). Absent when nothing could weight the split;
     * a provider then falls back to its own division.
     */
    totalGross?: number;
  }>;
  /**
   * Opaque per-line goods/services classification code (#1586 Phase 2). Neutral
   * seam carrying an operator-asserted classification the provider maps onto its
   * regime's line-level marker (a PL adapter maps it onto the FA(3) `GTU_xx`
   * enumeration for flagged goods categories - fuel, alcohol, tobacco, certain
   * electronics, scrap, etc.). Country-agnostic: core never interprets the code,
   * it forwards it verbatim (ADR-026). Optional - absent means "no line-level
   * classification", the common case; a provider with no such concept ignores it.
   */
  gtuCode?: string;
  /**
   * Opaque per-line transaction-procedure marker (#1586 Phase 2). Neutral seam
   * carrying an operator-asserted procedure code the provider maps onto its
   * regime's line-level procedure marker (a PL adapter maps it onto the FA(3)
   * `Procedura` enumeration). Country-agnostic: forwarded verbatim, never
   * interpreted in core (ADR-026). Optional and omitted when absent.
   */
  procedureCode?: string;
}

/**
 * Structural buyer shape persisted inside {@link IssuedLineSnapshot}. Field-for-
 * field the data shape of {@link BuyerProfile} (a live instance assigns to it
 * directly), but typed structurally because the snapshot round-trips through
 * jsonb, which strips the class prototype (the `isCompany` getter). Consumers
 * that need a real `BuyerProfile` re-wrap it from these fields.
 */
export interface IssuedSnapshotBuyer {
  name: string;
  /** Scheme-tagged tax id; `null` when the buyer has none (typically B2C). */
  taxId: TaxIdentifier | null;
  address: BuyerAddress;
  type: BuyerType;
  /**
   * Buyer e-mail, or `null` when unknown (#1797). `InvoiceService` persists
   * `IssuedLineSnapshot.buyer` verbatim from the issue command's `BuyerProfile`
   * (no field-by-field recomputation), so this field round-trips through jsonb
   * for free once `BuyerProfile` carries it — declared here so the type stays
   * honest about what's actually persisted. Not read back into a real send
   * flow: the correction path that rebuilds a `BuyerProfile` from this shape
   * never calls `sendByEmail`.
   */
  email: string | null;
  /** Operator-supplied fiscal classification as issued (#1580); see {@link BuyerProfile}. */
  isPublicSectorEntity?: boolean;
  isTaxGroupMember?: boolean;
}

/**
 * Issuance-time snapshot of the exact command inputs a correction needs to
 * reconstruct the original document (#1297). Persisted on `InvoiceRecord` when a
 * document is issued so a later correction diffs its `originalLineNumber`-indexed
 * deltas against the lines AS ISSUED, not the order's current (possibly-edited)
 * state. Neutral (ADR-026): reuses the {@link BuyerProfile} data shape
 * ({@link IssuedSnapshotBuyer}) + {@link InvoiceLine}; no regime/provider
 * vocabulary.
 *
 * Only `buyer`/`currency`/`lines` live here — the corrected document's
 * `documentType`/clearance reference/number/issue date are read from the
 * `InvoiceRecord` itself when assembling an {@link OriginalDocumentSnapshot}.
 */
/** See {@link InvoiceLine.lineKind}. */
export const InvoiceLineKindValues = ['product', 'delivery'] as const;
export type InvoiceLineKind = (typeof InvoiceLineKindValues)[number];

export interface IssuedLineSnapshot {
  /** Buyer as issued — structural (jsonb round-trip), see {@link IssuedSnapshotBuyer}. */
  buyer: IssuedSnapshotBuyer;
  /** ISO 4217 currency code, echoed from the issue command. */
  currency: string;
  /** Lines exactly as issued (name/quantity/unitPriceGross/taxRate/unit). */
  lines: InvoiceLine[];
  /**
   * Issue date as printed, ISO `YYYY-MM-DD` (DEF-33). Absent on snapshots taken
   * before the field existed and for adapters that report no dates; readers
   * then fall back to the record's `issuedAt`.
   */
  issueDate?: string;
  /** Sale date as printed, ISO `YYYY-MM-DD` (DEF-07); absent when not recorded. */
  saleDate?: string;
  /** Annotations the operator stated for this document (DEF-20), so a correction repeats them. */
  annotations?: InvoiceAnnotations;
  /** Parties besides seller and buyer this document named (DEF-30). */
  additionalParties?: AdditionalParty[];
}

/**
 * Neutral correction descriptor — present only when {@link IssueInvoiceCommand}
 * issues a correcting document (`documentType` of `corrected` / `credit-note`).
 *
 * Country-agnostic (ADR-026): it references the original document by its neutral
 * authority-assigned `originalClearanceReference` (the same opaque
 * `clearanceReference` vocabulary the {@link RegulatoryStatus} lifecycle uses —
 * `null` when the original was never cleared by an authority) plus the human
 * `originalDocumentNumber` + `originalIssueDate`, and carries a free-text
 * `reason`. No regime tax vocabulary appears here; the adapter maps these neutral
 * fields onto its wire shape. The command's top-level `lines` carry the *original*
 * ("before") line state; `correctedLines` carry the *post-correction* ("after")
 * state — the adapter emits whichever before/after representation its regime needs.
 */
export interface CorrectionReference {
  /** Authority-assigned reference of the original document; `null` if never cleared. */
  originalClearanceReference: string | null;
  /** Human-facing sequential number of the corrected original document. */
  originalDocumentNumber: string;
  /** Issue date of the corrected original, ISO 8601 calendar `YYYY-MM-DD`. */
  originalIssueDate: string;
  /** Sale date of the corrected original, when it carried one (DEF-07). */
  originalSaleDate?: string;
  /**
   * The buyer as printed on the corrected original, present only when this
   * correction CHANGES the buyer's data (DEF-23). A regime that must restate
   * the corrected party (KSeF's `Podmiot2K`) reads it; others ignore it.
   */
  originalBuyer?: BuyerProfile;
  /**
   * `false` for a correction that changes no line, only the buyer (DEF-24).
   * Absent means it changes lines, which is every correction before this field.
   */
  changesLines?: boolean;
  /** Free-text reason for the correction (return, refund, price adjustment, …). */
  reason: string;
  /** Post-correction ("after") line state; the top-level `lines` carry the original. */
  correctedLines: InvoiceLine[];
}

/**
 * Seller party captured on an issued-document snapshot. Country-agnostic: the
 * tax identity is a scheme-tagged {@link TaxIdentifier} (the adapter resolves it
 * from its own connection config, e.g. a PL adapter emits `{ scheme: 'pl-nip' }`)
 * — never a bare NIP. Mirrors {@link BuyerProfile}'s neutral shape minus the
 * B2B/B2C `type` axis (a seller is always the issuing party).
 */
export interface IssuedDocumentSeller {
  name: string;
  taxId: TaxIdentifier;
  address: BuyerAddress;
}

/**
 * Buyer party as captured on an issued-document snapshot. `taxId` is `null` for a
 * B2C buyer with no tax identity. The address reuses the neutral {@link BuyerAddress}.
 */
export interface IssuedDocumentBuyer {
  name: string;
  taxId: TaxIdentifier | null;
  address: BuyerAddress;
}

/**
 * One issued-document line snapshot. `unitNet`/`net`/`vat`/`gross` are the
 * computed money values (core's `number` idiom); `taxRate` is the neutral string
 * code echoed from the command (the provider resolves it to its regime).
 */
export interface IssuedDocumentLine {
  name: string;
  quantity: number;
  unitNet: number;
  taxRate: string;
  net: number;
  tax: number;
  gross: number;
}

/** One tax-breakdown bucket, grouped by neutral `rate` code. */
export interface TaxBreakdownEntry {
  rate: string;
  net: number;
  tax: number;
  gross: number;
}

/** Document money totals (sum across all lines). */
export interface DocumentTotals {
  net: number;
  tax: number;
  gross: number;
}

/** Neutral payment descriptor on an issued document; `null` fields when unknown. */
export interface IssuedDocumentPayment {
  method: string | null;
  paidAt: string | null;
}

/**
 * Neutral snapshot of an issued document's CONTENT, taken at issue time (ADR-026).
 * It is a non-authoritative projection backing the FE "Invoice contents" card —
 * the provider owns the authoritative document. No country/regulatory vocabulary
 * appears here: `seller`/`buyer` carry scheme-tagged tax ids, `lines`/`taxBreakdown`
 * use the neutral `taxRate` string codes, `currency` is ISO 4217, dates are ISO 8601.
 * `seller` is `null` when the issuing adapter does not surface a seller block (it
 * degrades gracefully rather than blocking the snapshot).
 */
export interface IssuedDocumentContent {
  seller: IssuedDocumentSeller | null;
  buyer: IssuedDocumentBuyer;
  lines: IssuedDocumentLine[];
  taxBreakdown: TaxBreakdownEntry[];
  totals: DocumentTotals;
  /** ISO 4217 currency code. */
  currency: string;
  /** ISO 8601 issue date; `null` when not yet known. */
  issueDate: string | null;
  /** ISO 8601 sale date; `null` when not provided. */
  saleDate: string | null;
  /** Payment descriptor; `null` when unknown. */
  payment: IssuedDocumentPayment | null;
}

/**
 * Neutral document kind a {@link RegulatoryDocumentReader} can fetch for a record.
 * Country-agnostic (ADR-026):
 *  - `confirmation` — the tax authority's confirmation/receipt document (PL: UPO).
 *  - `source` — the machine-readable source document submitted to the authority
 *    (PL: the FA(3) XML), persisted at issue time.
 *  - `rendered` — a human-readable rendering (HTML/PDF) of the source document,
 *    when the provider can produce one server-side.
 */
export const RegulatoryDocumentKindValues = ['confirmation', 'source', 'rendered'] as const;
export type RegulatoryDocumentKind = (typeof RegulatoryDocumentKindValues)[number];

/**
 * Neutral persisted document blob — provider-reported MIME type + base64-encoded
 * bytes. Used to snapshot a document (e.g. the issued source XML) at issue time so
 * it can be re-served later without a provider round-trip. jsonb-friendly (no raw
 * `Uint8Array`); the interface layer decodes the base64 to bytes when streaming.
 */
export interface StoredDocument {
  contentType: string;
  /** Base64-encoded document bytes. */
  contentBase64: string;
}

/**
 * Neutral, operator-supplied fiscal annotation flags on an invoice (#1580,
 * ADR-078). Country-agnostic (ADR-026): each flag is a generic commercial /
 * fiscal concept a provider maps to its own regime — a KSeF adapter maps them
 * to the FA(3) `Adnotacje` block. Every field is optional; an absent flag ⇒ the
 * provider emits its own "does not apply" default. Core never interprets them.
 *
 * Note what is *deliberately absent*: reverse-charge and VAT-exemption are NOT
 * boolean flags here. A provider derives both from the per-line tax codes it
 * already receives ({@link InvoiceLine.taxRate}), so re-declaring them at the
 * header level would risk contradicting the lines. `exemptionLegalBasis` is the
 * sole exemption-adjacent field — it carries the free-text legal grounds a
 * provider that annotates exemptions must cite.
 */
export interface InvoiceAnnotations {
  /** Supply settled on a cash basis (KSeF: `P_16`). */
  cashAccounting?: boolean;
  /** Buyer issues the invoice on the seller's behalf (KSeF: `P_17`). */
  selfBilling?: boolean;
  /** The split-payment mechanism applies (KSeF: `P_18A`). */
  splitPayment?: boolean;
  /** Simplified intra-EU triangular transaction (KSeF: `P_23`). */
  triangulation?: boolean;
  /** The VAT margin scheme applies (KSeF: `PMarzy` / `P_PMarzy`). */
  marginScheme?: boolean;
  /**
   * Which margin scheme applies, when `marginScheme` is set (DEF-31). A
   * provider maps it to its own element; absent leaves the provider's default.
   */
  marginKind?: MarginSchemeKind;
  /**
   * Free-text legal grounds for a VAT-exempt sale (KSeF: `Zwolnienie` / `P_19`).
   * When a provider annotates an exemption (e.g. because a line is exempt), it
   * cites this text; supplying it also asserts the exemption annotation applies.
   * Kept for callers that predate {@link exemptionBasis}; read as kind `other`.
   */
  exemptionLegalBasis?: string;
  /**
   * The exemption grounds with the kind of source they cite (DEF-22): a
   * national statute, an EU directive, or another legal basis. Wins over
   * `exemptionLegalBasis` when both are present.
   */
  exemptionBasis?: ExemptionBasis;
}

/** Neutral margin-scheme kinds (art. 119 / 120 of the PL VAT act; EU directive Title XII). */
export const MarginSchemeKindValues = [
  'travel-services',
  'used-goods',
  'works-of-art',
  'collectors-items',
] as const;
export type MarginSchemeKind = (typeof MarginSchemeKindValues)[number];

/** Which kind of source an exemption's grounds cite. */
export const ExemptionBasisKindValues = ['statute', 'directive', 'other'] as const;
export type ExemptionBasisKind = (typeof ExemptionBasisKindValues)[number];

export interface ExemptionBasis {
  kind: ExemptionBasisKind;
  text: string;
}

/**
 * A party on the document besides seller and buyer (DEF-30) - a subordinate
 * unit of a public-sector buyer, a VAT-group member, a payer. `role` is opaque
 * to core: the provider adapter that offered the choice owns its codes.
 */
export interface AdditionalParty {
  role: string;
  name: string;
  taxId: TaxIdentifier | null;
  address?: BuyerAddress;
}

/**
 * Command to issue a fiscal document. A pure description of *what* to issue;
 * the port does not decide whether/when/which-type — a future rules layer
 * composes this (ADR-026). `currency` is ISO 4217 (single-currency invoice).
 * `documentType` is caller-supplied (open-world); the adapter may derive it
 * when absent. `idempotencyKey` backs exactly-once issuance. `correction` is
 * present only for a correcting document (see {@link CorrectionReference}); the
 * caller (the returns/refund trigger) decides *when* — the port never does.
 */
export interface IssueInvoiceCommand {
  connectionId: string;
  orderId: string;
  buyer: BuyerProfile;
  currency: string;
  lines: InvoiceLine[];
  /** Neutral document type; well-known values in {@link DocumentTypeValues} (open-world). */
  documentType?: string;
  /** Operator-supplied fiscal annotation flags (#1580); see {@link InvoiceAnnotations}. */
  annotations?: InvoiceAnnotations;
  /** Parties besides seller and buyer the document names (DEF-30). */
  additionalParties?: AdditionalParty[];
  /**
   * Date of supply / sale, ISO 8601 calendar `YYYY-MM-DD` (#1525). Filled from
   * the order's marketplace placement timestamp (`Order.placedAt`) - NEVER from
   * OL's ingestion clock (`Order.createdAt`). Absent when the source order does
   * not carry a placement date; adapters omit the corresponding wire field.
   */
  saleDate?: string;
  /**
   * The placement INSTANT behind `saleDate` (DEF-33). `saleDate` is the UTC
   * calendar day, which is the wrong day for an order placed just after local
   * midnight; an adapter that prints dates in its own zone derives the day from
   * this instead. Absent wherever `saleDate` is.
   */
  saleInstant?: Date;
  /**
   * Single issuance instant (#1692). Set by the core `InvoiceService` so BOTH
   * the allocated document number's date variables/period AND the provider's
   * legal issue date resolve from ONE instant (no day/period-boundary
   * divergence). A `DocumentNumberConsumer` adapter (KSeF) stamps its legal
   * issue date from this value; absent (e.g. a direct adapter call in a test)
   * the adapter falls back to its own clock.
   */
  issuedAt?: Date;
  /** Correction linkage + reason; present only for a correcting document. */
  correction?: CorrectionReference;
  idempotencyKey?: string;
  /**
   * Warning codes the operator explicitly accepted for THIS issuance. Where a
   * guard rests on OpenLinker's reading of the law rather than on what the
   * provider would technically accept, the adapter refuses once with a
   * `warningCode` and the operator decides; re-issuing with the code here
   * proceeds. Opaque to core - each adapter owns its codes.
   */
  acknowledgedWarnings?: readonly string[];
  /**
   * How the buyer pays, when the order's source positively said so (#3294).
   * Absent means unknown: an adapter keeps its connection-level default rather
   * than guessing, since a wrong payment form on a fiscal document is a legal
   * statement. `online` is carried but names no form a provider can express
   * without more detail, so adapters may keep their default for it.
   */
  paymentMethod?: PaymentMethod;
  /**
   * Optional neutral register / entity-scope label (#10). Routes numbering to
   * the connection's series for `(documentType, register)`; when absent the
   * register-less default series for the document type is used. Ignored by
   * providers that number documents themselves.
   */
  register?: string;
  /**
   * Optional neutral order-origin axis for numbering routing (#1694) — the
   * source connection's `platformType` / marketplace-of-origin. Routes numbering
   * to the connection's series scoped to this source; when absent the routing
   * falls back past the source axis (source is the most-specific, first-dropped
   * axis). Country-agnostic (ADR-026): an opaque neutral string, never a
   * hardcoded marketplace name. Ignored by providers that number documents
   * themselves.
   */
  source?: string;
  /**
   * OpenLinker-allocated legal document number (#1575). Set by the core
   * `InvoiceService` ONLY when the resolved adapter passes
   * `isDocumentNumberConsumer` (today: KSeF) — the adapter then uses it for its
   * legal number (KSeF FA(3) `P_2`) and echoes it as
   * `InvoiceRecord.providerInvoiceNumber` (single source, #1338). Absent for a
   * provider that numbers documents itself (inFakt/Subiekt).
   */
  documentNumber?: string;
  /**
   * The order's tax-rate era (#2245 review) - `'pre-rollout'` for an order that
   * arrived before per-line rates existed, absent/`null` for everything after.
   *
   * Read ONLY by the write-path tax-rate guard, which exempts a pre-rollout
   * order so it issues exactly as it did before the epic (ADR-063
   * § Consequences). It is not sent to any provider and never reaches a
   * document.
   *
   * Carried on the command rather than read back from the order record, because
   * `InvoiceService` depends on no orders-context token and adding one to answer
   * a marker question would be a new module edge. Every issuance caller already
   * has the record in hand.
   */
  taxRateEra?: string | null;
  /**
   * The buyer tax identity KNOWN AT ISSUE TIME, in the same three-state
   * encoding `order_records.buyerTaxId` uses (#2599): `null`/absent = the
   * source asserted nothing, `''` = it positively asserted the buyer has none,
   * otherwise the id.
   *
   * Frozen onto {@link InvoiceRecord.buyerTaxId} so the invoice list can render
   * the three states the order detail renders (#3188) without joining to the
   * Order — and, more importantly, without MOVING: an invoice is an immutable
   * fiscal document, while `order_records.buyerTaxId` is rewritten by every
   * re-ingestion, so a joined read could later show a number the issued
   * document does not carry.
   *
   * Carried on the command for the same reason {@link taxRateEra} above is:
   * `InvoiceService` depends on no orders-context token, and adding one would
   * be a new module edge into the context whose module already imports this
   * one. Every issuance caller has the value in hand.
   *
   * It never reaches a provider and never appears on a document — the id the
   * document carries is `buyer.taxId`, and the write path refuses to let this
   * field contradict it.
   */
  buyerTaxIdAssertion?: string | null;
}

/**
 * One corrected line on a correction document. Identifies the original line by its
 * position (`originalLineNumber`, 1-based) and carries the new values to apply.
 * At least one of `newQuantity` / `newUnitPriceGross` must be present — a line that
 * changes neither would be a no-op. `newUnitPriceGross` is the gross unit price
 * (matches core's `number` money idiom and `InvoiceLine.unitPriceGross`).
 */
export interface CorrectionLine {
  originalLineNumber: number;
  newQuantity?: number;
  newUnitPriceGross?: number;
}

/**
 * Best-effort reconstruction of the original document's issuance inputs,
 * assembled by the CALLER (never by adapters). Needed by adapters that must
 * resubmit a COMPLETE corrected document rather than apply a delta (e.g. KSeF's
 * FA(3) KOR, which has no delta-only correction primitive) — adapters that only
 * need per-line deltas (Subiekt) never read this field.
 *
 * PRIMARY source (#1297): the caller reads the persisted issuance-time
 * {@link IssuedLineSnapshot} off the document being corrected (`InvoiceRecord`),
 * so `buyer` (including its true tax id) and `lines` reflect the document AS
 * ISSUED — the `originalLineNumber`-indexed correction deltas then diff against
 * the correct baseline even if the order's items changed since issuance. For a
 * correction-of-correction the "document being corrected" is the prior
 * correction, whose own post-correction snapshot is the correct baseline.
 *
 * FALLBACK (records issued before the snapshot column existed): the caller
 * rebuilds from the order's CURRENT state, mirroring a keyless re-issue. Two
 * accepted limitations apply to that path ONLY:
 * - `buyer` tax id is not recoverable from the order, so it is rebuilt as
 *   `buyerTaxId: null` — same accepted limitation as a keyless re-issue.
 * - `lines` reflect the order's current state; if the order's items were
 *   modified after issuance, the deltas applied against them may not match what
 *   the provider holds for the original document. Unavoidable for pre-#1297
 *   rows with no snapshot; newly-issued documents always carry one.
 */
export interface OriginalDocumentSnapshot {
  buyer: BuyerProfile;
  /** ISO 4217 currency code, echoed from the original issue command. */
  currency: string;
  /**
   * Neutral document type of the original document (open-world). Not
   * currently read by any shipping `CorrectionIssuer` adapter (KSeF derives
   * the corrected document's type from `IssueCorrectionCommand.documentType`
   * instead) — carried for a future adapter that needs it.
   */
  documentType: string;
  /** Reconstructed "before" lines of the original document — see the accepted-limitations note above. */
  lines: InvoiceLine[];
  /** Authority-assigned reference of the original document; `null` if never cleared. */
  clearanceReference: string | null;
  /** Human-facing sequential number of the original document. */
  documentNumber: string;
  /** Issue date of the original, ISO 8601 calendar `YYYY-MM-DD`. */
  issueDate: string;
  /**
   * Sale date of the original as printed, ISO `YYYY-MM-DD` (DEF-07). A regime
   * that keys anything on the tax point - an exchange rate, for one - must key
   * a correction on the ORIGINAL's tax point, which is this date when present.
   */
  saleDate?: string;
  /** The original's own annotations, repeated on its correction (DEF-20). */
  annotations?: InvoiceAnnotations;
  /** The original's additional parties, repeated on its correction (DEF-30). */
  additionalParties?: AdditionalParty[];
}

/**
 * Command to issue a correction of an already-issued document (ADR-026). Like
 * {@link IssueInvoiceCommand} it is a pure description of *what* to correct; the
 * port does not decide whether/when. `originalProviderInvoiceId` references the
 * provider's id of the corrected original (the adapter interprets it). `lines`
 * carry the post-correction values per original line; `reason` is the free-text
 * correction reason. `documentType` is caller-supplied (open-world); the adapter
 * defaults it when absent. `idempotencyKey` backs exactly-once issuance.
 * `originalDocument` is caller-assembled — see {@link OriginalDocumentSnapshot}.
 */
export interface IssueCorrectionCommand {
  connectionId: string;
  orderId: string;
  originalProviderInvoiceId: string;
  /** Neutral document type; well-known values in {@link DocumentTypeValues} (open-world). */
  documentType?: string;
  reason?: string;
  lines: CorrectionLine[];
  /**
   * Single issuance instant for the correction document (#1692). Set by the core
   * `InvoiceService` so the correction's allocated number and the provider's
   * legal issue date resolve from ONE instant. See {@link IssueInvoiceCommand.issuedAt}.
   */
  issuedAt?: Date;
  idempotencyKey?: string;
  /**
   * Warning codes the operator explicitly accepted for THIS issuance. Where a
   * guard rests on OpenLinker's reading of the law rather than on what the
   * provider would technically accept, the adapter refuses once with a
   * `warningCode` and the operator decides; re-issuing with the code here
   * proceeds. Opaque to core - each adapter owns its codes.
   */
  acknowledgedWarnings?: readonly string[];
  /**
   * Optional neutral register / entity-scope label (#10). Routes the correction's
   * numbering to the connection's series for `(documentType, register)`; when
   * absent the register-less default correction series is used.
   */
  register?: string;
  /**
   * Optional neutral order-origin axis for numbering routing (#1694) — the
   * source connection's `platformType` / marketplace-of-origin. Routes the
   * correction's numbering to the series scoped to this source; falls back past
   * the source axis when absent. Country-agnostic (ADR-026). The correction's
   * currency axis is taken from `originalDocument.currency`.
   */
  source?: string;
  /** Caller-assembled full original-document snapshot; see {@link OriginalDocumentSnapshot}. */
  originalDocument?: OriginalDocumentSnapshot;
  /**
   * OpenLinker-allocated legal document number for the CORRECTION document
   * (#1575). Set by the core `InvoiceService` from the connection's correction
   * series ONLY when the resolved adapter passes `isDocumentNumberConsumer`. The
   * adapter uses it for the corrected document's own legal number (KSeF FA(3)
   * `P_2` on the KOR) — corrections draw from their own series, never reusing the
   * original's number. Absent for a self-numbering provider.
   */
  documentNumber?: string;
  /**
   * OPTIONAL buyer-identity override (#1582). When present, the adapter uses THIS
   * buyer for the correcting document instead of the buyer captured on
   * {@link OriginalDocumentSnapshot} - the fix path for a "wrong buyer identity
   * (e.g. NIP) on the original" correction (a document already cleared by the
   * authority cannot be deleted, only corrected). Mirrors how `originalDocument`
   * is a caller-assembled reconstruction; reuses the neutral {@link BuyerProfile}
   * shape (ADR-026 - no regime/provider vocabulary). Absent ⇒ the original
   * snapshot's buyer is used unchanged.
   */
  buyerOverride?: BuyerProfile;
}

/**
 * Result of {@link InvoicingPort.issueInvoice}. Wraps the neutral persisted
 * projection (`record`) and an OPTIONAL `seller` block the adapter resolved from
 * its own connection config (country-agnostic — the adapter maps its provider
 * seller identity onto the neutral {@link IssuedDocumentSeller}). Adapters that do
 * not surface a seller (e.g. a bridge that owns the document) omit it; the core
 * content snapshot then persists `seller: null` and the content endpoint degrades
 * gracefully.
 */
/**
 * Per-line amounts **as the issued document states them** (#2251, ADR-063 § 5).
 *
 * Core computes no net and rounds nothing, so a stored per-line net has to be a
 * COPY of the document's own figure rather than a recomputation - otherwise it
 * disagrees with the paper by a grosz here and there and no reader can tell
 * which is right.
 *
 * Matched to the command's lines by 1-based `lineNumber`, which is the position
 * on the document. Shipping lines are part of that numbering (they are real
 * document lines) - what "skip shipping" means downstream is that they have no
 * ORDER line to transcribe onto, not that they shift the numbering.
 *
 * An adapter reports this only when it can. inFakt and Subiekt read it off the
 * provider's response; KSeF is the calculator (OpenLinker builds the FA(3)
 * itself), so it reports the figures it put in the XML. An adapter that has
 * neither omits the field, and core falls back to its own non-authoritative
 * recomputation for those lines.
 */
export interface IssuedDocumentLineAmounts {
  /** 1-based position on the document. */
  lineNumber: number;
  /** Net price of one unit, as the document states it. */
  unitNet: number;
  /** Net value of the line. */
  net: number;
  /** Tax amount of the line. */
  tax: number;
  /** Gross value of the line. */
  gross: number;
}

/** Calendar dates printed on an issued document, ISO `YYYY-MM-DD`. */
export interface IssuedDocumentDates {
  issueDate: string;
  /** `null` when the document carries no separate sale date. */
  saleDate: string | null;
}

export interface IssueInvoiceResult {
  record: InvoiceRecord;
  seller?: IssuedDocumentSeller;
  /**
   * The document's OWN per-line amounts (#2251). Present makes
   * `IssuedDocumentContent.lines` authoritative for those lines instead of a
   * recomputation; absent keeps the pre-#2251 behaviour.
   */
  documentLines?: IssuedDocumentLineAmounts[];
  /**
   * The calendar dates the adapter actually printed on the document (DEF-07,
   * DEF-33). An adapter that computes a date in its own time zone reports it
   * here so core snapshots what the document says rather than re-deriving it
   * from an instant in UTC; a later correction then references the original
   * by the same dates. Absent keeps the pre-existing derivation.
   */
  documentDates?: IssuedDocumentDates;
  /**
   * OPTIONAL machine-readable source document the adapter built and submitted to
   * the authority (PL/KSeF: the FA(3) XML). Core persists it as an opaque
   * {@link StoredDocument} at issue time so `GET .../document?kind=source` can
   * re-serve it without a provider round-trip. Adapters that do not expose a
   * source document omit it.
   */
  sourceDocument?: StoredDocument;
  /**
   * How many of the document's lines the provider could NOT link to a record in
   * its own catalogue, and therefore issued as free text.
   *
   * TRI-STATE, and the distinction is the point:
   *   - `undefined` — this provider does not report linkage at all. Most do
   *     not: a provider with no catalogue and no warehouse has nothing to say.
   *   - `0` — every line was linked.
   *   - `> 0` — that many lines were not, so anything the provider derives
   *     from its catalogue does not reflect them. On a warehouse-backed
   *     provider that means the goods left and the stock never moved.
   *
   * It exists because such a document looks completely normal — correct name,
   * quantity, price and VAT on every line — while the seller's warehouse never
   * registers the sale. The only previous signal was a log line.
   *
   * It is the provider's PRE-SUBMIT belief about linkage, not a confirmation
   * from the provider that the lines were filed as linked. `0` therefore means
   * "we sent a catalogue key for every line", NOT "the provider accepted every
   * key" — a bridge or API can still drop one downstream.
   */
  unlinkedCatalogueLines?: number;
  /**
   * Whether the goods this document billed for actually LEFT the seller's
   * warehouse in the provider's own books, and under which document number.
   *
   * TRI-STATE in the same spirit as {@link unlinkedCatalogueLines}, and for the
   * same reason - a document that looks entirely normal while the warehouse
   * never registers the sale:
   *
   *   - `undefined` — this provider does not report a release at all. Most do
   *     not: a provider with no warehouse has nothing to say.
   *   - `'not-applicable'` — there was nothing to release. A manually issued,
   *     order-less invoice has no order document behind it.
   *   - `'released'` — a release document exists; `number` names it.
   *   - `'not-released'` — the caller expected one and the provider reported
   *     none. THIS is the state the field exists for: the money is billed and
   *     the stock has not moved.
   *
   * The distinction between the last two cannot come from the provider alone.
   * A bridge that answers "no release document" cannot know whether one was
   * due; the ADAPTER can, because it knows whether it handed the provider an
   * order document to release against. So an adapter resolves the answer and
   * reports it, rather than passing a raw wire value through.
   *
   * Like `unlinkedCatalogueLines`, this is the provider's belief at issue time,
   * not a later confirmation.
   */
  warehouseRelease?: WarehouseRelease;
}

/** The four answers a provider can give about releasing a document's goods. */
export const WarehouseReleaseOutcomeValues = [
  'released',
  'not-applicable',
  'not-released',
] as const;

export type WarehouseReleaseOutcome = (typeof WarehouseReleaseOutcomeValues)[number];

/** What a provider did about releasing the sold goods from its warehouse. */
export interface WarehouseRelease {
  readonly outcome: WarehouseReleaseOutcome;
  /**
   * The release document's own number, verbatim (Subiekt: `WZ 67/2026`).
   * `null` on every outcome but `'released'` - and a surface must therefore
   * branch on the outcome rather than on this being present.
   */
  readonly documentNumber: string | null;
}

/** Query for an issued document by either internal order id or provider id. */
export type GetInvoiceQuery = { orderId: string } | { providerInvoiceId: string };

/**
 * Connection-scoped query for OL's OWN `InvoiceRecord` projection (distinct from
 * the provider-facing {@link GetInvoiceQuery}). The projection is keyed
 * `(orderId, connectionId)` — the shape `InvoiceRecordRepositoryPort.findByOrderId`
 * reads — so `IInvoiceService.getInvoice` answers from OL's store, never the adapter.
 */
export interface GetInvoiceByOrderQuery {
  orderId: string;
  connectionId: string;
}

/** Command to create-or-update the buyer as a customer in the provider. */
export interface UpsertCustomerCommand {
  connectionId: string;
  buyer: BuyerProfile;
}

/** Result of {@link UpsertCustomerCommand} — the provider's customer id. */
export interface UpsertCustomerResult {
  providerCustomerId: string;
}

/** Persistence input for a new `InvoiceRecord` row (pre-issue `pending` state). */
export interface CreateInvoiceRecordInput {
  connectionId: string;
  orderId: string;
  providerType: string;
  /** Neutral document type; well-known values in {@link DocumentTypeValues} (open-world). */
  documentType: string;
  status: InvoiceStatus;
  idempotencyKey: string | null;
  providerInvoiceId?: string | null;
  providerInvoiceNumber?: string | null;
  regulatoryStatus?: RegulatoryStatus;
  clearanceReference?: string | null;
  /** Neutral payment lifecycle (#1354); defaults `unknown` when omitted. */
  paymentStatus?: PaymentStatus;
  pdfUrl?: string | null;
  issuedAt?: Date | null;
  errorMessage?: string | null;
  /** Neutral failure discriminator (#1200); `null` for a non-`failed` create. */
  failureMode?: InvoiceFailureMode | null;
  /** Neutral machine-readable failure code (W1); `null` for a non-`failed` create. */
  failureCode?: InvoiceFailureCode | null;
  /** Short, PII-free failure summary (W1); `null` for a non-`failed` create. */
  failureReason?: string | null;
  /**
   * Whether the buyer carried a tax identifier at issue time (#1202). Neutral
   * presence flag set on the write path; defaults `false` when omitted.
   */
  hasBuyerTaxId?: boolean;
  /**
   * The buyer tax identity frozen at issue time (#3188), three-state encoded as
   * `order_records.buyerTaxId` is: `null` = not asserted, `''` = asserted-none,
   * otherwise the id the document carries. Read it back through
   * `decodeBuyerTaxIdColumn`, never with a bare `!== null` — that reports true
   * for the asserted-none row.
   */
  buyerTaxId?: string | null;
  /** Neutral issued-document content snapshot (§7.3); `null` when not captured. */
  documentContent?: IssuedDocumentContent | null;
  /** Persisted machine-readable source document (e.g. FA(3) XML); `null` when not captured. */
  sourceDocument?: StoredDocument | null;
  /** Issuance-time line snapshot (#1297); `null` when not captured. */
  issuedLineSnapshot?: IssuedLineSnapshot | null;
  /** 0-based attempt number (#3960). Omitted means a first attempt. */
  attempt?: number;
  /** The refused attempt this one follows (#3960). Omitted means none. */
  previousAttemptId?: string | null;
}

/**
 * Read-only filter set for {@link InvoiceRecordRepositoryPort.findMany} (#1119).
 * Minimal — backs ONLY the AC-6 list filters that map to a real column. The
 * POST re-issue gate does NOT widen this surface: it reads the order's single
 * projection row via the existing `findByOrderId(orderId, connectionId)`
 * primitive (surfaced as `IInvoiceService.getInvoice`), so `findMany` stays a
 * pure AC-6 list query. The `taxId` filter (#1202) is served by the neutral
 * denormalized `hasBuyerTaxId` column on the projection (set on the write path),
 * NOT by joining to the Order: `'with'` → `hasBuyerTaxId = true`, `'without'` →
 * `false`.
 */
export interface InvoiceRecordFilters {
  status?: InvoiceStatus;
  connectionId?: string;
  regulatoryStatus?: RegulatoryStatus;
  /** Inclusive lower bound on `issuedAt`. */
  issuedFrom?: Date;
  /** Inclusive upper bound on `issuedAt`. */
  issuedTo?: Date;
  /**
   * Filter by buyer-tax-id presence (#1202): `'with'` keeps rows where the buyer
   * carried a tax id, `'without'` keeps rows where it did not. Neutral presence
   * concept (not "nip"); maps to the denormalized `hasBuyerTaxId` column.
   */
  taxId?: 'with' | 'without';
  /**
   * Free-text match against `orderId`, `providerInvoiceNumber`, and
   * `clearanceReference` (#3306). Case-insensitive, partial.
   */
  search?: string;
}

/** Pagination window for {@link InvoiceRecordRepositoryPort.findMany}. */
export interface InvoiceRecordPagination {
  limit: number;
  offset: number;
}

/** Page of `InvoiceRecord`s plus the unpaginated match count. */
export interface PaginatedInvoiceRecords {
  items: InvoiceRecord[];
  total: number;
}

/**
 * Patch applied to an existing record after an issue / transmission attempt.
 * `sourceDocument` is write-once: the service sets it ONCE on the first successful
 * `issued` patch (from the adapter's {@link IssueInvoiceResult}); the repository
 * enforces at the persistence boundary that it is never overwritten once a snapshot
 * is present.
 */
export interface InvoiceOutcomePatch {
  status?: InvoiceStatus;
  /** See {@link IssueInvoiceResult.unlinkedCatalogueLines}. Written on the issued patch only. */
  unlinkedCatalogueLines?: number | null;
  /** See {@link WarehouseRelease}. Written on the issued patch only. */
  warehouseReleaseOutcome?: WarehouseReleaseOutcome | null;
  /** The release document's number, stored only on the `'released'` outcome. */
  warehouseReleaseNumber?: string | null;
  /**
   * Authoritative provider identifier resolved at issue time (e.g. `subiekt`).
   * The pending row is created with `providerType: ''` (the connection's
   * declared provider is not yet known to the SVC); on a successful issue the
   * service backfills this from the adapter result so the projection no longer
   * misreports provider identity.
   */
  providerType?: string;
  /**
   * Authoritative document type. The pending row echoes the caller-supplied
   * `documentType` (or `''` when the caller omits it for the adapter to derive);
   * on a successful issue the service backfills the adapter-derived value so a
   * keyless / no-documentType call's projection reflects the real document type.
   */
  documentType?: string;
  providerInvoiceId?: string | null;
  providerInvoiceNumber?: string | null;
  regulatoryStatus?: RegulatoryStatus;
  clearanceReference?: string | null;
  /**
   * Opaque operator-facing clearance diagnostic (#1582). Set from a
   * `RegulatoryClearanceResult.clearanceDetail` (typically the authority's
   * rejection description/details) so the projection can surface WHY a document
   * was rejected. Country/provider-agnostic (ADR-026); omitted when a patch does
   * not carry a fresh diagnostic so an unrelated outcome patch never resets it.
   */
  clearanceDetail?: string | null;
  /**
   * Neutral payment lifecycle (#1354). Set by the payment-status refresh
   * service from an authoritative `PaymentStatusReader` read; omitted otherwise
   * so an unrelated outcome patch never resets it.
   */
  paymentStatus?: PaymentStatus;
  pdfUrl?: string | null;
  issuedAt?: Date | null;
  errorMessage?: string | null;
  /**
   * Neutral failure discriminator (#1200). Set when patching a `failed` outcome
   * so the read-gate can tell a re-attemptable terminal rejection (`rejected`)
   * from an unsafe in-doubt transport failure (`in-doubt`). Cleared (`null`) on a
   * successful `issued` patch alongside `errorMessage`.
   */
  failureMode?: InvoiceFailureMode | null;
  /**
   * Neutral machine-readable failure code (W1). Set alongside `failureMode` when
   * patching a `failed` outcome so the FE can drive a cause-specific affordance
   * without parsing `errorMessage`. Cleared (`null`) on a successful `issued`
   * patch alongside `errorMessage` + `failureMode`.
   */
  failureCode?: InvoiceFailureCode | null;
  /**
   * Short, PII-free human-readable failure summary (W1). Set on a `failed` patch;
   * cleared (`null`) on a successful `issued` patch. Distinct from the
   * INTERNAL-ONLY, possibly-PII `errorMessage` — `failureReason` is safe to expose.
   */
  failureReason?: string | null;
  /**
   * Lease expiry for the `issuing` CAS claim (#1200). Set when an attempt claims
   * the in-flight slot; cleared (`null`) on the terminal `issued`/`failed` patch.
   */
  leaseExpiresAt?: Date | null;
  /** Neutral issued-document content snapshot (§7.3); `null` when not captured. */
  documentContent?: IssuedDocumentContent | null;
  /**
   * Persisted machine-readable source document (e.g. FA(3) XML), captured at
   * issue time from the adapter's {@link IssueInvoiceResult}. Write-once: set
   * on the first successful `issued` patch; the repository guards against
   * overwriting an existing snapshot. `null` when the adapter does not surface
   * a source document.
   */
  sourceDocument?: StoredDocument | null;
  /**
   * Base64URL SHA-256 of {@link sourceDocument}'s bytes (#3620). Set in the same
   * patch as `sourceDocument`, so it inherits that column's write-once guard.
   */
  sourceDocumentHash?: string | null;
  /**
   * Issuance-time line snapshot (#1297). Set once on a successful `issued`
   * outcome — from the issue command for `issueInvoice`, or the post-correction
   * ("after") lines for `issueCorrection`. NOT write-once at the persistence
   * boundary (unlike `sourceDocument`): the service only ever sets it on the
   * single terminal `issued` patch. `null` when not captured. An in-doubt
   * asynchronous correction also stores it (#4624): it describes what was
   * requested, and the record only counts as a document once `issued`.
   */
  issuedLineSnapshot?: IssuedLineSnapshot | null;
  /** Provider task reference of an in-doubt asynchronous attempt (#4624). */
  providerTaskRef?: string | null;
}

/**
 * Row-value keyset position for {@link InvoiceRecordRepositoryPort.findManyKeyset}
 * (#3306) - `(createdAt, id)`, the same shape `findIssuedNonTerminal` already
 * uses. `undefined` on the incoming request means "first page"; `null` on the
 * outgoing page means "no more rows."
 */
export interface InvoiceRecordKeysetCursor {
  createdAt: Date;
  id: string;
}
