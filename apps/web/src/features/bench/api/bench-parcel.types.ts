/**
 * Pack-bench parcel and document types (#2418, `W3b-5`, spec §§ 2.4–2.6)
 *
 * The browser's view of the five parcel and document reads.
 *
 * ## No `z.enum` on any server-owned vocabulary, for the list's own reason
 *
 * `refusal`, a verification `outcome`, a refusal `reason`, an invoice `state`
 * and a label `state` are all plain strings here. `bench-work.types.ts` records
 * why: an enum means that the day the backend adds a value the whole response
 * fails to parse, and this surface would then tell a packer standing in front of
 * a full box that there is nothing to pack. An unrecognised value degrades in
 * the copy layer, where it can be said out loud.
 *
 * ## What is NOT on this wire, and why that is the point
 *
 * No address, no email, no phone. The API projects field by field rather than
 * by spread, and this mirror is the same allowlist one layer out — so a
 * surface built on it cannot render what it was never handed.
 *
 * `totalAmount`/`currency`/`carrierName`/`dispatchByAt` on `BenchParcel`, and
 * `imageUrl`/`attributes`/`binCode`/the weight+dimension fields on
 * `BenchParcelLine`, are a DELIBERATE reversal of the original "no total, no
 * price" exclusion (#3409/#3410, mockup-parity epic #3401) — see the API
 * type's own docblock for the reasoning.
 *
 * @module apps/web/src/features/bench/api
 */

/** One line of one box. */
export interface BenchParcelLine {
  readonly workLineId: string;
  /**
   * The bundle this line is a component of (#3624). Components of one bundle
   * share `lineId`. Absent or `null` for an ordinary line, and absent from an
   * API that predates bundles.
   */
  readonly bundle?: {
    readonly lineId: string;
    readonly name: string | null;
    /** The free gift of the set (#3934). Absent from an API that predates it. */
    readonly giftSlot?: boolean;
  } | null;
  /** The line is itself a gift (#3935). False from an API that predates it. */
  readonly gift?: boolean;
  readonly productVariantId: string;
  /** `null` when the variant is not in the catalogue — the codes are shown instead. */
  readonly name: string | null;
  readonly sku: string | null;
  readonly ean: string | null;
  readonly gtin: string | null;
  /** Units this line still requires. Never a claim that they are on a shelf. */
  readonly requiredQuantity: number;
  /** Units verified into the box. Never greater than `requiredQuantity`. */
  readonly verifiedQuantity: number;
  /** The parent product's first image, or `null`. */
  readonly imageUrl: string | null;
  /** The variant's distinguishing attributes (colour, size, …), or `null`. */
  readonly attributes: Record<string, string> | null;
  /** Operator-authored bin/shelf code, or `null` when never recorded. */
  readonly binCode: string | null;
  /** Display-only physical master data. `null` on any field means "not recorded". */
  readonly weightGrams: number | null;
  readonly lengthMm: number | null;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
  /**
   * Packing steps from the product card (#4352), resolved server-side from the
   * variant then the product. Absent from an API that predates them: reads as "no
   * steps", never "steps done".
   */
  readonly packingSteps?: readonly BenchPackingStep[];
}

/** One packing step on a line; `tickedAt` is `null` until somebody ticks it. */
export interface BenchPackingStep {
  readonly index: number;
  readonly text: string;
  readonly tickedAt: string | null;
}

/**
 * A note an office user flagged "Show to packer" (D12). Read only - unflagged
 * notes and tags are never on this wire.
 */
export interface BenchPackerNote {
  readonly id: string;
  readonly body: string;
  readonly authorUsername: string;
  readonly createdAt: string;
}

/**
 * Who ships this box (#3958), so the label card can say which case it is in.
 *
 * `processorKind` is a server-owned vocabulary and is kept a plain string, like
 * every other one on this boundary: an unrecognised value from a newer API is
 * read as "no route known" by the card rather than failing the parse.
 */
