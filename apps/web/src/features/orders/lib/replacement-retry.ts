/**
 * Replacement Retry (#4467)
 *
 * Labels a replacement may still be bought for: the old label was cancelled at
 * the carrier, the new one failed, and no other label took its place - linked
 * to it or bought later without a link. Mirrors
 * the backend's `findReplacementAwaitingRetry`, which accepts exactly these as
 * `replacesShipmentId`, so the dialog offers a retry the server will run.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { Shipment } from '../../shipments';

export function replacementsAwaitingRetry(shipments: readonly Shipment[]): Shipment[] {
  return shipments.filter((target) => {
    if (target.status !== 'cancelled') return false;
    const attempts = shipments.filter((s) => s.replacesShipmentId === target.id);
    const failed = attempts.filter((s) => s.providerShipmentId === null);
    if (failed.length === 0 || attempts.some((s) => s.providerShipmentId !== null)) return false;
    // A later label with no link to the target took its place too (#4538 review).
    const lastFailure = Math.max(...failed.map((s) => Date.parse(s.createdAt)));
    return !shipments.some(
      (s) =>
        s.status !== 'cancelled' &&
        s.providerShipmentId !== null &&
        s.labelReason !== 'second-parcel' &&
        !s.supersededAt &&
        Date.parse(s.createdAt) > lastFailure
    );
  });
}
