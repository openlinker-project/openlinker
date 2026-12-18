/**
 * Pack-bench work-list view types (#2416, `W3b-3`, spec § 2.2)
 *
 * What the bench is handed for one packable parcel, and the two facts the
 * surface needs about the list as a whole.
 *
 * ## An explicit ALLOWLIST, and one of its fields is buyer PII
 *
 * The same discipline `FulfillmentWorkView` states: field-by-field, never a
 * spread, because this reaches a browser on a warehouse floor. `buyerName` is a
 * deliberate disclosure — it is on the label about to be stuck on the box, and
 * it is how a packer tells two parcels apart — and it is the ONLY thing taken
 * from the order snapshot besides the reference and the deadline. No address,
 * no email, no phone, no totals, no line prices.
 *
 * That is consistent with #2413 rather than a loosening of it: the bench's
 * LOCKED screen withholds every one of these, because a shared floor terminal is
 * routinely unattended. A signed-in packer is a different question from an
 * unattended screen.
 *
 * ## Nothing here may state or imply readiness (story B2)
 *
 * There is no `picked`, no `gathered`, no `ready`. `unitsToVerify` is what a
 * packer must confirm against the box; it is deliberately NOT derived from
 * `fulfilledQuantity`, because OpenLinker cannot see a shelf and a number that
 * implies otherwise sends someone to fetch something that is not there.
 *
 * @module apps/api/src/bench/application/types
 */
import type { FulfillmentWorkAction } from '@openlinker/core/fulfillment';
import type { HoldReason } from '@openlinker/core/order-lifecycle';

/**
 * How a row must be treated, as a VALUE rather than as a colour.
 *
 * Story B4: state is carried by colour *and* position or text, never colour
 * alone. A consumer renders this as words and as its own section; the colour is
 * an addition to that, never the carrier.
 *
 * `packable` says nothing about whether the goods are on the shelf — see the
 * module note above. It means only that nothing known to OpenLinker forbids
 * packing it.
 */
export const BenchWorkStateValues = ['packable', 'held', 'cancelled'] as const;
export type BenchWorkState = (typeof BenchWorkStateValues)[number];

/**
 * How a parcel's ADR-074 pre-assignment relates to the viewer reading the list
 * (#3341). A THIRD axis from `BenchWorkState` — orthogonal, not a sub-state of
 * it: a held parcel can be `mine`, `unassigned` or `assigned-other` all the
 * same. See `bench-work-eligibility.ts` for the derivation.
 */
export const BenchWorkAssignmentStateValues = ['mine', 'unassigned', 'assigned-other'] as const;
export type BenchWorkAssignmentState = (typeof BenchWorkAssignmentStateValues)[number];

/** One parcel on the bench's list. */
/**
 * One product line as the RAIL shows it (#3415) - deliberately narrower than
 * the parcel pane's own line, which carries scan state, barcodes and
 * attributes a packer needs only once the box is open.
 */
export interface BenchWorkItemView {
  /** `null` when the variant is not in the catalogue. Never a placeholder. */
  readonly name: string | null;
  /** How many of this line go in the box. */
  readonly quantity: number;
  /** The parent product's image, or `null`. Same proxy path the pane uses. */
  readonly imageUrl: string | null;
}

import type { BenchChannelView } from './bench-channel.types';

