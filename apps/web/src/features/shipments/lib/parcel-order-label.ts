/**
 * How a parcel's order is named in the courier panels (#831): its number, or,
 * for an order that has none, its first product. The internal id is only the
 * last resort - a shortened UUID tells the person at the desk nothing.
 */
import { formatOrderRef } from '../../orders';
import type { Shipment } from '../api/shipments.types';

export function parcelOrderLabel(parcel: Shipment): string {
  const summary = parcel.orderSummary;
  if (summary?.orderNumber) return formatOrderRef(summary.orderNumber);
  return summary?.firstItemName ?? formatOrderRef(parcel.orderId);
}
