/**
 * Shipment Dispatch Notification Types
 *
 * Input/result contract for `IShipmentDispatchNotificationService.notifyDispatched`
 * (#837, spec step 5). Inline unions (not `as const`) — this is an internal
 * service result, not a wire/DB type, mirroring `ShipmentDispatchResult`. Since
 * #1168 the cross-system writes run through the lifecycle relay; these outcomes
 * are re-labelled from the relay's role-agnostic per-target results.
 *
 * @module libs/core/src/shipping/application/types
 */
import type { DoNotSendReason } from '@openlinker/core/orders';
import type { TrackingNoticeMoment } from '../../domain/types/dispatch-notification.types';

export interface ShipmentDispatchNotificationInput {
  /** Internal Shipment id (`ol_shipment_*`) that has reached `generated`. */
  shipmentId: string;
  /**
   * Which moment triggered this call (#4465). `on-label` - the label was just
   * bought - tells only the participants that chose `on-label`. `on-handover`
   * (default) - the carrier reported the pickup or the operator clicked "Mark
   * dispatched" - tells every participant, whatever it chose.
   */
  moment?: TrackingNoticeMoment;
  /**
   * An operator says they are handing the parcel over. Refused while its order
   * stops it (#4664). Left out by every automatic caller: a carrier that reports
   * a pickup states a fact, and refusing to record it would hide the parcel.
   */
  byOperator?: true;
}

/** Source mark-sent: `absent` = no source / source has no writeback capability. */
export type DispatchNotificationSourceOutcome = 'ok' | 'failed' | 'absent';

/** Per-destination fulfillment update (best-effort). */
export interface DispatchNotificationDestinationOutcome {
  connectionId: string;
  status: 'ok' | 'failed' | 'unsupported';
}

/**
 * Per-target outcome. `source` is the order-source writeback; `destinations`
 * are the per-OMP fulfillment updates (best-effort). `outcome` is the top-level
 * disposition. Both are re-labelled from the lifecycle relay's per-target
 * results by connection id (#1168).
 */
export interface ShipmentDispatchNotificationResult {
  shipmentId: string;
  /**
   * - `notified` — the shipment was `generated` and the notify ran.
   * - `skipped-not-generated` — the status-gate skipped it (already dispatched/terminal).
   * - `skipped-inbound` — the shipment is a RETURN (#2373 `direction`), so there is
   *   nothing to tell the order's source: a return label moving goods back to the
   *   seller is not the seller dispatching the order. Reported rather than silently
   *   folded into `skipped-not-generated`, because the two say different things to
   *   an operator reading a job result — one is "already done", this one is "never
   *   applicable". See the guard's own comment at the call site for why this is
   *   checked here rather than relied on upstream.
   * - `skipped-awaiting-handover` - a label-time call found no participant that
   *   wants to be told at label time (#4465); they are told at handover.
   * - `do-not-send` - an operator's call refused because of `doNotSend` (#4664).
   * - `shipment-not-found` — no shipment for the id.
   */
  outcome:
    | 'notified'
    | 'skipped-not-generated'
    | 'skipped-inbound'
    | 'skipped-awaiting-handover'
    | 'do-not-send'
    | 'shipment-not-found';
  /** Set with `do-not-send` only. */
  doNotSend?: DoNotSendReason;
  source: DispatchNotificationSourceOutcome;
  /**
   * The parcel left and is `dispatched`, but the order's source could not be
   * told. The status sync repeats the notice, so the caller does not have to.
   */
  noticeOwed?: true;
  destinations: ReadonlyArray<DispatchNotificationDestinationOutcome>;
}
