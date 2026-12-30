/**
 * Order Hold Service Interface (#2339, DESIGN §6.3 / §6.4 / §6.6)
 *
 * The ONE seam through which anything reaches an order hold. #2338's
 * `OrderHoldRepositoryPort` is intra-context and deliberately absent from
 * `@openlinker/core/orders`; a sibling context (shipping's dispatch gate today)
 * comes through here instead, per
 * `docs/architecture-overview.md § Cross-context dependencies in core`.
 *
 * ## What the service adds over the repository
 *
 * The repository owns concurrency (two conditional statements the database
 * adjudicates). This service owns the three things a statement cannot express:
 *
 * 1. **The clock.** `placedAt` / `releasedAt` are stamped here. Holds are
 *    OL-internal operator acts, so OL's clock IS the authority — unlike a fact
 *    about the outside world, which must take the channel's instant.
 * 2. **§6.4's release policy** — who may release a service-placed hold, and at
 *    what price. See {@link IOrderHoldService.release}.
 * 3. **The lifecycle fact.** `held` / `released` are `OmsLifecycleFact`s, the
 *    internal-only union (§6.6). They are returned to the caller and logged;
 *    they cross NO adapter boundary, and neither is a member of the relay
 *    `OrderLifecycleEvent` union, so no `OrderStatusWriteback` adapter can ever
 *    be asked to express them.
 *
 * @module libs/core/src/orders/application/interfaces
 * @see {@link OrderHoldService} for the implementation
 */
import type { BuyerBlocklistHit } from '@openlinker/core/customers';
import type { HoldReason, OmsLifecycleFact } from '@openlinker/core/order-lifecycle';
import type { OrderHold } from '../../domain/entities/order-hold.entity';
import type { OrderHoldPlacedBy, OrderHoldReleasedBy } from '../../domain/types/order-hold.types';

export interface PlaceHoldRequest {
  internalOrderId: string;
  reason: HoldReason;
  /** Operator free text. Never buyer data. Empty is normalised to `null`. */
  note?: string | null;
  placedBy: OrderHoldPlacedBy;
  /** The blocklist entries that caused this hold (#3597). */
  blocklistHits?: readonly BuyerBlocklistHit[];
}

export interface ReleaseHoldRequest {
  holdId: string;
  /**
   * Mandatory when a USER releases a SERVICE-placed hold (§6.4); optional
   * otherwise. Empty/whitespace is normalised to `null` and therefore does NOT
   * satisfy the mandatory case.
   */
  note?: string | null;
  /** Symmetric with `PlaceHoldRequest.placedBy` — a release has an actor too. */
  releasedBy: OrderHoldReleasedBy;
}

/**
 * The hold plus the internal fact its transition produced.
 *
 * The fact is RETURNED rather than published. There is no event-bus edge here
 * on purpose: an `OmsLifecycleFact` has no out-of-context consumer in this wave,
 * and a stream would need a retention declaration (#2163) and a consumer group
 * to carry a payload nothing reads. Returning it keeps the fact a first-class,
 * testable product of the transition — and makes it trivially assertable that
 * it never reaches a writeback adapter.
 */
export interface OrderHoldTransition {
  hold: OrderHold;
  fact: OmsLifecycleFact;
  /**
   * A dispatch of this order was in flight when the hold was placed (#2338
   * review).
   *
   * **A hold cannot recall a carrier call.** The dispatch gate reads
   * `order_holds` once and then spends seconds inside `generateLabel`; a hold
   * placed in that window is accepted, the label is minted anyway, and the
   * operator is left looking at a hold badge over a shipped parcel. The
   * carrier round-trip is unrecallable — the SILENCE was the defect, so the
   * hold reports the overlap instead of pretending it prevented anything.
   *
   * Detected by a NON-BLOCKING probe of the per-order dispatch lock. Placing
   * the hold never waits on it and never fails on it: refusing to stop an
   * order because it is busy shipping is precisely backwards.
   *
   * `false` also covers "could not tell" (no lock port wired, or the probe
   * threw) — the field asserts an overlap, never the absence of one.
   */
  dispatchInFlight: boolean;
}

/**
 * **This seam releases; it does not RESUME.** Releasing a hold makes the next
 * provisioning run succeed, but nothing here enqueues that run — the gates are
 * re-entrant, not self-driving, and for a cursor-based source journal the
 * original order event is never re-delivered.
 *
 * That was #2341's open gap; it is now a shipped OBLIGATION ON THE CALLER, and
 * the rule plus the reason it is not folded in live on {@link
 * IOrderHoldService.release}. Read it there before adding a second release
 * caller — this paragraph only says the gap exists, not what to do about it.
 */
