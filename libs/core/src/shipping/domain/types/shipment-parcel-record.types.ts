/**
 * Shipment Parcel Record
 *
 * The parcel a label was bought with, as persisted on the shipment (#4336).
 * Every field is nullable: a shipment created before the columns existed reads
 * `null` as a whole (no backfill is invented), and a locker shipment names a
 * size but no dimensions, while a courier one names dimensions and a weight.
 *
 * @module libs/core/src/shipping/domain/types
 */
import type { ShipmentParcel } from './shipment-parcel.types';

export interface ShipmentParcelRecord {
  readonly template: string | null;
  readonly lengthMm: number | null;
  readonly widthMm: number | null;
  readonly heightMm: number | null;
  readonly weightGrams: number | null;
}

/** The persisted shape of a dispatch parcel; `null` when it names nothing at all. */
export function toShipmentParcelRecord(
  parcel: ShipmentParcel | null | undefined,
): ShipmentParcelRecord | null {
  if (parcel === null || parcel === undefined) return null;
  const record: ShipmentParcelRecord = {
    template: parcel.template ?? null,
    lengthMm: parcel.dimensions?.length ?? null,
    widthMm: parcel.dimensions?.width ?? null,
    heightMm: parcel.dimensions?.height ?? null,
    weightGrams: parcel.weightGrams ?? null,
  };
  return Object.values(record).every((value) => value === null) ? null : record;
}
