/**
 * Replacement Retry (#4467)
 *
 * Labels a replacement may still be bought for: the old label was cancelled at
 * the carrier, the new one failed, and no other label took its place. Mirrors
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
    return (
      attempts.some((s) => s.providerShipmentId === null) &&
      !attempts.some((s) => s.providerShipmentId !== null)
    );
  });
}
