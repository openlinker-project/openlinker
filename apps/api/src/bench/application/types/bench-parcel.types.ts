/**
 * Pack-bench parcel view types (#2418, `W3b-5`, spec §§ 2.4–2.6)
 *
 * One box: what must go in it, how far it has got, what paper belongs with it,
 * and — when it must not be packed at all — why.
 *
 * ## This is the replacement for reading the order through `/orders`
 *
 * #2413 closed `OrdersController` to `packer` because `orderSnapshot` carries
 * the buyer's name, email and BOTH un-redacted addresses under the default
 * `OL_STORE_PII=true` — a superset of the customer register it had just closed.
 * The bench still has to know what goes in the box, so it reaches the parcel
 * **through the work**, and this is that projection.
 *
 * It is an explicit ALLOWLIST, field by field, never a spread. The list below IS
 * the surface, and it is also the proof for story D4: an interruption fires when
 * this projection changes.
 *
 * `buyerName` is the one buyer-PII field, and it is #2416's already-decided
 * disclosure: it is the name about to go on the label the same session is
 * allowed to print. There is still no address, no email and no phone —
 * #2413's PII-minimization reasoning stands for those three.
 *
 * ## `totalAmount`/`currency`/`carrierName`/`dispatchByAt` (#3409, epic #3401)
 *
 * #2413's original docblock cited "no total, no price" as proof for D4's
 * guarantee. That exclusion is REVERSED here, by explicit product decision:
 * the mockup's order-head shows the total, carrier and ship-by deadline as
 * fielded values, and the epic's own audit concluded these are real
 * operator requirements rather than PII to withhold. D4's guarantee is
 * unaffected — it was never about these four fields specifically, it is
 * about the projection being an allowlist AT ALL, so a field this list does
 * not name still cannot silently start leaking (an address edit, for
 * instance, still cannot fire an interruption — it still is not
 * expressible). `totalAmount`/`currency` come straight off `OrderRecord`'s
 * own indexed columns (#1985's read model), never the jsonb snapshot;
 * `carrierName` reads `OrderRecord.sourceDeliveryMethodName` (#1792, already
 * a typed getter — source-dependent and `null` when the source reports
 * none); `dispatchByAt` mirrors the identical field already on
 * `BenchWorkView`.
 *
 * @module apps/api/src/bench/application/types
 */
import {
  FulfillmentCompletionRefusalValues,
  FulfillmentCompletionUndoRefusalValues,
  type ParcelReopenRefusal,
  type ParcelUndoRefusal,
  ParcelVerificationRefusalValues,
} from '@openlinker/core/fulfillment';
import type { BenchChannelView } from './bench-channel.types';
import type { FulfillmentProcessorKind } from '@openlinker/core/mappings';
import type { HoldReason } from '@openlinker/core/order-lifecycle';
import type { PackAfterDone, PackDoneCheck, PackShelf } from '@openlinker/oms';
import type {
  FiscalArtefactSummary,
  FiscalRegistrationFailureMode,
  FiscalRegistrationStatus,
} from '@openlinker/core/fiscalization';
import type {
  InvoiceFailureMode,
  InvoiceStatus,
  RegulatoryStatus,
} from '@openlinker/core/invoicing';
import type {
  SalesDocumentGateBlockReason,
  SalesDocumentKind,
  SalesDocumentUnresolvedReason,
} from '@openlinker/core/sales-documents';

/**
 * Why this parcel must not be packed (story D2).
 *
 * Derived from `deriveBenchWorkState` — the SAME rule the work list colours a
 * row with, so the two can never disagree. `null` means the parcel may be
 * packed; it says nothing about whether the goods are on the shelf.
 *
 * `'not-at-this-bench'` is deliberately absent: a work that is not this bench's
 * at all answers **404**, because a packer has no business reading another
 * executor's parcel contents in order to be told they may not pack them.
 */
export const BenchParcelRefusalValues = ['held', 'cancelled'] as const;
export type BenchParcelRefusal = (typeof BenchParcelRefusalValues)[number];

