/**
 * Order Lifecycle Relay Service Interface
 *
 * The Posture-A lifecycle relay (#1157 / ADR-027): propagates a lifecycle event
 * authored by one participant of an order to the order's *other* participants,
 * via the single `OrderStatusWriteback` capability (guard-dispatched, no
 * platform-type branching). Best-effort — OL owns no canonical status; it
 * forwards facts authored by authoritative systems and reports a per-target
 * outcome (it never throws on a single participant's failure).
 *
 * @module libs/core/src/orders/application/interfaces
 * @see {@link OrderStatusWriteback} for the per-participant writeback contract
 */
import type {
  OrderLifecycleEvent,
  OrderWritebackOutcome,
  OrderWritebackScope,
  OrderWritebackWarning,
} from '../../domain/types/order-lifecycle-event.types';

/**
 * The relay-facing projection of {@link OrderLifecycleEvent}: the same union,
 * minus the per-participant `externalOrderId` the relay resolves itself.
 *
 * **Derived, never restated (#2286).** This union used to be hand-written, so a
 * new `OrderLifecycleEvent` member did not widen the relay input and the relay's
 * own branch kept compiling — defeating the exhaustiveness guard everywhere else.
 * The distribution over the union (rather than a plain `Omit`) is what preserves
 * the discriminated shape: a non-distributed `Omit` would collapse the members
 * into one object with optional fields, which narrows on `type` but no longer
 * fails to compile when a member is added.
 */
export type OrderLifecycleRelayEvent<E = OrderLifecycleEvent> = E extends unknown
  ? Omit<E, 'externalOrderId'>
  : never;

/**
 * A lifecycle event to relay, keyed on the internal order. The relay resolves
 * each target participant's own `externalOrderId`, so the caller supplies only
 * the neutral event + its payload.
 */
export interface OrderLifecycleRelayInput {
  internalOrderId: string;
  /** The participant that authored the event — excluded from the targets (self-echo suppression at the participant level). */
  originConnectionId: string;
  /**
   * The connection that AUTHORED the event, when the caller knows it and it is not
   * the same thing as `originConnectionId` (#2401, DESIGN §5.5).
   *
   * **Absent reproduces today's exclusion set exactly** — origin only — so no
   * existing caller changes behaviour. Present, it is UNIONED with the origin.
   *
   * It is not redundant with `originConnectionId`, because that field is not an
   * authorship claim in practice: `ShipmentDispatchNotificationService` passes the
   * CARRIER connection and `relay-status-to-source-executor` passes the sentinel
   * `'openlinker:automation'`, both non-participants chosen precisely to exclude
   * nothing. A caller that genuinely knows who authored the fact can now say so.
   *
   * The case this exists for: a fulfilment work dispatched by a 3PL that is ALSO a
   * participant of the order (a marketplace that fulfils its own orders). Without
   * this, a `dispatched` relay tells the 3PL that just shipped the parcel that the
   * parcel shipped.
   */
  authoredByConnectionId?: string;
  /**
   * Restrict the fan-out to these participant connections (#3540). Absent means
   * every participant not excluded above - today's behaviour, unchanged.
   *
   * Applied AFTER the exclusions, so it can only narrow. It exists so an
   * operator-initiated cancel can tell the SOURCE first, learn whether the
   * channel accepted, and only then tell the remaining participants; with the
   * exclusion set alone it would have to enumerate every other connection.
   */
  onlyConnectionIds?: readonly string[];
  /**
   * Store each target's outcome as the order's shipping notice (#4384). Honoured
   * only for a `dispatched` event; any other event ignores it, so no other relay
   * can write the column. Recording is best effort and never changes the result.
   */
  recordShippingNotice?: true;
  event: OrderLifecycleRelayEvent;
}

/**
 * Why an `unsupported` target was skipped (#1947).
 *
 * `outcome: 'unsupported'` conflates two conditions a caller must treat
 * differently, and until now they were distinguishable only by a free-text
 * `detail` string:
 *
 * - `no-capability` — STRUCTURAL. This participant exposes no order-writeback
 *   capability (or has it deliberately gated off). There is nothing to retry;
 *   waiting will not help.
 * - `adapter-unresolved` — TRANSIENT. The adapter could not be constructed:
 *   connection disabled, not found, credentials unresolvable. The same call may
 *   well succeed after a re-auth, so a caller that keys durable state on the
 *   outcome must NOT record this as "done".
 *
 * Deliberately a separate field rather than two new `OrderWritebackOutcome`
 * values: that union is the adapter-facing contract, and a new value there would
 * silently fall into existing `default:`/`switch` arms — notably
 * `ShipmentDispatchNotificationService.resolveSourceOutcome`, whose default maps
 * to `'absent'` and advances the shipment past its at-most-once gate.
 */
export const OrderWritebackUnsupportedReasonValues = [
  'no-capability',
  'adapter-unresolved',
] as const;
export type OrderWritebackUnsupportedReason =
  (typeof OrderWritebackUnsupportedReasonValues)[number];

export interface OrderLifecycleRelayTargetResult {
  connectionId: string;
  outcome: OrderWritebackOutcome;
  detail?: string;
  /** Echoed from an `applied` adapter result (#4448). */
  warning?: OrderWritebackWarning;
  /** Echoed from the adapter's result (#3540); absent means the channel carries the fact. */
  scope?: OrderWritebackScope;
  /**
   * Set on EVERY `unsupported` outcome (#3526) — populated by the RELAY, never
   * the adapter, since `OrderWritebackResult` carries no reason field of its
   * own. Two of the three ways to land here are the relay's own: it cannot
   * resolve an adapter for the connection (`adapter-unresolved`, TRANSIENT) or
   * the connection exposes no order-writeback capability at all
   * (`no-capability`, STRUCTURAL). The third is an in-tree adapter's own
   * `default:` decline of a specific event kind its platform cannot express —
   * `writeToTarget` defaults THAT to `no-capability` too, because "this
   * platform cannot show this state" is the same fact whether the capability
   * is entirely absent or merely declines one event. Still OPTIONAL on the
   * type for an out-of-tree adapter compiled against an older port (ADR-055
   * forward-compat), but every in-tree path now sets it — a consumer that
   * still branches on `undefined` degrades to treating it as structural,
   * never as transient.
   */
  unsupportedReason?: OrderWritebackUnsupportedReason;
  /**
   * True when the adapter THREW instead of returning a result (B-16, #3540).
   *
   * A thrown error (timeout, 5xx, connection reset) is reported as
   * `outcome: 'rejected'` for every pre-existing caller, and that meaning is
   * unchanged. But it is NOT a refusal: the channel never said no, and may have
   * applied the write before the connection dropped. A caller that must tell "the
   * channel declined" from "we do not know" (the operator cancel) reads this flag;
   * a caller that ignores it behaves exactly as before. Absent means the adapter
   * returned an answer.
   */
  adapterThrew?: boolean;
}

export interface OrderLifecycleRelayResult {
  targets: OrderLifecycleRelayTargetResult[];
}

export interface IOrderLifecycleRelayService {
  relay(input: OrderLifecycleRelayInput): Promise<OrderLifecycleRelayResult>;
}
