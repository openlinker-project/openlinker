/**
 * Tracking Exception
 *
 * What a carrier reported beyond the status (#4517). Core stores it on the
 * shipment's `providerCode` as `tracking.<exception>`, apart from a label
 * refusal's own code, so the card can tell a parcel sent back from a label
 * that was never bought.
 *
 * @module features/shipments/lib
 */

export type TrackingException = 'delivery-problem' | 'returned';

const PREFIX = 'tracking.';

export function readTrackingException(providerCode: string | null | undefined): TrackingException | null {
  if (providerCode === `${PREFIX}returned`) return 'returned';
  if (providerCode === `${PREFIX}delivery-problem`) return 'delivery-problem';
  return null;
}