/** One line of the box, and how much of it is verified in. */
export interface BenchParcelLineView {
  readonly workLineId: string;
  /**
   * The packing steps from the product card (#4371), variant overriding product, each
   * with whether somebody ticked it at THIS parcel. Empty when the product has none.
   */
  readonly packingSteps: readonly { readonly index: number; readonly text: string; readonly tickedAt: string | null }[];
  /**
   * The bundle this line is a component of (#3624): the commercial line id and
   * the name the buyer saw. `null` for an ordinary line. Components of one
   * bundle share `lineId`, which is how the surface groups them under a
   * "Bundle X of Y" header and refuses to treat the bundle as done while one is
   * missing - the parcel's close rule already counts every component line.
   */
  readonly bundle: {
    readonly lineId: string;
    readonly name: string | null;
    /** This component is the free gift of the set (#3934). Read from the frozen expansion. */
    readonly giftSlot: boolean;
  } | null;
  /**
   * The line is itself a gift (#3935): a promotion's, the channel's or an
   * operator's. Marks the line for the packer; carries no price or cost.
   */
  readonly gift: boolean;
  readonly productVariantId: string;
  /**
   * What a packer reads on the shelf label — the PRODUCT's name.
   *
   * `null` where the variant or its product is not in OpenLinker's catalogue,
   * which is an honest answer rather than a placeholder: the surface shows the
   * codes instead, and a packer can still match the box.
   */
  readonly name: string | null;
  readonly sku: string | null;
  /** The two barcodes the catalogue holds. Either may be `null`. */
  readonly ean: string | null;
  readonly gtin: string | null;
  /**
   * Units this line still requires — `totalQuantity − cancelledQuantity`,
   * the one definition, shared with the work list's `unitsToVerify` and with the
   * close predicate.
   */
  readonly requiredQuantity: number;
  /** Units verified into the box. Never greater than `requiredQuantity`. */
  readonly verifiedQuantity: number;
  /**
   * The parent PRODUCT's first image (#3410, epic #3401). `ProductVariant`
   * carries no image field of its own — a simple product's variant renders
   * its parent's picture, and no per-variant image is invented for a
   * multi-variant one either. `null` when the product has none, or is not
   * in the catalogue.
   */
  readonly imageUrl: string | null;
  /**
   * The variant's own distinguishing attributes (colour, size, …), verbatim
   * from `ProductVariant.attributes` (#3410). `null` for a simple product's
   * synthetic variant, which carries none.
   */
  readonly attributes: Record<string, string> | null;
  /**
   * Operator-authored bin/shelf code (#3402/#3410) — first non-null across
   * the variant's live inventory positions. `null` when nothing was ever
   * recorded, never a placeholder.
   */
  readonly binCode: string | null;
  /**
   * Physical master data (#3403/#3410) — display-only, never captured here.
   * `null` on any field means "not recorded", not zero.
   */
  readonly weightGrams: number | null;
  readonly lengthMm: number | null;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
}

/** The pack policy as a packer's bench reads it (#4394). */
export interface BenchPackingPolicyView {
  readonly doneCheck: PackDoneCheck;
  readonly afterDone: PackAfterDone;
  readonly shelf: PackShelf;
  /** `autoDispatch.enabled` of the holder connection: labels are bought at acceptance. */
  readonly labelAtAcceptance: boolean;
}

/**
 * Who ships this box, as the order's delivery method is routed (#3958).
 *
 * The label card needs it to say WHICH of four situations a box is in: the
 * label exists, OpenLinker will buy one, the shop ships it, or nobody chose.
 * Without it a box with no shipment rendered nothing, and a branch-1 shipment
 * the marketplace reported (no label of OpenLinker's) read as "the carrier
 * would not give us a label", blaming a carrier nobody asked.
 *
 * Resolved through the SAME `IFulfillmentRoutingService.resolve` the
 * auto-dispatch handler uses, from the order's source connection and delivery
 * method, so the bench and the job that buys the label cannot disagree about
 * the route.
 *
 * Deliberately no connection id: a packer has no edit action and cannot read
 * `GET /connections`, so an id would be a handle to nothing. A connection's
 * NAME is operator-authored ("InPost", "My shop") and carries no buyer data.
 */
export interface BenchParcelRouteView {
  readonly processorKind: FulfillmentProcessorKind;
  /**
   * The routed connection's operator-given name. `null` for the default
   * route, which names no connection, and when the connection could not be
   * read.
   */
  readonly processorName: string | null;
  /**
   * `true` when an operator saved a rule for this delivery method; `false` for
   * the `omp_fulfilled` fallback. This is what separates "the shop ships it"
   * (a choice) from "nobody has chosen" (an unfinished setup).
   */
  readonly fromRule: boolean;
  /**
   * `false` when the rule names a connection that is no longer active. A
   * route that buys a label through a switched-off carrier buys nothing, and
   * promising a label on close there would be false.
   */
  readonly processorAvailable: boolean;
  /** The source's own delivery-method label, as `carrierName` carries it. */
  readonly methodLabel: string | null;
}