export interface BenchWorkView {
  /** The sales channel the order came from (#4367); `null` when its connection is gone. */
  readonly channel: BenchChannelView | null;
  /** Who the parcel is assigned to (#4373). Filled for staff (admin/operator) only; `null` for a packer. */
  readonly assignedToUserId: string | null;
  /** The order is a present (#4368): a gift chip and a priceless slip. Not `giftUnits`. */
  readonly isGiftOrder: boolean;
  readonly workId: string;
  /** The optimistic token. Required on any action; a stale one answers 409. */
  readonly version: number;
  readonly orderId: string;
  /**
   * What a human calls this order — the source's own reference where it has
   * one, and the internal id otherwise.
   *
   * Never null: it is what the search field matches and what a packer reads
   * back to a colleague, so an absent source reference degrades to the id
   * rather than to a blank.
   */
  readonly orderReference: string;
  /**
   * The buyer's name as the source reported it, or `null`.
   *
   * `null` is a real and ordinary answer, not a failure: under `OL_STORE_PII=false`
   * the persisted snapshot's address is redacted, so there is no name to report.
   * A consumer renders nothing, never a placeholder that reads like a name.
   */
  readonly buyerName: string | null;
  /** The marketplace's dispatch deadline, or `null` when the source names none. */
  readonly dispatchByAt: string | null;
  /** Which parcel of the order this is, 1-based, and how many there are in all. */
  readonly parcelIndex: number;
  /** See `parcelIndex`. Counts EVERY parcel of the order, not only packable ones. */
  readonly parcelTotal: number;
  readonly lineCount: number;
  /** Units a packer must confirm against the box. Never a readiness claim. */
  readonly unitsToVerify: number;
  /**
   * What is IN the box, for the rail row (#3415).
   *
   * A packer picking their next parcel reads what they will be handling, not
   * an order reference - `ol_fwork_e2e_09` and a random uuid tell them nothing
   * about which trolley to walk to. So the row leads with these and keeps the
   * reference underneath.
   *
   * CAPPED, and `lineCount` above stays the honest total: a twelve-line parcel
   * must not turn one rail row into a screenful. A surface renders these and
   * then says how many more there are, rather than pretending this is all of
   * them.
   *
   * `name` is `null` when the variant is not in the catalogue - the same
   * honest absence the parcel pane reports, never a placeholder that reads
   * like a product.
   */
  readonly items: readonly BenchWorkItemView[];
  /** Units of this parcel that are gifts (#3935). A count only. */
  readonly giftUnits: number;
  readonly state: BenchWorkState;
  /** Why the parcel is held, when it is. `null` on every other state. */
  readonly holdReason: HoldReason | null;
  readonly holdPlacedAt: string | null;
  /** When somebody pushed this ahead of deadline order (D22), or `null`. */
  readonly expeditedAt: string | null;
  /**
   * What is legal on this parcel right now, decided SERVER-side.
   *
   * Carried so the expedite control's direction is never a client-side
   * derivation. A cancelled parcel carries `[]` — it is terminal, so no action
   * applies to it at all, including no expedite.
   */
  readonly supportedActions: readonly FulfillmentWorkAction[];
  /**
   * How this parcel's ADR-074 pre-assignment relates to the VIEWER reading
   * this list (#3341). Computed server-side against the authenticated
   * packer's own id — never the raw `assignedToUserId` of another packer,
   * which this surface has no reason to disclose to a browser.
   */
  readonly assignmentState: BenchWorkAssignmentState;
  /**
   * May the viewer claim (open, verify) this parcel? A UX affordance on top
   * of `BenchParcelService.verifyUnit`'s own re-check — see
   * `isClaimableByViewer`'s docblock. `true` for every `packable` row today
   * except one locked to a DIFFERENT packer with `selfServeEligible: false`.
   */
  readonly claimable: boolean;
  /**
   * When an operator declared this parcel finished and off the bench
   * (pack-bench completion), or `null` until that act.
   *
   * On the allowlist so a consumer CAN move a completed parcel out of the
   * "to pack" queue on its own — the same reading the module note above
   * already applies to `parcelClosedAt`, which this list has never filtered
   * on: a closed-but-not-yet-completed parcel stays selectable by
   * `status`/`requestStatus` today, so a completed one is deliberately
   * treated the same way here rather than removed by a new SQL filter. See
   * `BenchWorkService`'s own module docblock for the fuller reasoning; this
   * field is what makes the decision reversible on the reading side alone.
   */
  readonly completedAt: string | null;
  /**
   * Whether the order has a buyer note (#3538, D12). A boolean ONLY: the rail
   * says "Buyer note" and the text itself is read through the parcel view, so
   * the list stays as narrow as before. Under `OL_STORE_PII=false` the text is
   * not stored but this is still true, which is the same reading the parcel
   * acknowledge route uses.
   */
  readonly hasBuyerNote: boolean;
  /**
   * When THIS parcel's buyer note was first acknowledged at the bench, or
   * `null` (#3538). Lets the rail say "read" without opening the box.
   */
  readonly buyerNoteAcknowledgedAt: string | null;
}

