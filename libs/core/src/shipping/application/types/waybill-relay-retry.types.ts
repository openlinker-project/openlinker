/**
 * Waybill Relay Retry Types (#4464)
 *
 * What an operator-requested "send the tracking number again" did for one
 * order. The outcome the operator sees is NOT carried here: every path the
 * retry takes records its answer in the order's shipping notice, which the
 * page re-reads.
 *
 * @module libs/core/src/shipping/application/types
 */

/** How one shipment was retried. */
export const WaybillRelayRetryPathValues = [
  /** The poll held the number back after a failure; the carrier is read again. */
  'tracking-poll',
  /** The number is stored and its relay failed or was given up on; re-sent under the claim. */
  'waybill',
] as const;

export type WaybillRelayRetryPath = (typeof WaybillRelayRetryPathValues)[number];

export interface WaybillRelayRetryResult {
  /** One entry per shipment that was retried; empty when nothing was owed. */
  readonly retried: ReadonlyArray<{
    readonly shipmentId: string;
    readonly path: WaybillRelayRetryPath;
  }>;
}
