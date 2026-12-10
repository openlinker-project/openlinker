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
 *   this one takes its place, including in the sales channel.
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
 * Whether this shipment's dispatch/waybill/delivered events go to the order's
 * participants. A second parcel does not: the channel keeps the first number,
 * and a second "dispatched" would either overwrite it or repeat a status the
 * channel already has.
 */
export function relaysToParticipants(shipment: Pick<Shipment, 'labelReason'>): boolean {
  return shipment.labelReason !== 'second-parcel';
}