/** One parcel at the bench. */
export interface BenchParcelView {
  readonly workId: string;
  /** The optimistic token. Required on a reopen; a stale one is refused. */
  readonly version: number;
  /** The internal order id, so staff can open the order from the bench (#4340). */
  readonly orderId: string;
  readonly orderReference: string;
  readonly buyerName: string | null;
  /**
   * Which parcel of the order this is, and how many there are (story D3).
   *
   * Always rendered, never suppressed for a single-parcel order: the surface
   * must be explicit about which box this is rather than letting a packer read
   * one parcel's contents as the whole order.
   */
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  /**
   * The order's total, as `OrderRecord.totalAmount` holds it — the source's
   * OWN currency, never the reporting-currency stamp (#2124, ADR-040), which
   * would answer a different question ("how much in the deployment's
   * reporting currency") than the one the mockup's order-head asks ("what
   * did this buyer pay"). `null` mirrors the column: not yet known, or the
   * order predates the field.
   */
  readonly totalAmount: number | null;
  readonly currency: string | null;
  /**
   * The source's own delivery-method label (#1792), `null` when the source
   * reports none. Not every source reports a carrier name.
   */
  readonly carrierName: string | null;
  /**
   * The resolved route for this box (#3958), or `null` when it could not be
   * resolved (no order record, or the routing read failed). `null` is not
   * "the shop ships it": the label card then falls back to what the shipment
   * alone says, rather than stating a route nobody read.
   */
  readonly route: BenchParcelRouteView | null;
  /** The sales channel the order came from (#4367); `null` when its connection is gone. */
  readonly channel: BenchChannelView | null;
  /**
   * What each connection answered to "this order shipped" (#4383), the source channel first. Empty
   * until something was relayed. Never carries the platform's error text: a packer cannot act on it.
   */
  readonly channels: readonly BenchShippingNoticeEntryView[];
  /** The order is a present (#4368): a gift chip and a priceless slip. */
  readonly isGiftOrder: boolean;
  /**
   * The company's packing rules for this box's OMS connection (#4394, ADR-045
   * amendment). The values only, plus whether a label is bought when the order
   * is accepted; never a connection id or any autoDispatch size, weight or box.
   * The defaults (with `labelAtAcceptance: false`) when the connection could not
   * be read, so a packer's parcel never goes blank over a policy.
   */
  readonly packingPolicy: BenchPackingPolicyView;
  /** The order's dispatch deadline, mirroring the same field on `BenchWorkView`. */
  readonly dispatchByAt: string | null;
  /** `null` when the parcel may be packed. See `BenchParcelRefusal`. */
  readonly refusal: BenchParcelRefusal | null;
  /** Why it is held, when it is held. `null` otherwise. */
  readonly holdReason: HoldReason | null;
  /**
   * Set only while the box is held because the order source lowered a line
   * after packing started (#3961). `takeOut` names, per line, how many units are
   * in the box beyond what the order now asks for - what the packer must take
   * back out. Empty when the hold is for another reason in that change (an added
   * unit, a closed box). `null` for every other parcel.
   */
  readonly sourceChange: BenchParcelSourceChangeView | null;
  /** When the last verification shut the box (D18), or `null` while it is open. */
  readonly closedAt: string | null;
  /** The last verifier (D13). `null` while the box is open. */
  readonly packedByUserId: string | null;
  /** The packer's display name (#4372), same source as the user chip; `null` when unknown. */
  readonly packedByName: string | null;
  /**
   * When this parcel's invoice was FIRST printed (pack-bench completion), or `null` if never.
   * A reprint never moves it — see `FulfillmentWorkView.invoicePrintedAt`.
   */
  readonly invoicePrintedAt: string | null;
  /**
   * Who this parcel is assigned to, or `null` for the unassigned pool (#3415).
   *
   * A RAW user id, matching `packedByUserId` and `completedByUserId` on this
   * same view - masking is `bench-presence`'s own concern, and that is about
   * live viewers rather than about attribution. Carried so a packer who loses
   * a claim race can be shown who actually holds it now, rather than a
   * refusal that names nobody.
   */
  readonly assignedToUserId: string | null;

  /** The label sibling of `invoicePrintedAt` (pack-bench completion). Same reading. */
  readonly labelPrintedAt: string | null;
  /** When the packing slip was first fetched for printing (#4369), or `null`. */
  readonly slipPrintedAt: string | null;
  /**
   * When an operator declared this parcel finished and off the bench
   * (pack-bench completion), or `null` until that act — a distinct, later completion instant
   * from `closedAt`. See `POST :workId/completion`.
   */
  readonly completedAt: string | null;
  readonly lines: readonly BenchParcelLineView[];
  /**
   * Internal notes flagged "Show to packer" (D12, #3531) — read only, in
   * creation order. Never a note's raw `showToPacker: false` sibling, and
   * never a tag: decision D12 limits the packer projection to exactly this
   * field plus the buyer note (#3509, not yet shipped). An empty array means
   * no flagged note exists for this order, which is the ordinary case.
   */
  readonly packerNotes: readonly BenchPackerNoteView[];
  /**
   * The buyer's checkout note, verbatim (#3538, D12) - READ ONLY, and a
   * deliberate new disclosure to the packer role: packers act on "no receipt in
   * the box" style instructions. `null` for every state with no text to show:
   * the buyer left none, the source could not say, or the deployment runs with
   * `OL_STORE_PII=false` and stores no note text. The bench does not tell those
   * apart - a packer can only act on words they can read.
   *
   * It is the ORDER's note, so it shows on every parcel of a split order.
   */
  readonly buyerNote: string | null;
  /**
   * When OpenLinker last saw the buyer's note change (`order_records.buyerNoteChangedAt`), or `null`.
   * The time the note reached OpenLinker, not the instant the buyer typed it, which no source reports.
   */
  readonly buyerNoteAt: string | null;
  /**
   * Whether the order has a buyer note at all, independent of whether its text
   * is stored (B-12). Not PII: it lets the bench say a note exists when
   * `OL_STORE_PII=false` leaves `buyerNote` null, and still offer the reading.
   */
  readonly hasBuyerNote: boolean;
  /**
   * When THIS parcel's buyer note was first acknowledged at the bench, or
   * `null` (#3538). Per parcel: a split order's second parcel is acknowledged
   * separately. Never blocks scanning and is not a parcel close (ADR-071).
   */
  readonly buyerNoteAcknowledgedAt: string | null;
  /** Who acknowledged it - a raw user id, like `packedByUserId`. */
  readonly buyerNoteAcknowledgedByUserId: string | null;
  /**
   * The acknowledgements of the order's OTHER parcels (#3538), for the `multi`
   * state: a packer opening parcel 2 can see parcel 1's note was already read.
   * Only acknowledged siblings appear; this parcel is never in the list.
   */
  readonly otherParcelBuyerNoteAcknowledgements: readonly BenchSiblingBuyerNoteAcknowledgementView[];
}