/**
 * Whether packing work can reach this bench at all.
 *
 * The two empty states are DIFFERENT FACTS and story B3 exists because
 * conflating them is what makes a bench look broken: "nothing to pack right
 * now" is a healthy install with an empty queue, and "nothing is set up to send
 * work here" will stay empty however long the screen is open.
 *
 * A discriminated block rather than a bare boolean, so the reason travels with
 * the answer and a surface cannot render the wrong sentence by reading a `false`
 * it has no explanation for.
 */
export type BenchRoutingReadiness =
  | { readonly ready: true }
  | {
      /**
       * No active connection is set to carry out packing in OpenLinker, so
       * routing has nowhere to send a parcel here. The remedy is an assignment,
       * not an inventory location — see `BenchWorkService`.
       */
      readonly ready: false;
      readonly reason: 'no-packing-connection' | 'no-oms-connection' | 'routing-off';
    };

/** The whole answer to "what is at this bench". */
export interface BenchWorkListView {
  readonly works: readonly BenchWorkView[];
  /**
   * The name of the connection whose work this is.
   *
   * The bench is the human interface of ONE executor (spec § 1.2), and this is
   * how the surface says whose work it is showing. `null` when nothing is set
   * up, which is exactly when `routing.ready` is false.
   *
   * Deliberately NOT a warehouse or location name: nothing in the product tells
   * a bench which location it stands in, so naming one would be a claim
   * OpenLinker cannot support. See `BenchWorkService`.
   */
  readonly executorName: string | null;
  readonly routing: BenchRoutingReadiness;
  /**
   * How many parcels match, which may exceed `works.length`.
   *
   * Reported so the surface can say plainly that it is showing part of the
   * work rather than quietly truncating. See `BENCH_WORK_HARD_CAP`.
   */
  readonly total: number;
}

/**
 * One row of the "Packed today" tab (#3413, epic #3401) — a parcel this
 * bench already closed, deliberately a NARROWER projection than
 * `BenchWorkView`: it carries nothing about what remains outstanding
 * (`unitsToVerify`, `supportedActions`, `assignmentState`, `claimable`),
 * because a packed parcel has none of those questions left to answer.
 */
export interface BenchPackedTodayRowView {
  readonly workId: string;
  readonly orderReference: string;
  readonly buyerName: string | null;
  readonly parcelIndex: number;
  readonly parcelTotal: number;
  readonly closedAt: string;
  readonly packedByUserId: string | null;
  /** The calling user packed it (#4372), so the packer log filters without user ids. */
  readonly mine: boolean;
}

export interface BenchPackedTodayListView {
  readonly works: readonly BenchPackedTodayRowView[];
  readonly total: number;
}

/**
 * The bench's metric row (#3413) — packed-today count with its trend
 * against the SAME time-of-day yesterday, plus the outstanding backlog
 * across every connection routed to OpenLinker's own packing executor
 * ("to pack — all benches" in the mockup's own words: "all benches" means
 * every executor connection, not a physical location this product has no
 * concept of — see `BenchWorkService`'s own module docblock).
 *
 * `packedYesterday` is compared against the SAME elapsed portion of the
 * day, not the whole of yesterday — comparing a partial today against a
 * complete yesterday would always read as a decline until the day ends,
 * which is a false trend rather than a true one.
 */
export interface BenchMetricsView {
  readonly packedToday: number;
  readonly packedYesterday: number;
  readonly toPackAllBenches: number;
  /** Parcels the calling user packed today (#4372); `0` when no caller is known. */
  readonly packedTodayByViewer: number;
}
