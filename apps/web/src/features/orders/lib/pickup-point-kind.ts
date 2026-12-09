/**
 * Pickup Point Kind (#1433, #4526)
 *
 * The name of an InPost pickup point's kind, from the snapshot's `pointType`:
 * a parcel locker (`apm`) is a Paczkomat, a shop counter (`pop`) a PaczkoPunkt.
 * These are InPost's own product names, so they are not translated. An absent
 * or unknown type has no kind name.
 *
 * @module apps/web/src/features/orders/lib
 */
import type { ParsedOrderPickupPoint } from '../api/order-snapshot.schema';

export type PickupPointKindLabel = 'Paczkomat' | 'PaczkoPunkt';

export function pickupPointKindLabel(
  pointType: ParsedOrderPickupPoint['pointType'],
): PickupPointKindLabel | null {
  if (pointType === 'pop') return 'PaczkoPunkt';
  if (pointType === 'apm') return 'Paczkomat';
  return null;
}