/** One sibling parcel's buyer-note acknowledgement (#3538). */
export interface BenchSiblingBuyerNoteAcknowledgementView {
  readonly workId: string;
  /** 1-based, in the same order `parcelIndex` uses. */
  readonly parcelIndex: number;
  readonly acknowledgedAt: string;
  readonly acknowledgedByUserId: string | null;
}

/** One note flagged "Show to packer" (D12) — text, author, time, nothing else. */
export interface BenchPackerNoteView {
  readonly id: string;
  readonly body: string;
  readonly authorUsername: string;
  readonly createdAt: string;
}

/**
 * Why a SCAN was refused (#3415).
 *
 * A WIDER union than core's own `ParcelVerificationRefusalValues`, the same
 * shape and for the same reason as `BenchCompletionRefusalValues` below:
 * `'not-claimable-by-viewer'` is the ADR-074 pre-assignment lock, which
 * depends on WHO is scanning, and core's verification service never learns a
 * viewer id.
 *
 * It exists because the lock used to be reported as `'not-packable'`, the
 * reason a HELD or CANCELLED parcel gets - so a packer whose supervisor locked
 * the box mid-pack was told *"this box must not be packed - take it back to
 * the trolley"*. That box is perfectly fine; it simply is not theirs any more,
 * and sending a good parcel back to the trolley is an operational error rather
 * than a wording one.
 */
export const BenchVerificationRefusalValues = [
  ...ParcelVerificationRefusalValues,
  'not-claimable-by-viewer',
  // #4371: a line still has packing steps nobody ticked.
  'steps-pending',
] as const;

export type BenchVerificationRefusal = (typeof BenchVerificationRefusalValues)[number];

/** What a verification answers — the outcome, and the parcel as it now stands. */
export interface BenchVerificationResultView {
  readonly outcome: 'verified' | 'deduplicated' | 'refused';
  /** `null` on anything but a refusal. */
  readonly reason: BenchVerificationRefusal | null;
  /**
   * The whole parcel, re-projected.
   *
   * Returned on every outcome INCLUDING a refusal, so a surface that refused a
   * scan is still holding the truth rather than a stale view it must re-fetch —
   * and so a refusal can never leave the counters looking as though something
   * changed.
   */
  readonly parcel: BenchParcelView;
}

/** What a reopen answers. */
export interface BenchReopenResultView {
  readonly outcome: 'reopened' | 'refused';
  readonly reason: ParcelReopenRefusal | null;
  readonly parcel: BenchParcelView;
}

/**
 * What an undo-last-scan answers (#3405).
 *
 * `workLineId` is `null` except on `outcome: 'voided'` — carried so the FE can
 * highlight which line's count just went down without re-diffing the whole
 * projected parcel against its previous view.
 */
export interface BenchUndoResultView {
  readonly outcome: 'voided' | 'refused';
  readonly reason: ParcelUndoRefusal | null;
  readonly workLineId: string | null;
  readonly parcel: BenchParcelView;
}

/**
 * The invoice, in the three states a packer can be in (story F2).
 *
 * `missing` never blocks packing (D17). A tax-rate gap is an office problem the
 * packer cannot fix; refusing to pack piles boxes at a bench while somebody
 * hunts for an admin, and the order still needs shipping.
 */
/**
 * What the bench can do with an issued invoice (#3648): print a rendering of it,
 * point at the authority's public link, or neither. Internal to the read.
 */
export interface InvoicePrintability {
  readonly printable: boolean;
  readonly verificationUrl: string | null;
}

