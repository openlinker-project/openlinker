/**
 * Return Custody Service Interface (#2370, `W2-33`)
 *
 * The two operator write paths on a return line — **receive** and **dispose** —
 * plus the attestation that resolves a refused restock.
 *
 * @module application/services
 */
import type { ResolvableOrderLine } from '../../domain/domain-services/return-order-line-resolution.domain-service';
import type { ReturnLine } from '../../domain/entities/return-line.entity';
import type { ReturnLineEvent } from '../../domain/entities/return-line-event.entity';
import type {
  ReturnDisposition,
  ReturnItemCondition,
  ReturnSetAsideReason,
} from '../../domain/types/return-line.types';
import type {
  ReturnRestockBlockReason,
  ReturnRestockState,
} from '../../domain/types/return-line-event.types';

export interface ReceiveLineInput {
  quantity: number;
  note?: string | null;
  actorUserId?: string | null;
  /** #4624 E3: the condition the operator saw when the units came out of the parcel. */
  condition?: ReturnItemCondition | null;
}

/**
 * #4624 E3: park received units without disposing of them - to repair, to
 * decide later, or (surplus) to send back to the buyer. Stock does not move.
 */
/** #4624 E3: more units of a line arrived than the source announced. */
export interface AdviseExtraInput {
  quantity: number;
  note?: string | null;
  actorUserId?: string | null;
  /**
   * The return's order lines, read by the caller that holds the order
   * (`returns` takes no orders-module edge). They carry the units sold the
   * over-return cap checks against; absent, a resolved line is not capped.
   */
  orderLines?: ReadonlyArray<ResolvableOrderLine & { name?: string }>;
  /** The operator means to advise more units than were sold. */
  acknowledgeOverReturn?: boolean;
}

/** #4624 E3: a product in the parcel that was not in the return. */
export interface AddReturnLineInput {
  quantity: number;
  sku?: string | null;
  name?: string | null;
  /**
   * The order line it came from, when the operator picked one. Must be a line
   * of the return's order (checked against `orderLines`).
   */
  orderLineId?: string | null;
  note?: string | null;
  actorUserId?: string | null;
  /** The return's order lines, as on {@link AdviseExtraInput.orderLines}. */
  orderLines?: ReadonlyArray<ResolvableOrderLine & { name?: string }>;
  acknowledgeOverReturn?: boolean;
}

export interface ReturnParcelLookupMatch {
  returnId: string;
  matchedBy: 'id' | 'return-id' | 'reference' | 'waybill' | 'sku' | 'ean';
}

export interface SetAsideLineInput {
  /**
   * Units to park NOW, added to the units already parked. With `relabel`, the
   * already-parked units to move to `reason` instead; the count stays.
   */
  quantity: number;
  reason: ReturnSetAsideReason;
  /** Change the reason of units already parked (a surplus decision) without parking more. */
  relabel?: boolean;
  note?: string | null;
  actorUserId?: string | null;
}

/**
 * The composition of a returned BUNDLE line, handed in as DATA (#3933).
 *
 * `returns` must not take an orders-module edge, so the caller that already
 * holds the order (the API layer) reads the frozen expansion and passes it
 * here. `components` is the line's whole composition; `returnedVariantIds`, when
 * present, is the subset that actually came back.
 */
export interface BundleReturnInput {
  /** Gross price paid for ONE bundle unit, or null when the order does not say. */
  paidPerUnitGross: number | null;
  components: Array<{
    productId: string;
    variantId: string;
    /** Units of the component per ONE bundle unit. */
    perUnit: number;
    sku?: string | null;
  }>;
  /** Absent means the whole set came back. */
  returnedVariantIds?: string[];
}

/** What the operator sees before returning part of a set (#3933). Nothing is written. */
export interface BundleReturnPreview {
  components: Array<{
    variantId: string;
    sku: string | null;
    perUnit: number;
    /** Full standalone gross price of one unit, null when the component is not sold alone. */
    standaloneUnitPriceGross: number | null;
    /** Gross share of ONE bundle unit's price, null when the split is refused. */
    shareGross: number | null;
    shareBasis: 'price' | 'cost' | null;
  }>;
  /** Why the split could not be computed; null when it could. */
  splitRefusal: 'no-split-basis' | 'bad-total' | null;
  /** The components that made the split refuse (no price and no cost). */
  splitRefusalVariantIds: string[];
  /** The returned components' share of the price for `quantity` units, null when unsplit. */
  returnedShareGross: number | null;
  /**
   * The Allegro-formula refund suggestion: paid for the set minus the full
   * standalone price of what the buyer keeps, minimum 0. A HINT - never applied by
   * default. Null when a kept component has no standalone price to subtract.
   */
  keptAtStandaloneRefundHintGross: number | null;
  /** Inputs of the hint, for the "how this is calculated" view. Null when the hint is. */
  hintInputs: { paidForSetGross: number; keptStandaloneGross: number } | null;
}

