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
export function groupAwaitingHandover(items: readonly Shipment[]): HandoverGroup[] {
  const groups = new Map<string, HandoverGroup>();
  for (const shipment of items) {
    const key = handoverGroupKey(shipment.connectionId, shipment.carrier);
    const group = groups.get(key);
    if (group) group.shipments.push(shipment);
    else groups.set(key, { key, connectionId: shipment.connectionId, carrier: shipment.carrier, shipments: [shipment] });
  }
  return [...groups.values()];
}
