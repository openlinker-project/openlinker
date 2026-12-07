/**
 * Fulfillment Work — the unit of assignment (#2391, ADR-054, DESIGN §5.2)
 *
 * An order's line-quantities grouped per (location, delivery method), N per
 * order, 1:N to shipments.
 *
 * **Splits exist only at THIS grain.** OL cannot split a commercial order:
 * `identifier_mappings` is a bijection per connection (ADR-044), so a split
 * child is permanently unmappable on its origin and a marketplace cancel would
 * leave it live and shippable. So the WORK is split and the order is left
 * alone — the Shopify FulfillmentOrder answer, adopted as the only available
 * one (DESIGN §5.1).
 *
 * **Two orthogonal axes**, each in its own file beside this one: `status`
 * (execution) and `requestStatus` (negotiation). See either for why they are
 * never merged.
 *
 * ## The one authorized cross-context import
 *
 * `FulfillmentCancellationReason` is imported **type-only** from
 * `@openlinker/core/fulfillment-authority`, and is this leaf's single entry in
 * `ZERO_SIBLING_EDGE_LEAVES`. It is not restated locally because the union
 * already ships there (#2304) with per-member provenance, and two spellings of
 * one union is exactly the drift ADR-053 § Alternatives rejects. The import is
 * cycle-safe for two reasons that must BOTH hold: it is type-only (erased at
 * build time, so no runtime edge exists at all), and the target is itself a
 * registered zero-sibling-edge leaf exporting no NestJS module. See the
 * amended docblock in `libs/core/src/__tests__/barrel-purity.spec.ts`.
 *
 * @module libs/core/src/fulfillment/domain/types
 * @see docs/architecture/adrs/054-fulfillment-work-unit-of-assignment.md
 * @see docs/architecture/adrs/053-fulfillment-authority-vocabulary-leaf.md
 * @see docs/plans/analysis/DESIGN-oms-authority-model.md §5.2
 */
import type { FulfillmentCancellationReason } from '@openlinker/core/fulfillment-authority';

import type { FulfillmentRequestStatus } from './fulfillment-request-status.types';
import type { FulfillmentWorkStatus } from './fulfillment-work-status.types';

/**
 * What an executor is handed to identify one work object.
 *
 * `connectionId` is the holder connection **at the time the ref was minted** —
 * deliberately a snapshot rather than a re-read of
 * `FulfillmentWork.assignedConnectionId`, which moves when work is re-routed
 * (`rerouted`). A vendor answering about a ref must be answering about the
 * assignment it was actually given.
 */
export interface FulfillmentWorkRef {
  readonly workId: string;
  readonly connectionId: string;
}

/**
 * One order line's participation in one work object.
 *
 * **Counters, never per-line statuses** (DESIGN §5.2): "3 of 5 shipped" is not
 * a status, and a status axis cannot express partial fulfilment at all. The
 * invariant `fulfilledQuantity + cancelledQuantity <= totalQuantity` becomes a
 * DB `CHECK` in #2392; here it is the pure `checkFulfillmentWorkLineCapacity`
 * below, so the rule exists once before the column does.
 */
export interface FulfillmentWorkLine {
  readonly id: string;
  /**
   * A BY-VALUE reference into the order snapshot's items. `order_records` has
   * no lines table, so this can never carry a foreign key — the same posture
   * `ReturnLine.resolvedOrderLineId` holds.
   */
  readonly orderLineId: string;
  readonly productVariantId: string;
  readonly totalQuantity: number;
  readonly fulfilledQuantity: number;
  readonly cancelledQuantity: number;
}

/**
 * The aggregate.
 *
 * `orderId` is a plain internal id string, never an `Order`. That is what keeps
 * ADR-053's no-injection invariant cheap: this context never needs order data
 * as a shape, so it needs neither an `orders` service nor even
 * `@openlinker/core/orders/types`.
 */
export interface FulfillmentWork {
  readonly id: string;
  readonly orderId: string;

  /**
   * The location this work is to be fulfilled from — an `inventory_locations`
   * row id (design adjudication #2: "one location identity: the
   * `inventory_locations` table"), carried as a plain string for the reason
   * above.
   *
   * `null` means **not yet assigned**, never "no location applies": the router
   * mints work before it has necessarily resolved a location, and an
   * observation-only work object on an `omp_fulfilled` topology may never
   * acquire one. Written by the router (#2395); #2392 decides the column's
   * nullability with that reading.
   */
  readonly locationId: string | null;