/** The components of one bundle line that came back, as the act ledger records them. */
export interface ReturnedBundleComponents {
  returnLineId: string;
  /** Bundle units whose components were returned partially. */
  units: number;
  returnedVariantIds: string[];
}

export interface DisposeLineInput {
  quantity: number;
  disposition: ReturnDisposition;
  /** Present only for a bundle line; a restock then writes one act per returned component. */
  bundle?: BundleReturnInput;
  note?: string | null;
  actorUserId?: string | null;
  /**
   * Retry a restock the master definitely refused (#4624), after the operator
   * fixed the cause. The outstanding `blocked` acts become `superseded` and the
   * restock runs again. Refused while any act is `in_doubt`, and for a bundle.
   */
  retryBlocked?: boolean;
}

/**
 * What the operator must be told when the master refused (spec § 5.4).
 *
 * Returned in the **2xx body** of #2376's dispose response, not as an error: the
 * disposition succeeded and was recorded; it is the book write that failed. It
 * carries the quantity, the sku and the connection NAME because the remediation
 * copy names all three (*"Add {n} × {sku} in {connection name} yourself"*) and a
 * UI that had to fetch them separately would render the alarm a beat late.
 */
export interface RestockBlockedDetail {
  /** The act to attest to, if a surface ever wants per-attempt granularity. */
  eventId: string;
  /**
   * The line these units belong to (#2381).
   *
   * Required by every per-line surface, and NOT derivable from `sku`:
   * `return_lines` is unique on `(returnId, lineIndex)` and never on `sku`, so
   * two lines of one return can legitimately carry the same one (a re-order of
   * the same item). Keying a per-line notice by sku would render one line's
   * block under another line's — a specific false claim about which goods are
   * stuck, on the surface an operator uses to decide what to do about them.
   */
  returnLineId: string;
  quantity: number;
  sku: string | null;
  reason: ReturnRestockBlockReason;
  /** The adapter's own sentence — what an operator quotes in a support ticket. */
  detail: string | null;
  connectionId: string | null;
  connectionName: string | null;
  /** `blocked` (refused) or `in_doubt` (crossed, unobserved). */
  state: ReturnRestockState;
}

export interface ReceiveLineResult {
  line: ReturnLine;
  event: ReturnLineEvent;
}

export interface DisposeLineResult {
  line: ReturnLine;
  event: ReturnLineEvent;
  /**
   * Present iff the master write did not land. **Never an error** — see
   * {@link RestockBlockedDetail}. `null` on every scrap and every applied or
   * deduplicated restock.
   */
  restockBlocked: RestockBlockedDetail | null;
  /** Every refused component of a bundle restock (#3933); empty otherwise. */
  restockBlockedComponents?: RestockBlockedDetail[];
}

/**
 * Where a restock on this deployment WOULD land, asked before anything is
 * disposed of (spec § 5.3: *"Stock will be added in {connection name}"*).
 *
 * The three non-resolved arms deliberately reuse the SAME vocabulary
 * `blockedBeforeMaster` writes into `restockBlockedReason`, because they are the
 * same three conditions — a disclosure that named its states differently from
 * the block it predicts would be a second, drifting answer to one question.
 *
 * `ambiguous-inventory-master` is a **blocked** restock, not a pick: the write
 * path refuses to guess which book to write to, so a UI that rendered the first
 * candidate's name here would promise a write that is going to be refused.
 */
export const ReturnRestockTargetStatusValues = [
  'resolved',
  'ambiguous-inventory-master',
  'no-inventory-master',
  'adapter-unresolved',
  'no-position',
  'unattributed-owner',
  'ambiguous-owner',
] as const;

export type ReturnRestockTargetStatus = (typeof ReturnRestockTargetStatusValues)[number];

export type ReturnRestockTarget =
  | {
      status: 'resolved';
      connectionId: string;
      connectionName: string;
      /**
       * #4624: the master is the connection this return came from, and it can
       * restock a return handled in its own admin. A restock through OpenLinker
       * would then add the units a second time, so the form warns first. Core
       * cannot see whether that happened, so this never refuses anything.
       */
      sourceRestocksOnReturn: boolean;
    }
  | { status: 'ambiguous-inventory-master'; candidateCount: number }
  | { status: 'no-inventory-master' }
  | { status: 'adapter-unresolved' }
  | { status: 'no-position' }
  | { status: 'unattributed-owner' }
  | { status: 'ambiguous-owner'; ownerCount: number };

