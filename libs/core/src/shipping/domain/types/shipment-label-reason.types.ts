/**
 * Shipment Label Reason Types
 *
 * Why an order got ONE MORE label after its first one (#4467). `null` on a
 * shipment means it is the order's ordinary label - every shipment created
 * before this field, and every first label since.
 *
 * - `second-parcel`: the goods ship in another box next to the first one. The
 *   first label stays live and stays the number the sales channel knows; this
 *   one is never relayed to the order's participants.
 * - `replacement`: the previous label was cancelled at the carrier first and
 *   this one takes its place, including in the sales channel. A label that
 *   replaces a second parcel is itself a second parcel (see
 *   `resolveReplacementReason`), so the channel never hears of it either.
 *
 * @module libs/core/src/shipping/domain/types
 */

import type { Shipment } from '../entities/shipment.entity';

export const ShipmentLabelReasonValues = ['second-parcel', 'replacement'] as const;
export type ShipmentLabelReason = (typeof ShipmentLabelReasonValues)[number];

export function isShipmentLabelReason(value: unknown): value is ShipmentLabelReason {
  return typeof value === 'string' && (ShipmentLabelReasonValues as readonly string[]).includes(value);
}

/**
 * The reason a replacement of `replaced` is stored with (#4467 review). The
 * "never relayed" property belongs to the PARCEL, not to one label of it: a
 * replacement of a second parcel is still that second parcel, and relaying it
 * would overwrite or add to the first parcel's number in the sales channel.
 */
export function resolveReplacementReason(
  replaced: Pick<Shipment, 'labelReason'>,
): ShipmentLabelReason {
  return replaced.labelReason === 'second-parcel' ? 'second-parcel' : 'replacement';
}

/**
 * Whether this shipment's dispatch/waybill/delivered events go to the order's
 * participants. A second parcel does not: the channel keeps the first number,
 * and a second "dispatched" would either overwrite it or repeat a status the
 * channel already has. A superseded label does not either: its replacement's
 * number is the one the channel should have.
 */
export function relaysToParticipants(
  shipment: Pick<Shipment, 'labelReason' | 'supersededAt'>,
): boolean {
  return shipment.labelReason !== 'second-parcel' && !shipment.supersededAt;
}

/**
 * Whether this shipment still counts for its order (#4467). A label a
 * replacement took over from stays at the carrier but must not keep the order
 * "in progress" or be offered as the order's active label.
 */
export function countsForOrder(shipment: Pick<Shipment, 'supersededAt'>): boolean {
  return !shipment.supersededAt;
}
