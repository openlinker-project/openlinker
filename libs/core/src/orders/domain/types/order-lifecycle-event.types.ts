/**
 * Order Lifecycle Event (event-as-data)
 *
 * The neutral, role/platform-agnostic payload propagated by the Posture-A
 * lifecycle relay (#1157 / ADR-027). A lifecycle fact authored by one
 * authoritative participant (a source marketplace or a destination shop) is
 * forwarded to the order's other participants, each adapter mapping the event
 * onto its own API.
 *
 * Modelled as a discriminated union — the lifecycle *event* is **data**, not a
 * method/capability per event (mirrors the inbound `OrderFeedEventType`
 * discriminator). New events are added as union members; the single
 * `OrderStatusWriteback.write(event)` contract never grows new methods.
 *
 * Whether a given participant can honour a given event is reported via
 * {@link OrderWritebackResult} — never via the type signature (avoids the
 * silent-no-op / LSP trap when, e.g., a marketplace cannot accept a status).
 *
 * @module libs/core/src/orders/domain/types
 * @see {@link OrderStatusWriteback} for the capability that consumes it
 */
import type { DispatchCarrierHint } from './dispatch-carrier-hint.types';

/**
 * `'delivered'` and `'in-progress'` (#3526) join the two founding members.
 *
 * `'delivered'` is fired by `ShipmentStatusSyncService` on the delivered
 * transition of a shipment's own carrier tracking — see that service for the
 * at-most-once reasoning (a status writeback is idempotent on every shipped
 * adapter, unlike the non-idempotent waybill-attach call `dispatched` also
 * carries, so it does not earn a dedicated claim column the way
 * `Shipment.waybillRelayedAt` does).
 *
 * `'in-progress'` (work accepted / picking) is vocabulary-only in this slice
 * — every adapter maps or declines it, but nothing fires it yet. This mirrors
 * the programme's established posture of shipping a seam ahead of its
 * consumer (`fulfillment-progress.service.interface.ts`'s own header states
 * the same thing for its `'picked'` event): the natural future caller is
 * #2400's fulfilment-progress ingestion the day it needs to relay picking
 * status outward, which is a decision for that slice, not this one.
 *
 * `'paid'` (#3963) tells a destination shop that an order it holds as unpaid
 * has since been paid at the source. It is a payment fact, not a fulfilment
 * one, so it never reuses `'in-progress'`: on PrestaShop that event maps to a
 * paid order state, and firing it for a cash-on-delivery order would book money
 * nobody received. Core decides WHETHER to send it (cash on delivery,
 * cancellation, refunds, created-paid) in `payment-writeback.types.ts`; the
 * adapter only decides HOW its platform expresses paid, and declines a state it
 * must not move backwards from.
 */
export const OrderLifecycleEventTypeValues = [
  'dispatched',
  'cancelled',
  'delivered',
  'in-progress',
  'paid',
] as const;
export type OrderLifecycleEventType = (typeof OrderLifecycleEventTypeValues)[number];

/**
 * A lifecycle event targeted at a single participant. `externalOrderId` is the
 * participant's own external order id, resolved upstream by the relay (the
 * adapter performs no identifier mapping).
 *
 * **Exhaustiveness discipline (#2286).** Adding a member here is a breaking
 * change for every in-tree consumer, and that is deliberate: each one branches
 * with `switch (event.type)` over a `default:` arm that binds the narrowed value
 * to `never`, so an unhandled member is a **compile** error rather than a
 * runtime fall-through into whichever arm happened to be last. Before #2286 the
 * consumers used two-arm `if/else`, so a third member would have compiled
 * cleanly and been relayed to every participant *as a cancellation*.
 *
 * A new member therefore requires updating, in the same change: the relay
 * (`OrderLifecycleRelayService`) and the four `OrderStatusWriteback` adapters
 * (Allegro, Erli, PrestaShop, WooCommerce). `OrderLifecycleRelayInput.event` is
 * derived from this union rather than restated, so the widening reaches the
 * relay too.
 *
 * **Port-boundary exception (ADR-055 forward-compat).** The adapters' `default:`
 * arms keep the `never` binding for the compile break but still *return*
 * `{ outcome: 'unsupported' }` instead of throwing — an out-of-tree adapter
 * compiled against an older copy of this union must degrade to a surfaced no-op,
 * never take down a relay fan-out. The relay's own default throws (`assertNever`),
 * because a member it cannot map is an in-tree defect, not a third-party one.
 */