export interface BenchParcelRoute {
  /** `omp_fulfilled` | `ol_managed_carrier` | `source_brokered`, or newer. */
  readonly processorKind: string;
  /** The routed connection's operator-given name; `null` on the default route. */
  readonly processorName: string | null;
  /** An operator saved a rule for this delivery method (versus the default). */
  readonly fromRule: boolean;
  /** `false` when the rule names a connection that is switched off. */
  readonly processorAvailable: boolean;
  /** The source's own delivery-method label. */
  readonly methodLabel: string | null;
}

/** The sales channel an order came from (#4367); `null` when its connection is gone. */
export interface BenchChannel {
  readonly connectionId: string;
  readonly name: string;
  readonly platformType: string;
  /** The sales space the channel belongs to (#4667); `null` when there is only one. */
  readonly salesSpace?: BenchSalesSpace | null;
}

export interface BenchSalesSpace {
  readonly id: string;
  /** `null` until somebody names it. */
  readonly name: string | null;
  readonly color: string;
}

/** One connection's answer to a shipping notice (#4383). */
export interface BenchShippingNoticeEntry {
  readonly connectionId: string;
  readonly role: 'source' | 'mirror';
  readonly state: string;
  readonly at: string;
}

/**
 * The company's packing rules for this box's OMS connection (#4394). Plain
 * strings, like every server-owned vocabulary here; the bench reads an unknown
 * value as the default.
 */
export interface BenchPackingPolicy {
  /** `printed` | `none`. */
  readonly doneCheck: string;
  /** `stay` | `nextMine` | `nextFree`. */
  readonly afterDone: string;
  /** `hold` | `report`. */
  readonly shelf: string;
  /** The label is bought when the order is accepted. */
  readonly labelAtAcceptance: boolean;
}

/** One box, as the bench sees it. */
export interface BenchParcel {
  readonly workId: string;
  /** Optimistic token. Sent back on a reopen. */
  readonly version: number;
  /** The internal order id (#4340); absent on an API that predates it. */
  readonly orderId?: string;
  readonly orderReference: string;
  readonly buyerName: string | null;
  /** The order's total, in the source's own currency. */
  readonly totalAmount: number | null;
  readonly currency: string | null;
  /** The source's own delivery-method label; `null` when the source reports none. */
  readonly carrierName: string | null;
  /**
   * Who ships this box (#3958), or `null` when the API could not resolve it -
   * which is NOT "the shop ships it": the label card then says only what the
   * shipment says.
   */
  readonly route: BenchParcelRoute | null;
  readonly channel?: BenchChannel | null;
  /** What each connection answered to "this order shipped" (#4383), source first. Absent on older APIs. */
  readonly channels?: readonly BenchShippingNoticeEntry[];
  /** The company's packing rules (#4394); the defaults when the API predates the field. */
  readonly packingPolicy: BenchPackingPolicy;
  readonly dispatchByAt: string | null;
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  /**
   * `held` | `cancelled`, or an unrecognised value from a newer API. `null`
   * means the box may be packed.
   */
  readonly refusal: string | null;
  readonly holdReason: string | null;
  /**
   * Set only while the box is held because the shop lowered a line after packing
   * started (#3961). `takeOut` says, per line, how many units are in the box
   * beyond what the order now asks for. `null` for every other parcel.
   */
  readonly sourceChange: BenchParcelSourceChange | null;
  /** When the last verification shut the box, or `null` while it is open. */
  readonly closedAt: string | null;
  readonly packedByUserId: string | null;
  /** The packer's display name (#4372). Optional for fixtures; `null` when unknown. */
  readonly packedByName?: string | null;
  /**
   * Who this parcel is assigned to, or `null` for the unassigned pool.
   *
   * A raw OL user id, like `packedByUserId` beside it — never a name, and
   * never rendered directly. Carried so a lost claim race can name who
   * actually holds the parcel now, rather than a refusal that names nobody.
   */
  readonly assignedToUserId: string | null;
  /**
   * When this parcel's invoice was FIRST printed, or `null` if never. A
   * reprint never moves it — the question is whether it was ever printed,
   * because that is what the pack-bench completion confirm reads.
   */
  readonly invoicePrintedAt: string | null;
  /** The label sibling of `invoicePrintedAt`. Same reading. */
  readonly labelPrintedAt: string | null;
  /** When the packing slip was first fetched for printing (#4369). Optional for hand-built fixtures. */
  readonly slipPrintedAt?: string | null;
  /** The order is a present (#4369): a gift chip and a priceless slip. Optional for fixtures. */
  readonly isGiftOrder?: boolean;
  /**
   * When an operator declared this parcel finished and off the bench, or
   * `null` until that act. A distinct, later instant from `closedAt` — the
   * box can be correctly packed for a while before anyone confirms the label
   * is on it and it has actually left.
   */
  readonly completedAt: string | null;
  readonly lines: readonly BenchParcelLine[];
  /** Notes flagged "Show to packer". Empty is the ordinary case. */
  readonly packerNotes: readonly BenchPackerNote[];
  /**
   * The buyer's checkout note, verbatim and READ ONLY (#3539, D12). `null` for
   * every state with no text to show - none left, the source could not say, or
   * the deployment stores no note text - which the bench deliberately does not
   * tell apart: a packer can only act on words they can read. It is the ORDER's
   * note, so a split order shows it on every parcel.
   */
  readonly buyerNote: string | null;
  /**
   * Whether the order has a buyer note even when its text is not stored (B-12).
   * Always present: the schema defaults an API that omits it to `false`.
   */
  readonly hasBuyerNote: boolean;
  /** When THIS parcel's note was first acknowledged at the bench, or `null`. */
  readonly buyerNoteAcknowledgedAt: string | null;
  /** When OpenLinker last saw the buyer's note change; absent from an API that predates it. */
  readonly buyerNoteAt?: string | null;
  /** Who acknowledged it - a raw OL user id, like `packedByUserId`. */
  readonly buyerNoteAcknowledgedByUserId: string | null;
  /**
   * The acknowledgements of the order's OTHER parcels, for a split order.
   * Context only: each packer acknowledges their own box.
   */
  readonly otherParcelBuyerNoteAcknowledgements: readonly BenchSiblingBuyerNoteAcknowledgement[];
}