export type BenchInvoiceView =
  | {
      /** Issued AND the provider can produce something printable. */
      readonly state: 'ready';
      readonly invoiceId: string;
      readonly documentNumber: string | null;
      readonly issuedAt: string | null;
    }
  | {
      /**
       * Issued, nothing to render, but the authority gives the document a public
       * link to open and print from (#3648 - KSeF's KOD I). A distinct state, not
       * `ready`: the press route has no bytes to stream for it.
       */
      readonly state: 'link';
      readonly verificationUrl: string;
      readonly invoiceId: string;
      readonly documentNumber: string | null;
      readonly issuedAt: string | null;
    }
  | {
      /**
       * Issued, but nothing this bench can put in a box.
       *
       * A real and separate state rather than a nicety: the machine-readable
       * source document is XML, and telling a packer "ready to print" and then
       * answering 409 when they press it is precisely the silent failure F2
       * exists to prevent.
       */
      readonly state: 'issued-not-printable';
      readonly invoiceId: string;
      readonly documentNumber: string | null;
      readonly issuedAt: string | null;
    }
  | {
      readonly state: 'missing';
      /**
       * #2100's existing vocabulary, reused rather than restated. `null` when
       * nothing recorded a reason — which is itself an answer the surface says
       * plainly instead of inventing one.
       */
      readonly blockReason: SalesDocumentGateBlockReason | null;
      readonly unresolvedReason: SalesDocumentUnresolvedReason | null;
    };

/**
 * The pickup point a label was bought (or asked) for (#4340). The card names it
 * the way the order page does, and a refusal coded against the point
 * (`target_point`) can say which point the carrier did not accept. `null` for a
 * door delivery.
 */
export interface BenchLabelPickupPoint {
  readonly id: string;
  /** The shipment's own method (`paczkomat` | `pickup`), which decides the word for the point. */
  readonly method: string;
}

/** The label (stories F3, F4). */
export type BenchLabelView =
  | {
      readonly state: 'ready';
      readonly shipmentId: string;
      readonly carrier: string | null;
      /** The carrier connection and its platform, for the chip's dot; `null` when unreadable. */
      readonly carrierConnectionId?: string | null;
      readonly carrierPlatformType?: string | null;
      readonly trackingNumber: string | null;
      /** What the label was bought with (#4336); `null` for one that predates the columns. */
      readonly parcel: {
        readonly template: string | null;
        readonly lengthMm: number | null;
        readonly widthMm: number | null;
        readonly heightMm: number | null;
        readonly weightGrams: number | null;
      } | null;
      /** The sizes the routed carrier accepts; `[]` for a courier. */
      readonly parcelTemplates: readonly string[];
      readonly pickupPoint?: BenchLabelPickupPoint | null;
    }
  | {
      /** Packed and unlabelled — the state Surface F exists for. */
      readonly state: 'unavailable';
      readonly shipmentId: string;
      readonly carrier: string | null;
      /** The carrier connection and its platform, for the chip's dot; `null` when unreadable. */
      readonly carrierConnectionId?: string | null;
      readonly carrierPlatformType?: string | null;
      /**
       * The carrier's own short discriminator. NOT redacted, because it is a
       * code rather than prose — the distinction `ShipmentResponseDto` already
       * draws.
       */
      readonly providerCode: string | null;
      /**
       * The carrier's own words, or `null` for a caller that may not see them.
       *
       * Gated on `shipments:write` exactly as `ShipmentResponseDto` gates it:
       * the raw rejection text may embed address fragments, and a `packer` holds
       * no permissions at all. A second, ungated path to a field the tree
       * redacts would undo that decision for the narrowest role in the system.
       */
      readonly carrierMessage: string | null;
      /**
       * Whether a reason exists that this caller may not see.
       *
       * Without it the surface cannot tell *"the carrier gave no reason"* from
       * *"the reason is hidden from your role"*, and a `packer` — who never sees
       * the prose — would be shown the first sentence whenever the second is
       * true. That is the surface stating something false, which costs more than
       * the one boolean it takes to avoid.
       */
      readonly carrierMessageRedacted: boolean;
      readonly pickupPoint?: BenchLabelPickupPoint | null;
      readonly failedAt: string | null;
    }
  | {
      /** No shipment for this parcel yet — the ordinary state before dispatch. */
      readonly state: 'none';
    }
  | {
      /**
       * The label has not arrived yet (#4333): auto-dispatch will buy it
       * (`awaiting-purchase`) or is buying it now (`purchasing`). Neither is a
       * refusal, so neither is `unavailable`.
       */
      readonly state: 'pending';
      readonly phase: 'awaiting-purchase' | 'purchasing';
      readonly carrier: string | null;
      /** The carrier connection and its platform, for the chip's dot; `null` when unreadable. */
      readonly carrierConnectionId?: string | null;
      readonly carrierPlatformType?: string | null;
      readonly pickupPoint?: BenchLabelPickupPoint | null;
    }
  | {
      /**
       * The newest label was cancelled and nothing replaced it (#4334).
       * `in-doubt` means the carrier did not confirm the void, so the old label
       * may still be live: it must not be stuck on a parcel either way.
       */
      readonly state: 'voided';
      readonly voidState: 'confirmed' | 'in-doubt';
      readonly shipmentId: string;
      readonly trackingNumber: string | null;
    };