  /**
   * The delivery method this grouping is for. An OPAQUE key at this grain:
   * ADR-054 § Consequences keeps order-layer *sourcing* separate from the
   * shipping layer's *dispatch resolution* (ADR-012/ADR-020), which stays
   * authoritative for label mechanics, so no delivery vocabulary is restated
   * here.
   *
   * `null` means **not yet resolved**, as above. Written by the router (#2395),
   * which is the single producer — a second writer would give one grouping key
   * two spellings before #2392 puts an index on it.
   */
  readonly deliveryMethod: string | null;

  /** The holder. `null` until a router assigns one, and again after a rejection. */
  readonly assignedConnectionId: string | null;

  /**
   * A supervisor's advisory pre-assignment of this parcel to a specific
   * packer, `null` for none (ADR-074, #3336).
   *
   * A distinct axis from `assignedConnectionId` (ADR-054's HOLDER
   * connection): this one names a PERSON inside an already-accepted holder,
   * and never touches the executor handshake (#2399/#2712).
   */
  readonly assignedToUserId: string | null;

  /**
   * When this parcel last became unassigned - stamped at creation, cleared
   * the moment `assignedToUserId` gains a value, and re-stamped the moment it
   * loses one (#3424).
   *
   * It moves in the SAME guarded statement as `assignedToUserId`, never as a
   * write of its own, so the pair cannot disagree: there is no window in
   * which a parcel is assigned and still counted as waiting.
   *
   * `null` therefore means "assigned right now", NOT "never waited" - a
   * caller rendering an age reads the value and the assignment together, and
   * a `null` on an UNASSIGNED row means only that the row predates this
   * column, which is an unknown age rather than a zero one.
   */
  readonly unassignedSince: Date | null;

  /**
   * Whether a packer other than `assignedToUserId` may still claim this
   * parcel. `true` (the schema default) is the advisory reading ADR-074
   * chose: a locked, assigned-only parcel is the explicit exception a
   * supervisor opts into, not the default. Server-side enforcement of
   * `false` lives in `BenchParcelService.verifyUnit` (#3337) — a
   * human-packer guard, not `FulfillmentHandshakeService`, which negotiates
   * with holder connections (ADR-054's executor axis, #2399) and has no
   * concept of an acting user; this field only records the operator's
   * decision.
   */
  readonly selfServeEligible: boolean;

  readonly status: FulfillmentWorkStatus;
  readonly requestStatus: FulfillmentRequestStatus;

  /**
   * A persisted, monotonic counter, incremented **only by a router-driven
   * re-request** and written before the outbound call — **never** the
   * job-runner attempt, which changes on exactly the retries the key must
   * survive (ADR-054 R1; the Amazon MCF `sellerFulfillmentOrderId` model). It
   * is what makes `FulfillmentRequest.idempotencyKey`
   * (`work:{workId}:{assignmentAttempt}`) stable across a retry.
   *
   * The FIELD is declared here because ADR-054 names it as a work-row column;
   * *when* it increments is #2399's. (It has no writer in this slice, which is
   * the asymmetry with the deferred `sku` — that one is not a declared column,
   * this one is.)
   */
  readonly assignmentAttempt: number;

  /**
   * Why the work ended, when `status` is `cancelled`. `null` otherwise.
   *
   * ADR-054 requires a force-close to land on `cancelled` "never
   * `closed`-as-completed", with reason `operator_forced` — so the reason is
   * what keeps a force-close and a completion distinguishable in the record.
   */
  readonly cancellationReason: FulfillmentCancellationReason | null;

  /**
   * Optimistic-concurrency token (#2392, ADR-054; consumed by #2406).
   *
   * Counts **state changes, not writes**: each transition carries
   * `version = version + 1` in its `SET`, so a conditional UPDATE that matched
   * no row does not bump it. That is what makes an idempotent retry safe — a
   * caller replaying an already-applied action sees "not applied" against an
   * UNCHANGED version, which must not be reported as a stale-token 409.
   *
   * Declared here rather than left to #2406 because DESIGN §5.2 makes the read
   * model "actionable only with an optimistic-concurrency token", and a token
   * the aggregate cannot expose is a contract with no mechanism.
   */
  readonly version: number;

