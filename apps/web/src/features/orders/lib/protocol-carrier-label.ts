/**
 * Protocol carrier label (#4501)
 *
 * The bulk-dispatch result offers one handover protocol per shipping
 * connection. A broker connection groups shipments from several carriers, so
 * the button names every distinct carrier in its group ("DPD, UPS"), in the
 * order they first appear, instead of only the first one.
 *
 * @module apps/web/src/features/orders/lib
 */
import { getCarrierDisplayName } from '../../shipments';

export function describeProtocolCarriers(
  carriers: readonly (string | null)[],
  fallback: string,
): string {
  const names: string[] = [];
  for (const carrier of carriers) {
    const name = getCarrierDisplayName(carrier);
    if (name !== null && !names.includes(name)) names.push(name);
  }
  return names.length === 0 ? fallback : names.join(', ');
}