export type OrderLifecycleEvent =
  | {
      type: 'dispatched';
      externalOrderId: string;
      trackingNumber?: string;
      carrier?: DispatchCarrierHint;
    }
  | {
      type: 'cancelled';
      externalOrderId: string;
      reason?: string;
    }
  | {
      type: 'delivered';
      externalOrderId: string;
      /** The carrier's own delivery instant, when known — never OL's clock. */
      deliveredAt?: Date;
    }
  | {
      type: 'in-progress';
      externalOrderId: string;
    }
  | {
      type: 'paid';
      externalOrderId: string;
      /** Amount the buyer paid at the source, in `currency`. Used for the shop note and payment record. */
      amount: number;
      currency: string;
      /** The source's own payment instant, when known - never OL's clock (#2336). */
      paidAt?: Date;
      /** Display name of the channel the money was paid on, e.g. "Allegro". For an operator-readable note. */
      paidOn: string;
    };

/**
 * Outcome of a single writeback attempt against one participant.
 * - `applied`     — the participant accepted and applied the event.
 * - `unsupported` — the participant cannot express this event (e.g. no cancel
 *   verb); a no-op, surfaced (not silent).
 * - `rejected`    — the participant refused the event (e.g. cancel after the
 *   order already shipped) or the write failed business-side.
 */
export const OrderWritebackOutcomeValues = ['applied', 'unsupported', 'rejected'] as const;
export type OrderWritebackOutcome = (typeof OrderWritebackOutcomeValues)[number];

/**
 * How much of an `applied` writeback actually reached the participant (#3540).
 *
 * - `channel`    - the participant's own system now carries the fact (the
 *   ordinary meaning of `applied`, and what an absent value means).
 * - `stock-only` - OpenLinker did the compensating work it could (a stock
 *   restore) but the participant has no confirmed verb to record the event
 *   itself, so the channel still shows the order as live. Erli's `cancelled` is
 *   the one case today. A caller that tells an operator "the channel was
 *   notified" must read this, not just `outcome`.
 */
export const OrderWritebackScopeValues = ['channel', 'stock-only'] as const;
export type OrderWritebackScope = (typeof OrderWritebackScopeValues)[number];

/**
 * Why an `applied` write is still not the whole fact on the channel (#4448), so
 * the operator is told instead of reading a plain success:
 * - `carrier-not-mapped`: the tracking number is on the order, but under a
 *   generic carrier (no delivery-method mapping), so the order names no real
 *   courier and has no tracking link.
 * - `tracking-not-recorded`: the status moved, but the channel had nowhere to
 *   put the tracking number.
 * - `status-not-changed`: the tracking number landed, but moving the order to
 *   the operator's configured "shipped" status failed (the status may have been
 *   deleted in the shop). Reported as applied so the shipment is not retried
 *   for a parcel that already exists (#4465).
 */
export const OrderWritebackWarningValues = [
  'carrier-not-mapped',
  'tracking-not-recorded',
  'status-not-changed',
] as const;
export type OrderWritebackWarning = (typeof OrderWritebackWarningValues)[number];

export interface OrderWritebackResult {
  outcome: OrderWritebackOutcome;
  /** `applied` only: the write landed, but see {@link OrderWritebackWarning}. */
  warning?: OrderWritebackWarning;
  /** Operator-readable reason — required for `unsupported` / `rejected`. */
  detail?: string;
  /** Reach of an `applied` outcome; absent means `channel`. See {@link OrderWritebackScope}. */
  scope?: OrderWritebackScope;
  /**
   * `rejected` only: the failure was transport-level (timeout, 5xx, reset), so the
   * participant never answered and may have applied the write. Lets an adapter that
   * catches its own errors give the relay the same signal a thrown error does.
   */
  transient?: boolean;
}
