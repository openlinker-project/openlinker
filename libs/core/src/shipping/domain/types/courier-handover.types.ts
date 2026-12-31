/**
 * Courier Handover Types (#831)
 *
 * "I gave these parcels to the courier" is its own fact, kept apart from the
 * shipment status: with a channel told at label time a parcel is already
 * `dispatched` seconds after the label, yet it is still on the seller's desk.
 *
 * @module libs/core/src/shipping/domain/types
 */

import type { DoNotSendReason } from '@openlinker/core/orders';

/** What became of one parcel the operator asked to hand over. */
export const HandoverShipmentOutcomeValues = [
  'handed-over',
  'already-handed-over',
  'not-eligible',
  'do-not-send',
  'other-connection',
  'not-found',
] as const;
export type HandoverShipmentOutcome = (typeof HandoverShipmentOutcomeValues)[number];

export interface HandoverShipmentResult {
  shipmentId: string;
  outcome: HandoverShipmentOutcome;
  /** Why the parcel must stay, with `do-not-send` only (#4664). */
  doNotSend?: DoNotSendReason;
  /** A sales-channel notice was queued for this parcel (it was still `generated`). */
  relayQueued: boolean;
}

/** One parcel on a listed handover: enough to read the waybill and open its order. */
export interface HandoverParcel {
  shipmentId: string;
  trackingNumber: string | null;
  orderId: string;
}