/**
 * A recorded operator attestation that a refused restock was handled by hand
 * (#2381, spec § 5.4).
 *
 * The terminal state of the remediation loop. It carries no connection name and
 * no reason: those describe the BLOCK, and the block is gone by the time this
 * exists — restating them would re-raise an alarm the operator has answered.
 *
 * `actorUserId` is an ID, not a name, and callers must not pretend otherwise:
 * nothing in the tree resolves a user id to a display name (there is no
 * `IUsersService`), so a surface renders "by you" when it matches the session
 * user and "by another operator" when it does not.
 */
export interface RestockAttestationDetail {
  eventId: string;
  returnLineId: string;
  quantity: number;
  /** Who said so. An id — see the interface docblock. */
  actorUserId: string | null;
  /** When they said so. */
  occurredAt: Date;
  note: string | null;
}

export interface MarkNotReturnedInput {
  note?: string | null;
  actorUserId?: string | null;
}

export interface MarkNotReturnedResult {
  line: ReturnLine;
  event: ReturnLineEvent;
}

export interface AttestStockResult {
  line: ReturnLine;
  /** One attestation act per act it resolved. */
  events: ReturnLineEvent[];
}

export interface IReturnCustodyService {
  /**
   * Record that `quantity` more units arrived (spec § 5.2).
   *
   * Crosses no boundary and moves no stock, so it is NOT gated on attribution:
   * a parcel arriving at the operator's building is a fact whether or not OL can
   * name its order, and refusing to record it would make the orphan bucket
   * useless for exactly the returns it exists to hold.
   *
   * @throws {ReturnLineNotFoundError}
   * @throws {ReturnCustodyTransitionError} `over-receipt` / `non-positive-quantity` /
   *   `illegal-transition` — branch on `error.reason`, never on the message.
   */
  receiveLine(lineId: string, input: ReceiveLineInput): Promise<ReceiveLineResult>;

  /**
   * Park received units without disposing of them (#4624 E3): repair, decide
   * later, or send back. Appends a `set_aside` act; stock and the custody
   * counters do not move, so the return keeps showing work left.
   *
   * @throws {ReturnCustodyTransitionError} `non-positive-quantity` /
   *   `over-set-aside` (more than the received, undisposed units not already
   *   parked; with `relabel`, more than the units parked).
   */
  setAsideLine(lineId: string, input: SetAsideLineInput): Promise<ReceiveLineResult>;

  /**
   * Record what became of `quantity` received units (spec § 5.3).
   *
   * On `restock` this writes the INVENTORY MASTER. On `scrap` it writes nothing
   * outside OL — *"Writes the units off. Stock is not changed."*
   *
   * A refused master write does NOT fail the call and does NOT roll back the
   * disposition: the goods really were disposed of, and the act is persisted.
   * What it does not do is move `quantityRestocked` — spec § 5.4 keeps the units
   * in `quantityReceived` until an operator attests, so nothing anywhere reports
   * them as restocked.
   *
   * @throws {ReturnNotAttributedError} restock only — an orphan restocks nothing.
   * @throws {ReturnCustodyContendedError} another custody write holds the line.
   * @throws {ReturnCustodyTransitionError} `over-disposition` / `illegal-transition` / …
   */
  disposeLine(lineId: string, input: DisposeLineInput): Promise<DisposeLineResult>;

  /**
   * Price a partial (or whole) return of a bundle line without writing anything
   * (#3933): each component's split share, and the Allegro-formula refund hint.
   */
  previewBundleReturn(bundle: BundleReturnInput, quantity: number): Promise<BundleReturnPreview>;

  /**
   * The partially returned bundle lines of a return, read from the act ledger:
   * only book-confirmed groups that carry a price share (a whole-set return has
   * no partial component to refund by formula). Feeds the refund hint.
   */
  listReturnedBundleComponents(returnId: string): Promise<ReturnedBundleComponents[]>;

