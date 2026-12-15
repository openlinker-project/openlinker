/**
 * Codes a courier-handover scan may match (#831)
 *
 * A scanned or typed code may be the waybill, the provider's shipment id or the
 * order number. The panel matches its own parcels with these, and the page uses
 * the same rule to tell "this is another carrier's parcel" from "unknown".
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { Shipment } from '../api/shipments.types';

/** One spelling for a code: trimmed, lower case, no leading `#` (order numbers are often typed with one). */
export function normalizeHandoverCode(raw: string): string {
  return raw.trim().toLowerCase().replace(/^#/, '');
}

/** What a scanned or typed code may match: the waybill, the provider id or the order number. */
export function codesOf(s: Shipment): string[] {
  return [s.trackingNumber, s.providerShipmentId, s.orderSummary?.orderNumber]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map(normalizeHandoverCode);
}