  /** When the work ended. `null` unless `status` is `cancelled`. Written by #2392's `cancel`. */
  readonly cancelledAt: Date | null;

  /**
   * At-most-once marker for the dispatch relay. Claimed by #2401 (`W3a-12`)
   * with the `ShipmentRepository.claimWaybillRelay` conditional-write shape;
   * #2392 creates the column and never writes it.
   */
  readonly dispatchRelayedAt: Date | null;

  /**
   * When an operator pushed this ahead of deadline order (#2416, spec D22), or
   * `null` for ordinary deadline order.
   *
   * The instant, not a boolean: it is the tiebreak between two expedited
   * parcels. See the ORM column for why there is no index and no actor.
   */
  readonly expeditedAt: Date | null;

  /**
   * The HOLDER's acceptance instant, and the at-most-once claim marker for
   * acceptance (#2399, ADR-054).
   *
   * `null` covers two distinguishable-by-`requestStatus` cases and conflates
   * neither: the work was never accepted, or it was accepted by a holder that
   * reported no instant of its own (`FulfillmentRequestResult` property (e) —
   * OL's clock never stands in for a third party's). Read `requestStatus` to
   * tell them apart; a `null` here is never evidence that nobody accepted.
   */
  readonly acceptedAt: Date | null;

  /**
   * The accepting holder's own reference for the work, `null` when it assigns
   * none. Stamped from the `accepted` arm's allowlist by #2399; read by #2400
   * to correlate inbound progress.
   */
  readonly externalWorkId: string | null;

  /**
   * When the last verification shut the box at the pack bench (#2418, D18), or
   * `null` while it is open.
   *
   * The completion instant #2413 deliberately withheld from the ORM entity —
   * *"that would be a second completion instant competing with the model #2418
   * owns"*. This is that model's instant.
   *
   * It is NOT `status = 'closed'`: that status is the executor finishing the
   * whole job, and a packed parcel is not a finished one — it still has to be
   * labelled and leave. Telling the rest of the system about a packed parcel is
   * #2420's.
   */
  readonly parcelClosedAt: Date | null;

  /**
   * Who shut the box — the LAST verifier (D13), `null` while it is open or where
   * no user is attributable.
   *
   * Under roaming benches this can be someone who checked one item of five, so a
   * reader must not take it as a complete account of who handled the box; the
   * verification ledger holds every contributor. Never set alongside
   * `packedByService` — `CHK_fulfillment_works_packed_actor`.
   */
  readonly packedByUserId: string | null;

  /** The service that packed it (#2413). `null` when a human did. */
  readonly packedByService: string | null;

  /**
   * When this parcel's invoice was FIRST printed at the bench, or `null` if
   * never. Fill-in-when-NULL (pack-bench completion): a reprint never moves it, because the
   * question this answers is "was it ever printed", and a later value would
   * make a reprint look like the original print. Stamped by
   * `markInvoicePrinted`, best-effort, alongside the download that serves the
   * document — see that method's docblock for why a failed stamp must never
   * fail or delay the print itself.
   */
  readonly invoicePrintedAt: Date | null;

  /**
   * When this parcel's shipping label was FIRST fetched for printing, or
   * `null` if never. Same fill-in-when-NULL reading as `invoicePrintedAt`, and
   * the same reason: a reprint of a label already on file is not a second
   * origination of it.
   *
   * Stamped from `GET /shipments/:id/label` — a route this table cannot see,
   * since a shipment carries its own `fulfillmentWorkId` by value and the two
   * contexts do not share a transaction. Best-effort: a failed stamp must never
   * fail or delay the label download.
   */
  readonly labelPrintedAt: Date | null;
  /** When the packing slip was FIRST fetched for printing (#4369), or `null`. Same reading as `labelPrintedAt`. */
  readonly slipPrintedAt?: Date | null;

