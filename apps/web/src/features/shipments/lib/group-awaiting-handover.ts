/**
 * Group parcels waiting for the courier into handover cards (#831).
 *
 * One card per (connection, carrier): a protocol covers one carrier account,
 * and one Allegro connection ships with several carriers. A parcel whose
 * carrier is not known yet (Allegro resolves it after the label) gets its own
 * group with `carrier: null` rather than a guessed carrier.
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { Shipment } from '../api/shipments.types';

export interface HandoverGroup {
  key: string;
  connectionId: string;
  carrier: string | null;
  shipments: Shipment[];
}

export function handoverGroupKey(connectionId: string, carrier: string | null): string {
  return `${connectionId}::${carrier ?? ''}`;
}

/** Groups keep the order their first parcel arrived in. */
/**
 * `carrierOf` answers for a parcel that names no carrier: a label bought on a
 * carrier's own account (DHL, InPost, DPD) leaves `carrier` empty, and the
 * account itself is the carrier. Without it one account split into two cards.
 */
export function groupAwaitingHandover(
  items: readonly Shipment[],
  carrierOf: (connectionId: string) => string | null = () => null
): HandoverGroup[] {
  const groups = new Map<string, HandoverGroup>();
  for (const shipment of items) {
    const carrier = shipment.carrier ?? carrierOf(shipment.connectionId);
    const key = handoverGroupKey(shipment.connectionId, carrier);
    const group = groups.get(key);
    if (group) group.shipments.push(shipment);
    else
      groups.set(key, { key, connectionId: shipment.connectionId, carrier, shipments: [shipment] });
  }
  return [...groups.values()];
}
