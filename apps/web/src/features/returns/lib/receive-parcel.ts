/**
 * Receive parcel - what a parcel is called on the bench (#4624 E3)
 *
 * @module apps/web/src/features/returns/lib
 */
import { interpolate } from '../../../shared/i18n';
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

/** "Kubek, 2 szt." for one line, "Koszulka i 3 inne" for several. */
export function parcelTitle(
  view: ReturnReceiveView,
  copy: { title: string; titleQty: string }
): string {
  const lines = linesToCheck(view).length > 0 ? linesToCheck(view) : view.lines;
  const first = lines[0];
  const name = first?.name ?? first?.sku ?? view.displayNumber;
  if (lines.length > 1) return interpolate(copy.title, { name, count: lines.length - 1 });
  const units = first ? expectedUnits(first) : 0;
  return units > 1 ? interpolate(copy.titleQty, { name, count: units }) : name;
}
