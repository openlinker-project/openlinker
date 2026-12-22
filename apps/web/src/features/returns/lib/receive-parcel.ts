/**
 * Receive parcel - what a parcel is called on the bench (#4624 E3)
 *
 * @module apps/web/src/features/returns/lib
 */
import { interpolate, type PluralFn, type PluralForms } from '../../../shared/i18n';
import type { ReturnReceiveView } from '../api/return-receive.api';
import { checkUnits } from './receive-units';

export { expectedUnits, linesToCheck } from './receive-units';

/**
 * "Kubek, 2 szt." for one product, "Koszulka i 3 inne" for several, counting
 * a bundle's components as the products they are.
 */
export function parcelTitle(
  view: ReturnReceiveView,
  copy: { title: PluralForms; titleQty: string },
  plural: PluralFn
): string {
  const units = checkUnits(view);
  const first = units[0];
  const name = first?.name ?? view.lines[0]?.name ?? view.displayNumber;
  if (units.length > 1)
    return plural(units.length - 1, copy.title, { name, count: units.length - 1 });
  return first && first.qty > 1 ? interpolate(copy.titleQty, { name, count: first.qty }) : name;
}