/**
 * There is deliberately no `retryable` flag on the `unavailable` arm.
 *
 * The first draft carried one, and it could only ever be `false`: `ready` is
 * decided by a shipment HAVING a `providerShipmentId`, so the `unavailable` arm
 * is reached only when none does — and a "re-fetch the label" affordance needs
 * exactly the label that classification has already routed elsewhere. A control
 * the backend cannot serve is dead code that type-checks, which is the shape
 * this programme has removed twice.
 *
 * What remains is honest and covers the real cases: a label that exists is
 * `ready` and its Print control re-fetches every time it is pressed, so a
 * transient fetch failure is retried by pressing it again; and a label that was
 * never produced is `unavailable`, which the bench cannot fix, because buying one
 * needs a recipient and operator-typed parcel dimensions — precisely the data
 * this surface is shaped not to hold. Dispatch owns that, and the surface says
 * so.
 */

/**
 * The order's sales document, whichever kind it is, on the status axis that
 * belongs to that kind (#3646).
 *
 * Read from the per-order sales-document projection (ADR-065), so the bench,
 * the `/orders` row and the order panel name the SAME document. Every status is
 * carried, not only the finished ones: a document still being made, or one that
 * failed, is a different fact from "no document", and reporting it as missing
 * told the packer something false.
 */
export type BenchSalesDocumentView =
  | {
      readonly kind: 'invoice';
      readonly recordId: string;
      readonly connectionId: string;
      /** The issuing integration (`InvoiceRecord.providerType`), for its presentation. */
      readonly platformType: string | null;
      /** The connection's own name; `null` when it could not be read. */
      readonly connectionName: string | null;
      readonly status: InvoiceStatus;
      /**
       * `null` unless `failed`. An ABSENT mode on a failed row means the same as
       * `in-doubt`: OpenLinker does not know whether a document exists.
       */
      readonly failureMode: InvoiceFailureMode | null;
      readonly documentNumber: string | null;
      /**
       * The authority-assigned number (KSeF number); `null` until the authority
       * assigns one. Not personal data: a document identifier, safe on every role.
       */
      readonly clearanceReference: string | null;
      /** Where the authority's clearance stands (#4338). */
      readonly regulatoryStatus: RegulatoryStatus;
      readonly completedAt: string | null;
      /**
       * Issued AND the provider can render something to put in the box - the
       * same test the invoice print route applies, so "print" is never offered
       * and then refused.
       */
      readonly printable: boolean;
      /**
       * The authority's public verification link when the provider cannot render
       * but can link (#3648); `null` otherwise. Neutral URL - never built here.
       */
      readonly verificationUrl: string | null;
    }
  | {
      readonly kind: 'fiscal-receipt';
      readonly recordId: string;
      readonly connectionId: string;
      /**
       * The registering connection's `platformType`, so the frontend can pick a
       * per-integration presentation. A packer cannot read `GET /connections`.
       * `null` when the connection could not be resolved (disabled or gone) -
       * the surface then falls back to its neutral default.
       */
      readonly platformType: string | null;
      /** The connection's own name; `null` when it could not be read. */
      readonly connectionName: string | null;
      readonly status: FiscalRegistrationStatus;
      readonly failureMode: FiscalRegistrationFailureMode | null;
      /** The number the receipt bears; `null` until one is assigned. */
      readonly documentReference: string | null;
      readonly completedAt: string | null;
      /**
       * Payload-free summaries (ADR-042 #2523). `null` = nothing produced yet;
       * `[]` = registered and produced nothing. Never evidence of delivery.
       */
      readonly artefacts: readonly FiscalArtefactSummary[] | null;
    };

/**
 * Why the order has no sales document, present ONLY when it has none (#3646).
 *
 * The persisted block reason is left over from before a document existed as
 * soon as one does, so it is reported here and nowhere else - never beside a
 * document it would contradict.
 */
export interface BenchNoSalesDocumentView {
  /** The kind routing resolved for the order; `null` when routing has not decided. */
  readonly documentKind: SalesDocumentKind | null;
  readonly blockReason: SalesDocumentGateBlockReason | null;
  readonly unresolvedReason: SalesDocumentUnresolvedReason | null;
}

/** One connection's answer to a shipping notice, as the bench shows it (#4383). */
export interface BenchShippingNoticeEntryView {
  readonly connectionId: string;
  readonly role: 'source' | 'mirror';
  /** `pending | ok | rejected | retry | unsupported`, or a state a newer build invented. */
  readonly state: string;
  readonly at: string;
}

/** What goes INSIDE the box, and what goes ON it. */
export interface BenchDocumentsView {
  readonly workId: string;
  /**
   * @deprecated since #3646 - invoice-only, and reports every non-issued state as
   * `missing`. Kept unchanged so a frontend built before `document` still
   * renders; read {@link document} / {@link noDocument} instead.
   */
  readonly invoice: BenchInvoiceView;
  /** The order's sales document, or `null` when it has none of any kind. */
  readonly document: BenchSalesDocumentView | null;
  /** Present exactly when {@link document} is `null`. */
  readonly noDocument: BenchNoSalesDocumentView | null;
  readonly label: BenchLabelView;
  /**
   * The priceless packing slip (#4369): `ready` for a gift order, `none` otherwise. A slip
   * is OpenLinker's own sheet, so unlike the label there is no provider state to report.
   */
  readonly slip: { readonly state: 'ready' | 'none' };
}

