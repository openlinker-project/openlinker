/**
 * Order Provisioning Resume Service Interface (#2341)
 *
 * Closes the one gap #2339 stated and deliberately left open: releasing a hold
 * makes the next provisioning run succeed, but nothing ENQUEUES that run, and
 * for a cursor-based source journal (Allegro) the original order event will not
 * be re-delivered. Without this seam a released order simply sits
 * un-provisioned until something unrelated happens to re-poll it.
 *
 * ## Why it lives here and not on `IOrderHoldService`
 *
 * It needs `IIdentifierMappingService`, `JobEnqueuePort` and
 * `OrderRecordRepositoryPort`. `OrderHoldService` is provided by the LEAF
 * `OrderHoldsModule`, whose entire purpose (#2338 / #2339 docblocks) is that it
 * takes one repository and nothing else; injecting three more seams there drags
 * the eight-context `OrdersModule` graph into the leaf, and would make the
 * `released` lifecycle fact conditional on a job queue being reachable. It
 * belongs beside `OrderDestinationRetryService`, which already holds exactly
 * these dependencies — which is what #2339 meant by "#2341's release route sits
 * beside the job-enqueue seam".
 *
 * ## Four properties are load-bearing
 *
 * 1. **The release is the fact; the enqueue is a consequence.** The hold is
 *    already released and `releasedAt` already stamped when `resume` runs. A
 *    throw would answer 5xx for a release that DID happen, and the operator's
 *    retry would land on `HoldAlreadyReleasedError` (409) — the route reporting
 *    failure for its own success.
 * 2. **This service NEVER THROWS for a modelled condition.** That is the
 *    contract, and `order-provisioning-resume.service.spec.ts` asserts it. Every
 *    modelled failure leaves by the result union. The controller still wraps the
 *    call, but strictly as a last-resort guard for an UNMODELLED throw.
 * 3. **The failure arm carries a CODE, never the caught message.** An enqueue
 *    failure surfaces from Redis / Postgres / TypeORM, and those messages
 *    routinely carry a host, a port, sometimes a credential fragment — putting
 *    one in an HTTP response body breaches the "never return secrets in API
 *    responses" baseline, and the wording is not OL's to publish in any case.
 *    The underlying message is logged at `error` with the order id instead.
 * 4. **`skipped` is not `failed`.** An order with no source-external-id mapping
 *    has no source-side job to enqueue at all; reporting that as a failure would
 *    put a red state on a healthy order.
 * 5. **A `failed` resume leaves the order in the state the documented remedy
 *    actually recovers (#2588 review I-2).** Reporting the failure in a one-shot
 *    response is not enough on its own: the withheld destination rows are
 *    `pending`, `OrderDestinationRetryService` refuses anything that is not
 *    `failed`, and `pending` renders identically to healthy in-flight — so an
 *    operator who missed the toast had an order that read normal and never
 *    shipped, with no reachable remedy. The failure arm therefore also marks
 *    every still-withheld destination `failed`, which both unlocks the Retry
 *    action and makes the strand visible. That write is best-effort and never
 *    converts a modelled `failed` into a throw (property 2).
 *
 * The outcome is still RETURNED as well, because `marketplace.order.sync` has no
 * cron backstop for one specific order — a lost enqueue is an order that stays
 * un-provisioned until someone retries it. Returning it is what lets the
 * operator surface (#2342) point at the destination Retry action in the same
 * breath as the release, rather than leaving it to be discovered.
 *
 * @module libs/core/src/orders/application/interfaces
 * @see {@link OrderProvisioningResumeService} for the implementation
 */
import type { JobType } from '@openlinker/core/sync';

/**
 * Why no source-side job could be enqueued, for an order that is nonetheless
 * healthy. `as const` + union per `engineering-standards.md § Union Types`, so a
 * consumer can render it exhaustively.
 */
export const ProvisioningResumeSkipReasonValues = [
  'order-not-found',
  'missing-source-external-id',
] as const;

export type ProvisioningResumeSkipReason =
  (typeof ProvisioningResumeSkipReasonValues)[number];

export type OrderProvisioningResumeResult =
  | { status: 'enqueued'; jobId: string; jobType: JobType }
  | { status: 'skipped'; reason: ProvisioningResumeSkipReason }
  | { status: 'failed'; reason: 'enqueue-failed' };

/** What a multipack release did across every order waiting for a bundle (#3624). */
export interface MultipackReleaseResult {
  /** Orders still held for a multipack with no bundle when the pass started. */
  held: number;
  /** Source-side re-syncs enqueued. */
  enqueued: number;
  /** Orders that could not be re-driven (no source id, or the enqueue failed). */
  notResumed: number;
  /**
   * The scan hit its page budget with more held orders left. A short result is
   * NOT "that was all of them"; the rest stay held and are re-driven by the next
   * release or the order's own retry.
   */
  truncated: boolean;
  /** The scan itself failed; `held` counts what was reached before it did. */
  scanFailed: boolean;
}

export interface IOrderProvisioningResumeService {
  /**
   * Re-drive every order held with the `multipack-without-bundle` reason (#3624),
   * now rather than at the next retry backoff. Called after a bundle definition
   * is created. Level-triggered: ingestion re-asks the same question, so an order
   * whose offer still resolves to a variant with no bundle simply stays held.
   * Never throws for a modelled condition; truncation and a failed scan are
   * reported on the result.
   */
  resumeMultipackHeldOrders(scope: {
    variantId: string;
    /** Omit to release every pack size of the variant (a bundle was just defined). */
    packQuantity?: number;
  }): Promise<MultipackReleaseResult>;

  /**
   * Re-drive the orders that wait for their account's shop or sales space (ADR-093),
   * for every account whose orders would no longer wait. Same budget, keyset
   * paging and never-throws contract as {@link resumeMultipackHeldOrders}, per
   * account.
   */
  resumeOrdersAwaitingShop(connectionId?: string): Promise<void>;

  /**
   * Re-drive every `awaiting_mapping` order with a line referencing this offer
   * on its source connection (#4461: the offer was just matched to a product).
   * Same budget, keyset paging and never-throws contract as
   * {@link resumeMultipackHeldOrders}.
   */
  resumeOrdersAwaitingOffer(scope: {
    connectionId: string;
    externalOfferId: string;
    /** An order already re-driven by the caller. */
    excludeOrderId?: string;
  }): Promise<MultipackReleaseResult>;

  /**
   * Re-drive the `awaiting_mapping` orders of a connection that have a line on
   * one of these linked offers (#4726). Safe to call on every offer scan: the
   * job key names the order and its offers from this list, so one link starts an
   * order once. Same budget, keyset paging and never-throws contract as
   * {@link resumeMultipackHeldOrders}.
   */
  resumeOrdersOfLinkedOffers(scope: {
    connectionId: string;
    externalOfferIds: readonly string[];
  }): Promise<MultipackReleaseResult>;

  /**
   * Re-enqueue the source-side `marketplace.order.sync` for one order, so a
   * provisioning run suppressed by a hold happens now that the hold is gone.
   *
   * Writes nothing. `OrderDestinationRetryService` claims its slot by flipping a
   * destination row `failed -> pending`; #2339 already persists a held skip as
   * `pending` WITH the reason, so there is nothing to claim here and re-flipping
   * would erase that reason text.
   *
   * Never throws for a modelled condition — see property 2 above.
   */
  resume(internalOrderId: string): Promise<OrderProvisioningResumeResult>;
}
