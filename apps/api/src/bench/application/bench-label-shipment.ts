/**
 * Which shipment is a box's label (#4334)
 *
 * A work can hold several shipments over its life: a refused attempt, a label
 * that was voided, its replacement. The label the bench shows, prints and
 * counts as "on the box" is decided here, once, so the documents read, the
 * print route and the unlabelled list cannot name different shipments.
 *
 * Pure: no I/O, no clock.
 *
 * @module apps/api/src/bench/application
 */
import { SHIPMENT_STATUS, type Shipment } from '@openlinker/core/shipping';

export type BenchLabelReading =
  | { readonly kind: 'none' }
  /** A live label with a carrier shipment behind it. */
  | { readonly kind: 'ready'; readonly shipment: Shipment }
  /** Being bought: no carrier shipment, no failure, still a draft. */
  | { readonly kind: 'purchasing'; readonly shipment: Shipment }
  /** The carrier refused, or the attempt failed. */
  | { readonly kind: 'failed'; readonly shipment: Shipment }
  /** The newest label was voided. `in-doubt` when the carrier never confirmed it. */
  | {
      readonly kind: 'voided';
      readonly voidState: 'confirmed' | 'in-doubt';
      readonly shipment: Shipment;
    };

const newestFirst = (a: Shipment, b: Shipment): number =>
  b.createdAt.getTime() - a.createdAt.getTime();

export function readBenchLabel(shipments: readonly Shipment[]): BenchLabelReading {
  if (shipments.length === 0) return { kind: 'none' };
  const sorted = [...shipments].sort(newestFirst);

  // The newest shipment that is not cancelled decides: a replaced label's
  // successor is newer than the void one it replaced, and a void one never wins
  // over a live one whatever its age.
  const live = sorted.find((shipment) => shipment.status !== SHIPMENT_STATUS.Cancelled);
  if (live !== undefined) {
    if (live.voidInDoubtAt !== null) {
      return { kind: 'voided', voidState: 'in-doubt', shipment: live };
    }
    if (live.providerShipmentId !== null) return { kind: 'ready', shipment: live };
    if (live.failedAt === null && live.status === SHIPMENT_STATUS.Draft) {
      return { kind: 'purchasing', shipment: live };
    }
    return { kind: 'failed', shipment: live };
  }

  return { kind: 'voided', voidState: 'confirmed', shipment: sorted[0] };
}