/**
 * One entry of a parcel's recent-activity log (#3411, epic #3401) — the
 * verification ledger, projected with the line's product name so the
 * surface can render e.g. "Linen tea towel — verified, 2 of 2" the way the
 * mockup does, rather than a bare id.
 */
export interface BenchActivityEntryView {
  readonly workLineId: string;
  /** `null` when the line's variant is not in the catalogue — matches `BenchParcelLineView.name`. */
  readonly name: string | null;
  /** `'verified'` while active, `'undone'` once voided — see `ParcelVerificationEvent.voidedAt`. */
  readonly kind: 'verified' | 'undone' | 'step-ticked';
  /** The instant of the event THIS ENTRY reports — `voidedAt` for `'undone'`, `verifiedAt` otherwise. */
  readonly at: string;
  readonly byUserId: string | null;
  /** `step-ticked` only (#4371): the text of the step that was ticked. */
  readonly detail?: string | null;
}

/**
 * Why a self-claim was refused (#3412, epic #3401).
 *
 * ## `'not-claimable'` and `'not-claimable-by-viewer'` name ONE state on
 * purpose, and this is the one place that says why (#3438 review)
 *
 * Both come from `isClaimableByViewer` — the ADR-074 lock. `claimParcel`
 * refuses with the first; `verifyUnit`, `reopenParcel` and `undoLastScan`
 * refuse with the second. Two names for one condition is normally a smell, so
 * the argument has to be somewhere, and this is it rather than a sentence on
 * each.
 *
 * They are kept apart because the ACT differs and the packer's next step
 * differs with it:
 *
 *   - refusing a CLAIM means *you cannot take this one* — the remedy is to
 *     take a different parcel, and the copy says so
 *     (`benchWorkCopy.tabs.takeNextLocked`: "That one is already assigned to
 *     someone. Try a different one.");
 *   - refusing an ACT on a parcel already open means *this box is not yours
 *     to work* — the remedy is to put it down, and the copy says that instead
 *     (`benchParcelCopy…notYours` / `…refusedLocked`).
 *
 * Collapsing them would make one of those two sentences wrong for the
 * situation it appeared in, and "try a different one" told to a packer
 * standing over an open box is the worse direction of the two.
 *
 * `bench-parcel-presentation.test.ts` asserts the two sentences stay
 * DISTINGUISHABLE, so a later tidy that routes both to one string fails
 * rather than quietly undoing this.
 */
export const BenchClaimRefusalValues = [
  'held',
  'cancelled',
  'not-claimable',
  /**
   * A peer claimed this parcel between the read that offered it and the write
   * (#3415). NOT `'not-claimable'`: that is the ADR-074 lock, a standing fact
   * about who this parcel is for, whereas this one is a race a packer can
   * simply lose and retry past. Telling them "this is not yours" about a
   * parcel that was theirs to take a moment ago sends them to a supervisor
   * for nothing.
   */
  'claimed-by-someone-else',
] as const;
export type BenchClaimRefusal = (typeof BenchClaimRefusalValues)[number];

/**
 * Why acknowledging the buyer note was refused (#3538). `'not-claimable-by-viewer'`
 * is the same ADR-074 lock every other bench write checks; `'no-buyer-note'`
 * means there is nothing on this order to acknowledge.
 */
export const BenchBuyerNoteAcknowledgementRefusalValues = [
  'not-claimable-by-viewer',
  'no-buyer-note',
  /**
   * The parcel's work was cancelled (N-41): nobody packs it, so signing off its
   * note would record a read for a box that will never ship. A CLOSED work is
   * still allowed - a packer may acknowledge after finishing.
   */
  'work-cancelled',
] as const;

export type BenchBuyerNoteAcknowledgementRefusal =
  (typeof BenchBuyerNoteAcknowledgementRefusalValues)[number];

/** What acknowledging one parcel's buyer note answers (#3538). */
export interface BenchBuyerNoteAcknowledgementResultView {
  /** `already-acknowledged` is an ordinary replay, never an error. */
  readonly outcome: 'acknowledged' | 'already-acknowledged' | 'refused';
  readonly reason: BenchBuyerNoteAcknowledgementRefusal | null;
  readonly parcel: BenchParcelView;
}

/**
 * Why "Done, I took it out" (#3961) recorded nothing. `not-held-for-source-change`
 * covers a box whose shop-change hold was already settled - typically a second
 * tap, or the office deciding first - so the packer reads the box as it stands.
 */
export const BenchSourceChangeTakenOutRefusalValues = [
  'not-claimable-by-viewer',
  'not-held-for-source-change',
  'no-such-line',
] as const;

