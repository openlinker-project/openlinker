/**
 * Receive units - what the operator checks one by one (#4624 E3)
 *
 * A return line is one unit to check; a bundle line is one per component, under
 * the bundle's name, because a missing or damaged piece of a set is found piece
 * by piece. Writes still go to the return line (see `receive-plan.ts`).
 *
 * @module apps/web/src/features/returns/lib
 */
import type { ReturnReceiveLine, ReturnReceiveView } from '../api/return-receive.api';

/** Units of a line still expected in a parcel: announced minus already received. */
export function expectedUnits(line: ReturnReceiveLine): number {
  if (line.custodyState === 'not_returned') return 0;
  return Math.max(0, line.quantityAdvised - line.quantityReceived);
}

/** The lines the operator still has to check in this parcel. */
export function linesToCheck(view: ReturnReceiveView): ReturnReceiveLine[] {
  return view.lines.filter((l) => expectedUnits(l) > 0);
}

export interface CheckUnit {
  /** Stable key: the line id, or `lineId:variantId` for a bundle component. */
  key: string;
  /** The return line the writes go to. */
  lineId: string;
  name: string;
  sku: string | null;
  ean: string | null;
  imageUrl: string | null;
  /** Units expected in the parcel. */
  qty: number;
  /** Units on the order, for the over-the-order warning. */
  ordered: number;
  serial: string | null;
  bundle?: { lineId: string; variantId: string; name: string; sets: number };
}

export function checkUnits(view: ReturnReceiveView): CheckUnit[] {
  return view.lines.flatMap((line): CheckUnit[] => {
    const qty = expectedUnits(line);
    if (qty <= 0) return [];
    if (line.components.length === 0) {
      return [
        {
          key: line.id,
          lineId: line.id,
          name: line.name ?? line.sku ?? '',
          sku: line.sku,
          ean: line.ean,
          imageUrl: line.imageUrl,
          qty,
          ordered: line.quantityOrdered ?? qty,
          serial: line.serialNumbers[0] ?? null,
        },
      ];
    }
    return line.components.map((c) => ({
      key: `${line.id}:${c.variantId}`,
      lineId: line.id,
      name: c.name ?? c.sku ?? '',
      sku: c.sku,
      ean: c.ean,
      imageUrl: c.imageUrl,
      qty: Math.max(1, Math.round(c.perUnit * qty)),
      ordered: Math.max(1, Math.round(c.perUnit * (line.quantityOrdered ?? qty))),
      serial: null,
      bundle: { lineId: line.id, variantId: c.variantId, name: line.name ?? '', sets: qty },
    }));
  });
}