  /**
   * When an operator declared this parcel finished and off the bench — the
   * label applied, the invoice inside, box on the trolley (`W3401` completion
   * research). `null` until that act.
   *
   * A DISTINCT completion instant from `parcelClosedAt` (D18's silent
   * auto-close on the last verification) and deliberately so: closing the box
   * is an inferred consequence of packing, while completion is the one explicit
   * act this model adds — the industry's dominant pattern (ShipHero's
   * "Complete Order", Brightpearl's `Packed` state before `Shipped`) for
   * *something finished, and somebody said so*. At-most-once, claimed by
   * `claimCompletion` guarded `WHERE "completedAt" IS NULL AND "parcelClosedAt"
   * IS NOT NULL` — a parcel cannot be completed before it is packed.
   */
  readonly completedAt: Date | null;

  /**
   * Who declared the completion. `null` until `completedAt` is set, and always
   * set alongside it in the SAME statement — there is no service-actor
   * variant here (unlike `packedByUserId` / `packedByService`), because a
   * completion is always an operator act at a terminal in front of the parcel,
   * never something a background process performs on a work object's behalf.
   *
   * No FK, matching every other user-id reference on this table
   * (`packedByUserId`, `assignedToUserId`): a dangling id from a deleted user
   * is the honest outcome for an audit fact.
   */
  readonly completedByUserId: string | null;

  /**
   * When this parcel's buyer note was FIRST acknowledged at the bench (#3538,
   * D12), or `null` if never. The note belongs to the ORDER and shows on every
   * parcel of a split order; each parcel is acknowledged separately, so who and
   * when live here. Fill-in-when-NULL like `invoicePrintedAt`: a second packer
   * opening the same parcel never moves it. Display-only - it gates nothing and
   * never blocks scanning.
   */
  readonly buyerNoteAcknowledgedAt: Date | null;

  /** Who acknowledged it; set in the SAME statement as `buyerNoteAcknowledgedAt`. */
  readonly buyerNoteAcknowledgedByUserId: string | null;

  readonly lines: readonly FulfillmentWorkLine[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * One parcel's buyer-note acknowledgement (#3538): who read the note at the
 * bench and when, per work object. Only works that WERE acknowledged are
 * reported, so an unacknowledged parcel is simply absent (never a `null` row).
 */
export interface FulfillmentBuyerNoteAcknowledgement {
  readonly workId: string;
  readonly acknowledgedAt: Date;
  readonly acknowledgedByUserId: string | null;
}

/**
 * Units still to be accounted for on a line.
 *
 * Pure; the rule for the type it sits with (`engineering-standards.md` § the
 * pure-rule exception to "types only"). Deliberately NOT a method on
 * `FulfillmentWorkLine` — that shape is a readonly `interface`, so ADR-011's
 * entity-behaviour policy is not engaged; it is the reason nothing hangs off
 * the shape.
 *
 * Namespaced rather than a bare `remainingQuantity`, because this name lands on
 * the public `@openlinker/core/fulfillment` subpath.
 */
export function readFulfillmentWorkLineRemainingQuantity(line: FulfillmentWorkLine): number {
  return line.totalQuantity - line.fulfilledQuantity - line.cancelledQuantity;
}

/**
 * Whether a line satisfies `fulfilled + cancelled <= total` **and** carries no
 * negative counter.
 *
 * `check*` rather than `is*` on purpose: the `is*` prefix in this repo is
 * load-bearing for **type guards** (union narrowers, capability guards), and a
 * boolean invariant predicate that narrows nothing must not wear it. Mirrors
 * `checkRequiredToSell` / `checkParameterRestrictions`.
 *
 * #2392 mirrors this as the DB `CHECK`; the two must move together.
 *
 * ## Why the non-negativity clauses were added (#2392)
 *
 * As first shipped this tested only `remaining >= 0`, which let
 * `{total: 5, fulfilled: -1, cancelled: 0}` pass (remaining = 6) — a line that
 * is not "within capacity" under any reading. #2392 persists this rule as
 * `CHK_fulfillment_work_lines_capacity`, and a DB constraint that rejected a
 * row this function accepts would have falsified the sentence directly above on
 * the day it was first exercised. Widening the function rather than weakening
 * the constraint keeps ONE rule under ONE name, which is the whole reason the
 * rule lives in a vocabulary leaf instead of being restated per consumer.
 */
export function checkFulfillmentWorkLineCapacity(line: FulfillmentWorkLine): boolean {
  return (
    line.totalQuantity >= 0 &&
    line.fulfilledQuantity >= 0 &&
    line.cancelledQuantity >= 0 &&
    readFulfillmentWorkLineRemainingQuantity(line) >= 0
  );
}