export interface IOrderHoldService {
  /**
   * Place a hold, stamping `placedAt` from OL's clock, and emit `held`.
   *
   * @throws {OrderAlreadyOnHoldError} the order already has an open hold. The
   *   partial unique index decides this, not a read-then-act.
   */
  place(request: PlaceHoldRequest): Promise<OrderHoldTransition>;

  /**
   * Record blocklist hits on the order's open hold (#3597), for a match found
   * when the slot was already taken. `false` when no hold is open any more.
   */
  attachBlocklistHits(
    internalOrderId: string,
    hits: readonly BuyerBlocklistHit[]
  ): Promise<boolean>;

  /**
   * Release an open hold, stamping `releasedAt`, and emit `released`.
   *
   * §6.4's policy, enforced here and nowhere else:
   * - a hold carrying blocklist hits (#3597) may be released only by a USER
   *   **with a note**, whoever placed it: releasing it is the fraud decision;
   * - a USER-placed hold may be released by anyone, with or without a note;
   * - a SERVICE-placed hold may be released by THAT service (no note needed),
   *   or by a USER **with a note**;
   * - a SERVICE may release ONLY its own hold — not a peer service's, and not
   *   a user's (`order_holds` has no `releasedByService`, so a service release
   *   of a human's hold would persist as released by nobody).
   *
   * @throws {OrderHoldNotFoundError} no such hold.
   * @throws {HoldAlreadyReleasedError} the hold exists and is already released.
   * @throws {HoldReleaseNoteRequiredError} a user released a service-placed hold
   *   with no note.
   * @throws {HoldReleaseNotPermittedError} a service released another service's
   *   hold.
   *
   * ## The caller's obligation: resume provisioning (#2588 review I-3)
   *
   * **Releasing is not the whole act — every caller of this method must then
   * call `IOrderProvisioningResumeService.resume(internalOrderId)`, and must
   * handle its result.** This method ends the hold and clears the projection;
   * it does NOT enqueue the provisioning run the hold was suppressing. The
   * gates are re-entrant, not self-driving, and for a cursor-based source
   * journal (Allegro) the original order event is never re-delivered — so a
   * release with no resume is an order that silently never ships.
   *
   * It is stated here rather than folded into `release()` because the resume
   * seam needs `JobEnqueuePort`, `IIdentifierMappingService` and
   * `OrderRecordRepositoryPort`, and this service is provided by the LEAF
   * `OrderHoldsModule` whose whole purpose is to take a narrow set of local
   * repositories. Folding it in would manufacture exactly the module edge that
   * split exists to avoid, and would make the `released` lifecycle fact
   * conditional on a job queue being reachable — see
   * {@link IOrderProvisioningResumeService} property 1.
   *
   * The HTTP release route does both today. `assertReleaseAllowed` deliberately
   * permits a SERVICE-placed automated release (§6.4), so the next such caller
   * is the one this note is written for.
   */
  release(request: ReleaseHoldRequest): Promise<OrderHoldTransition>;

  /**
   * The open hold on one order, or `null`.
   *
   * **This is the read every gate must use.** It hits `order_holds` — the
   * authority — never #2340's denormalised `order_records.activeHoldReason`,
   * which is a cache that loses on drift. That is the epic's L4 exit criterion,
   * not a preference.
   */
  getOpenHold(internalOrderId: string): Promise<OrderHold | null>;

  /**
   * The open hold of each of several orders, in ONE read - the batched twin of
   * {@link getOpenHold} for a list that must not issue a query per row (the pack
   * bench rail). Orders with no open hold are simply absent from the result.
   * Reads `order_holds`, the authority, never the denormalised projection.
   */
  getOpenHoldsForOrders(internalOrderIds: readonly string[]): Promise<OrderHold[]>;

  /**
   * Open holds placed before `before`, oldest first, one page (#4413) - the T3
   * "on hold for N hours" sweep's read. Pass a rolling `offset`: a sweep that only
   * notifies never removes a row from this set, so without paging it would read
   * the head page for ever. `sourceConnectionId` scopes to one connection's orders.
   */
  listOpenHoldsPlacedBefore(
    before: Date,
    limit: number,
    options?: { readonly offset?: number; readonly sourceConnectionId?: string }
  ): Promise<OrderHold[]>;

  /**
   * Every hold on one order, newest first — the operator-facing audit trail.
   */
  listHolds(internalOrderId: string): Promise<OrderHold[]>;
}