/** One sibling parcel's buyer-note acknowledgement (#3539). */
export interface BenchSiblingBuyerNoteAcknowledgement {
  readonly workId: string;
  /** 1-based, the same numbering `parcelIndex` uses. */
  readonly parcelIndex: number;
  readonly acknowledgedAt: string;
  readonly acknowledgedByUserId: string | null;
}

/**
 * What acknowledging one parcel's buyer note answers (#3539).
 *
 * `acknowledged` and `already-acknowledged` are both success: a replay keeps
 * the FIRST packer. `refused` records nothing; `reason` is `no-buyer-note` or
 * `not-claimable-by-viewer` (the ADR-074 lock), or something newer. `parcel`
 * comes back on every outcome.
 */
export interface BenchBuyerNoteAcknowledgementResult {
  readonly outcome: string;
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/**
 * What "Done, I took it out" did (#3961). `taken-out` voided the surplus and
 * re-checked the order; `refused` recorded nothing, with `reason`
 * `not-claimable-by-viewer`, `not-held-for-source-change` (already settled),
 * `no-such-line`, or something newer. `parcel` comes back on every outcome.
 */
export interface BenchSourceChangeTakenOutResult {
  readonly outcome: string;
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/** What one verification did. `parcel` comes back on every outcome, refusals included. */
export interface BenchVerificationResult {
  /** `verified` | `deduplicated` | `refused`, or something newer. */
  readonly outcome: string;
  /** `not-packable` | `parcel-closed` | `no-such-line` | `over-packed`, or `null`. */
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

export interface BenchReopenResult {
  /** `reopened` | `refused`. */
  readonly outcome: string;
  /** `shipped` | `not-closed` | `not-packable` (#3435 review), or `null`. */
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/**
 * What declaring a parcel finished and off the bench answers (pack-bench
 * completion).
 *
 * `parcel` comes back on every outcome, exactly as it does on a verification —
 * a refusal re-renders the box as it now stands rather than leaving a stale
 * one on screen.
 */
export interface BenchCompleteResult {
  /** `completed` | `refused`. */
  readonly outcome: string;
  /**
   * `not-closed` | `already-completed` | `version-conflict` |
   * `not-claimable-by-viewer`, or `null` on `completed`, or something newer.
   */
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/**
 * What taking back a completion answers.
 *
 * The counterpart to `BenchCompleteResult` — a completion used to be a
 * one-way door, and this clears `completedAt` alone. Every scan and the
 * closed box stand; the box is not reopened.
 */
export interface BenchUndoCompletionResult {
  /** `undone` | `refused`. */
  readonly outcome: string;
  /**
   * `not-completed` | `version-conflict` | `not-claimable-by-viewer`, or
   * `null` on `undone`, or something newer.
   */
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/** The paper that goes INSIDE the box. */
export interface BenchInvoice {
  /** `ready` | `link` | `issued-not-printable` | `missing`, or something newer. */
  readonly state: string;
  readonly invoiceId: string | null;
  readonly documentNumber: string | null;
  readonly issuedAt: string | null;
  /** Set when `state` is `link` (#3648): the authority's public verification link. */
  readonly verificationUrl: string | null;
  /** The persisted sales-document block reason, verbatim. Never blocks packing. */
  readonly blockReason: string | null;
  /** The routing half of the same answer. */
  readonly unresolvedReason: string | null;
}

/** The paper that goes ON the box. */
export interface BenchLabel {
  /** `ready` | `unavailable` | `none` | `pending` | `voided`, or something newer. */
  readonly state: string;
  readonly shipmentId: string | null;
  readonly carrier: string | null;
  /** The shipping connection and its platform, for the chip's dot; `null` when not reported. */
  readonly carrierConnectionId?: string | null;
  readonly carrierPlatformType?: string | null;
  readonly trackingNumber: string | null;
  /** The carrier's own short code. A discriminator, not prose. */
  readonly providerCode: string | null;
  /**
   * The carrier's own words — `null` for a caller without `shipments:write`,
   * which is every packer, because the raw rejection text may embed address
   * fragments.
   */
  readonly carrierMessage: string | null;
  /**
   * Whether a reason EXISTS that this caller may not see.
   *
   * Without it the surface cannot tell "the carrier gave no reason" from "the
   * reason is hidden from your role" — and for a packer, who never sees the
   * prose, it would print the first whenever the second is true.
   */
  readonly carrierMessageRedacted: boolean;
  /**
   * The pickup point the label was bought or asked for (#4340), `null` for a door
   * delivery. `method` is the shipment's own (`paczkomat` | `pickup`). Optional
   * because an API older than #4340 does not send it.
   */
  readonly pickupPoint?: { readonly id: string; readonly method: string } | null;
  readonly failedAt: string | null;
  /** `ready` only (#4336): what the label was bought with; `null` for one that predates it. */
  readonly parcel?: {
    readonly template: string | null;
    readonly lengthMm: number | null;
    readonly widthMm: number | null;
    readonly heightMm: number | null;
    readonly weightGrams: number | null;
  } | null;
  /** `pending` only (#4333): `awaiting-purchase` | `purchasing`. */
  readonly phase?: string | null;
  /** `voided` only (#4334): `confirmed` | `in-doubt`. */
  readonly voidState?: string | null;
  /**
   * Size codes the routed carrier accepts (#3655). Optional on the wire: the
   * backend contract (#3654) does not promise a list, so `[]` means "offer a
   * box or a weight only", never "no size can be chosen".
   */
  readonly parcelTemplates?: readonly string[];
}

/**
 * What a registered receipt produced, WITHOUT its content (#3646). `disposition`
 * is the adapter's hint and never evidence that the buyer received anything.
 */
export interface BenchFiscalArtefact {
  /** `document` | `link` | `markup` | `code` | `text`, or something newer. */
  readonly medium: string;
  readonly disposition: string;
  readonly label: string | null;
  readonly contentType: string | null;
}

/**
 * The order's sales document, of either kind and in any status (#3646). One
 * nullable shape for both kinds, exactly as the API sends it.
 */
export interface BenchSalesDocument {
  /** `invoice` | `fiscal-receipt`, or a kind this build does not know. */
  readonly kind: string;
  readonly recordId: string;
  readonly connectionId: string;
  /** Receipts only: which integration registered it, for its presentation slot. */
  readonly platformType: string | null;
  /** On the kind's own axis: `pending` | `issuing` | `issued` | `failed`, or `pending` | `registering` | `registered` | `failed`. */
  readonly status: string;
  /** `rejected` | `in-doubt`, or `null`. A failed record with none means `in-doubt`. */
  readonly failureMode: string | null;
  /** The invoice number, or the receipt number. */
  readonly documentNumber: string | null;
  readonly completedAt: string | null;
  /** Invoices only: issued AND printable. */
  readonly printable: boolean;
  /**
   * Invoices only (#4338): the authority-assigned KSeF number. Optional until the
   * backend sends it; absent reads as "not reported", never as "none".
   */
  readonly clearanceReference?: string | null;
  /**
   * The operator's own name for the connection that issued it, so a bench chip leads with the name the
   * office chose. A packer cannot read the connections list, so the name has to travel here. Absent
   * reads as "not reported" and the chip falls back to the platform name.
   */
  readonly connectionName?: string | null;
  /**
   * Invoices only (#4338): where the authority's clearance stands, as
   * `RegulatoryStatus` spells it. Absent on an API older than #4338.
   */
  readonly regulatoryStatus?: string | null;
  /**
   * Invoices only (#3648): the authority's public link, present when the
   * provider cannot render a document but can point at one a person prints from.
   * Built by the backend - the browser never assembles it.
   */
  readonly verificationUrl: string | null;
  /** Receipts only. `null` = nothing produced yet; `[]` = registered with nothing attached. */
  readonly artefacts: readonly BenchFiscalArtefact[] | null;
}

export interface BenchDocuments {
  readonly workId: string;
  /**
   * @deprecated since #3646 - invoice-only. Read only when {@link document} is
   * absent, i.e. from an API older than #3646.
   */
  readonly invoice: BenchInvoice | null;
  /**
   * The order's sales document. `null` = none of any kind; `undefined` = an API
   * older than #3646 that does not send the slot at all.
   */
  readonly document?: BenchSalesDocument | null;
  /** The kind routing resolved for an order with no document. */
  readonly documentKind: string | null;
  /** Why there is no document. Only ever set when {@link document} is `null`. */
  readonly blockReason: string | null;
  readonly unresolvedReason: string | null;
  /** The priceless packing slip (#4369): `ready` for a gift order. Optional on older fixtures. */
  readonly slip?: { readonly state: string };
  readonly label: BenchLabel;
}

/** A registered receipt's link, from the work-scoped receipt route (#3646). */
export interface BenchReceiptLink {
  readonly url: string;
}

/** One finished box with no label on it. Read by this bench and by dispatch alike. */
export interface BenchUnlabelledParcel {
  readonly workId: string;
  readonly orderReference: string;
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  readonly closedAt: string | null;
  readonly carrier: string | null;
  readonly providerCode: string | null;
}

export interface BenchUnlabelledParcelList {
  readonly parcels: readonly BenchUnlabelledParcel[];
  readonly total: number;
  /** Whether the read hit its cap. Said out loud rather than truncating silently. */
  readonly truncated: boolean;
}

/** What an undo-last-scan answers (#3405, epic #3401). */
export interface BenchUndoResult {
  /** `voided` | `refused`. */
  readonly outcome: string;
  /** `parcel-closed` | `nothing-to-undo`, or `null`. */
  readonly reason: string | null;
  /** Which line's count just went down. `null` on any outcome but `voided`. */
  readonly workLineId: string | null;
  readonly parcel: BenchParcel;
}

/** What claiming this parcel answers (#3412). */
export interface BenchClaimResult {
  /** `claimed` | `refused`. */
  readonly outcome: string;
  /**
   * `held` | `cancelled` | `not-claimable` | `claimed-by-someone-else`, or
   * `null`.
   *
   * `not-claimable` is the standing ADR-074 lock; `claimed-by-someone-else`
   * is a peer winning the race between the read that offered this parcel and
   * the write — a different fact, and the two must read differently. See
   * `parcel.assignedToUserId` for who holds it now.
   */
  readonly reason: string | null;
  readonly parcel: BenchParcel;
}

/** What "take next task" answers (#3412). */
export interface BenchClaimNextResult {
  /**
   * `claimed` | `nothing-to-claim` | `refused`.
   *
   * The last two are different facts and must stay apart on screen:
   * `nothing-to-claim` means the queue was empty, `refused` means a parcel was
   * found and lost — usually to another packer, in the moment between the read
   * and the write, with the rail still showing the row.
   */
  readonly outcome: string;
  readonly parcel: BenchParcel | null;
  /**
   * `held` | `cancelled` | `not-claimable` | `claimed-by-someone-else`.
   * Non-null only on `refused`.
   */
  readonly reason: string | null;
}

/** One OTHER packer who currently has this parcel open (#3406). */
export interface BenchPresenceViewer {
  /**
   * Already masked by the API — "Anna Kowalska" arrives as "A. Kowalska".
   * Never a user id, and never a name this surface assembles itself.
   */
  readonly displayName: string;
}

/**
 * A collision signal (#3406) — advisory only, never a lock.
 *
 * `others` NEVER includes the viewer, and an empty array is the first-class
 * answer "nobody else". A FAILED read is not that answer: it throws, and the
 * surface renders no banner AND no reassurance, because a read that did not
 * happen has no standing to say the box is yours alone.
 */
export interface BenchPresence {
  /** Exactly `others.length > 0`. What the banner's visibility keys on. */
  readonly collision: boolean;
  /** Most recently seen first. */
  readonly others: readonly BenchPresenceViewer[];
}

/** One entry of a parcel's recent-activity log (#3411). */
export interface BenchActivityEntry {
  readonly workLineId: string;
  readonly name: string | null;
  /** `verified` | `undone`. */
  readonly kind: string;
  readonly at: string;
  readonly byUserId: string | null;
  /** `step-ticked` only (#4352): the text of the step that was ticked. */
  readonly detail?: string | null;
}

/** One row of the "Packed today" tab (#3413). */
export interface BenchPackedTodayRow {
  readonly workId: string;
  readonly orderReference: string;
  readonly buyerName: string | null;
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  readonly closedAt: string;
  readonly packedByUserId: string | null;
  /** The calling user packed it (#4372). */
  readonly mine?: boolean;
}

export interface BenchPackedTodayList {
  readonly works: readonly BenchPackedTodayRow[];
  readonly total: number;
}

/** The bench metric row (#3413). */
export interface BenchMetrics {
  readonly packedToday: number;
  readonly packedYesterday: number;
  readonly toPackAllBenches: number;
  /** Parcels the calling user packed today (#4372). */
  readonly packedTodayByViewer?: number;
}

// ── Change size (#3655, backend #3654) ──────────────────────────────────────
// Wire units are mm and grams. The UI speaks cm and kg and converts in
// `lib/bench-label-replace.ts` - nowhere else.

/** Parcel data ONLY. There is deliberately no address, recipient or carrier member. */
export type BenchLabelReplaceInput =
  | { readonly template: string }
  | {
      readonly lengthMm: number;
      readonly widthMm: number;
      readonly heightMm: number;
      readonly weightGrams: number;
    }
  | { readonly weightGrams: number };

/**
 * Whether the old label is KNOWN to be void (#3654's `voidState`).
 * `in-doubt` - the cancel failed at the carrier boundary, so it may or may not
 * be void; nothing was re-bought. Either way the old label must not be used.
 */
export type BenchLabelVoidState = 'confirmed' | 'in-doubt';

/**
 * `replaced` - a new label was bought.
 * `refused` - nothing changed; `reason` is a refusal code (see the dialog's
 *   `REFUSAL_COPY`) or an unrecognised value from a newer API.
 * `cancelled-not-replaced` - the old label is void (or, `in-doubt`, may be) and
 *   no new one exists.
 */
export interface BenchLabelReplaceResult {
  readonly outcome: 'replaced' | 'refused' | 'cancelled-not-replaced';
  readonly reason: string | null;
  /** `null` on a refusal, where nothing was cancelled. */
  readonly voidState: BenchLabelVoidState | null;
  /** The configured size bought with when only the weight was corrected; else `null`. */
  readonly keptTemplate: string | null;
}

/** See `BenchParcel.sourceChange` (#3961). */
export interface BenchParcelSourceChange {
  readonly takeOut: ReadonlyArray<{ readonly workLineId: string; readonly units: number }>;
}