  /**
   * Record that the parcel is not coming (spec § 5.2).
   *
   * **Always an operator act, never a timeout and never a sweep.** A parcel
   * that has not arrived is not the same fact as a parcel that is not coming,
   * and only a human is in a position to assert the second.
   *
   * **Not "mark the REMAINDER not returned", despite the spec's phrasing.** The
   * shipped model refuses a partially received line (#2367): custody is
   * single-valued per line, a line holding received units still needs a
   * disposition for them, and there is no `quantityNotReturned` counter for a
   * shortfall to move into. Where units did arrive the shortfall stays visible
   * as `quantityAdvised - quantityReceived`, which is what the spec was reaching
   * for; the operator-facing control is gated on `quantityReceived === 0` so
   * this refusal is never something they discover by clicking.
   *
   * Crosses no boundary and moves no stock, so — like {@link receiveLine} — it
   * is not gated on attribution.
   *
   * @throws {ReturnLineNotFoundError}
   * @throws {ReturnCustodyTransitionError} `partially-received` /
   *   `nothing-advised` / `illegal-transition` — branch on `error.reason`.
   */
  markLineNotReturned(lineId: string, input: MarkNotReturnedInput): Promise<MarkNotReturnedResult>;

  /**
   * The operator attestation (spec § 5.4): *"Mark stock handled manually"*.
   *
   * Addressed by LINE, matching #2376's route and the spec's per-line action.
   * Settles every outstanding `blocked` / `in_doubt` restock act on the line,
   * moving their units into `quantityRestocked` with
   * `restockedBy: 'operator_out_of_band'` and recording who attested and when.
   *
   * **It never writes stock and never claims OL did.** The timeline keeps both
   * entries — the block and the attestation — permanently; only the *attention*
   * clears.
   *
   * @throws {ReturnRestockAttestationInvalidError} nothing outstanding to attest.
   */
  markStockHandledManually(
    lineId: string,
    input: { actorUserId?: string | null; note?: string | null }
  ): Promise<AttestStockResult>;

  /**
   * Where a restock of THIS line would land, resolved BEFORE any disposition
   * (#2380).
   *
   * Exists so spec § 5.3's *"Stock will be added in {connection name}"* can be
   * shown while the operator is choosing, rather than only afterwards on a
   * `restockBlocked` response — which is to say, only once it already failed.
   *
   * **Reported === written-to, structurally.** It answers by calling the SAME
   * `planRestock` the dispose write uses — never a return-level shortcut — so
   * the name shown and the book written cannot disagree. With several
   * `InventoryMaster` connections that means resolving the OWNER of this
   * line's stock through position provenance (#3486), exactly as the write
   * does; a return-level answer that stopped at "several connections claim
   * the capability" would report `ambiguous-inventory-master` on a line the
   * write resolves cleanly (#3498 review) — that is why `lineId` is required
   * rather than optional.
   *
   * Never throws: every failure is one of the three non-resolved arms.
   */
  getRestockTarget(lineId: string): Promise<ReturnRestockTarget>;

  /**
   * #4624 E3: the returns a scanned label names - by return id, the source's
   * return id or reference number, a waybill, a line SKU, or (for a barcode)
   * a catalogue EAN whose variant is still expected back. Newest first, each
   * return once. An empty answer means nothing matched, never an error.
   */
  lookupParcel(code: string): Promise<ReturnParcelLookupMatch[]>;

  /**
   * #4624 E3: more units of a line came in the parcel than were announced.
   * Grows the line's announced count with an `advise_extra` act; the units are
   * then received, and restocked or set aside, like any other.
   *
   * @throws {ReturnCustodyTransitionError} `non-positive-quantity`, or
   *   `illegal-transition` on a line written off as never coming.
   * @throws {ReturnRecordRefusedError} `over-returned` (unless acknowledged) or
   *   `contended`, when the line is tied to an order line.
   */
  adviseExtra(lineId: string, input: AdviseExtraInput): Promise<ReceiveLineResult>;

  /**
   * #4624 E3: add a product that came in the parcel to the return as an
   * operator line, announced at `quantity`.
   *
   * @throws {ReturnNotFoundError}
   * @throws {ReturnCustodyTransitionError} `non-positive-quantity`.
   * @throws {ReturnRecordRefusedError} `unknown-order-line` (not a line of the
   *   return's order), `over-returned` (unless acknowledged) or `contended`.
   */
  addLine(returnId: string, input: AddReturnLineInput): Promise<ReturnLine>;

  /**
   * Every unresolved restock block on a return — the derivation behind the
   * operator-facing badge and its segment (#2376, #2381).
   */
  listOutstandingRestockBlocks(returnId: string): Promise<RestockBlockedDetail[]>;

  /**
   * Every recorded attestation on a return (#2381).
   *
   * Not derivable from {@link listOutstandingRestockBlocks}: attesting flips the
   * act OUT of the outstanding set, so the two reads are disjoint by
   * construction and a surface needs both — one to raise the alarm, one to show
   * it was answered.
   */
  listRestockAttestations(returnId: string): Promise<RestockAttestationDetail[]>;
}