export type BenchSourceChangeTakenOutRefusal = (typeof BenchSourceChangeTakenOutRefusalValues)[number];

/** What confirming the extra units are out of the box answers (#3961). */
export interface BenchSourceChangeTakenOutResultView {
  readonly outcome: 'taken-out' | 'refused';
  readonly reason: BenchSourceChangeTakenOutRefusal | null;
  readonly parcel: BenchParcelView;
}

/** What claiming ONE chosen parcel answers (#3412). */
export interface BenchClaimResultView {
  readonly outcome: 'claimed' | 'refused';
  readonly reason: BenchClaimRefusal | null;
  readonly parcel: BenchParcelView;
}

/**
 * Why a completion was refused (pack-bench completion).
 *
 * A WIDER union than core's own `FulfillmentCompletionRefusalValues`, the
 * `BenchClaimRefusalValues` shape: `'not-claimable-by-viewer'` is the ADR-074
 * pre-assignment lock, checked here rather than in core because it depends
 * on WHO is asking — core's verification service never learns a viewer id.
 */
export const BenchCompletionRefusalValues = [
  ...FulfillmentCompletionRefusalValues,
  'not-claimable-by-viewer',
] as const;

export type BenchCompletionRefusal = (typeof BenchCompletionRefusalValues)[number];

/** What declaring a parcel completed answers (pack-bench completion). */
export interface BenchCompleteResultView {
  readonly outcome: 'completed' | 'refused';
  readonly reason: BenchCompletionRefusal | null;
  readonly parcel: BenchParcelView;
}

/**
 * Why taking back a completion was refused (#3415).
 *
 * A WIDER union than core's own `FulfillmentCompletionUndoRefusalValues`, the
 * same shape and the same reason as its two siblings above:
 * `'not-claimable-by-viewer'` is the ADR-074 lock, which depends on WHO is
 * asking, and core never learns a viewer id.
 */
export const BenchUndoCompletionRefusalValues = [
  ...FulfillmentCompletionUndoRefusalValues,
  'not-claimable-by-viewer',
] as const;

export type BenchUndoCompletionRefusal = (typeof BenchUndoCompletionRefusalValues)[number];

/**
 * What taking back a completion answers.
 *
 * `'undone'`, never `'reopened'`: the box stays packed and every scan stands.
 * Naming it after the reopen would invite a surface to render the two
 * together, and they leave the parcel in different states.
 */
export interface BenchUndoCompletionResultView {
  readonly outcome: 'undone' | 'refused';
  readonly reason: BenchUndoCompletionRefusal | null;
  readonly parcel: BenchParcelView;
}

/**
 * What "take next task" answers (#3412) — the server picks the top eligible
 * row from the ALREADY-sorted, already-eligibility-filtered worklist and
 * claims it. `'nothing-to-claim'` is a real, ordinary outcome (queue empty),
 * never an error — the worklist can legitimately have nothing this viewer
 * may take.
 *
 * `'refused'` is the THIRD outcome and is not the same fact. It means a
 * candidate WAS picked and the write then said no — almost always because
 * another packer claimed it in the moment between the read and the write. That
 * used to collapse into `'nothing-to-claim'`, which told a packer their queue
 * was empty while the rail in front of them was visibly full: the one reading
 * that makes the button look broken. It carries the reason rather than a flag,
 * so a surface can say which refusal it was without re-deriving it — and so a
 * reason added to `BenchClaimRefusalValues` later reaches this path for free.
 */
export type BenchClaimNextResultView =
  | { readonly outcome: 'claimed'; readonly parcel: BenchParcelView }
  | { readonly outcome: 'nothing-to-claim' }
  | { readonly outcome: 'refused'; readonly reason: BenchClaimRefusal };

/** One packed parcel with no label on it (story F4). */
export interface BenchUnlabelledParcelView {
  readonly workId: string;
  readonly orderReference: string;
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  readonly closedAt: string | null;
  readonly carrier: string | null;
  readonly providerCode: string | null;
}

/** The whole answer to "which boxes are finished and cannot go out". */
export interface BenchUnlabelledParcelListView {
  readonly parcels: readonly BenchUnlabelledParcelView[];
  /**
   * How many unlabelled parcels this read FOUND — always `parcels.length`.
   *
   * Deliberately not "how many exist": the label test is applied above the
   * database, so a count taken from the query would include labelled boxes and
   * tell an operator there is work waiting that is not.
   */
  readonly total: number;
  /**
   * Whether the read hit its cap and there may be more.
   *
   * Reported rather than left implicit, the `BENCH_WORK_HARD_CAP` discipline the
   * work list already applies: at 1000 parcels a day a silently truncated list
   * is a box nobody looks for.
   */
  readonly truncated: boolean;
}

/** See `BenchParcelView.sourceChange` (#3961). */
export interface BenchParcelSourceChangeView {
  readonly takeOut: ReadonlyArray<{ readonly workLineId: string; readonly units: number }>;
}
