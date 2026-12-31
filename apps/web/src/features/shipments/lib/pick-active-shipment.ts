/**
 * Pick Active Shipment
 *
 * Shared precedence rule for choosing "the" shipment to represent an order
 * when more than one `Shipment` row exists for it (e.g. a cancelled label
 * followed by a re-generated one). Extracted from `OrderShipmentPanel` (#769)
 * so `OrderDetailPage`'s carrier resolution (#1617) uses the identical rule
 * instead of re-deriving its own.
 *
 * @module apps/web/src/features/shipments/lib
 */
import type { Shipment } from '../api/shipments.types';

/**
 * Pick the "active" shipment. In v1 there's at most one non-terminal shipment
 * per order (BE invariant). Prefer the most-recent non-terminal row; fall
 * back to the most-recent terminal one so operators can still see the
 * history of a delivered / cancelled / failed order. `items` is assumed
 * pre-sorted most-recent-first by the API.
 */
export function pickActiveShipment(items: readonly Shipment[] | null): Shipment | null {
  // A return label brings goods back; it is never the order's own parcel (#4661).
  const outbound = (items ?? []).filter((s) => s.direction !== 'return');
  if (outbound.length === 0) return null;
  // #4467: a label a replacement took over from stays at the carrier but is not
  // the order's active label any more. A second parcel is never the order's
  // label while the one the sales channel knows is live: its card (Mark
  // dispatched, cancel) is the one that tells the channel. Mirrors the
  // backend's `findActiveByOrderId`.
  const live = outbound.filter(
    (s) =>
      !s.supersededAt &&
      s.status !== 'delivered' &&
      s.status !== 'failed' &&
      s.status !== 'cancelled',
  );
  return live.find((s) => s.labelReason !== 'second-parcel') ?? live[0] ?? outbound[0];
}
