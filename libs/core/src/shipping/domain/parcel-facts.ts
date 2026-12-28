/**
 * Parcel Facts (#4662)
 *
 * A shipment as the plain facts the display-status rule reads. Shipping owns the
 * carrier vocabulary, so the code prefixes are read here and not in the rule.
 *
 * @module libs/core/src/shipping/domain
 */
import type { ParcelFacts } from '@openlinker/core/orders';

import type { Shipment } from './entities/shipment.entity';
import { deriveRetryabilityClass } from './provider-code-retryability';
import {
  trackingExceptionProviderCode,
  TrackingExceptionValues,
} from './types/tracking-snapshot.types';

/** InPost names the refused field without its parent. The sender comes from the connection, so these are the buyer's. */
const RECIPIENT_FIELDS: ReadonlySet<string> = new Set(['phone', 'email', 'post_code', 'address']);

/**
 * What the carrier refused, in one line: `field: reason` when it named a field,
 * since the message beside it then only says "there are validation errors".
 */
export function carrierRefusalText(
  shipment: Pick<Shipment, 'errorMessage' | 'providerFieldErrors'>
): string | null {
  const [field, reasons] =
    Object.entries(shipment.providerFieldErrors ?? {}).find(([, r]) => r.length > 0) ?? [];
  if (field === undefined || reasons === undefined) return shipment.errorMessage;
  return `${RECIPIENT_FIELDS.has(field) ? `receiver.${field}` : field}: ${reasons.join(', ')}`;
}

export function toParcelFacts(
  shipment: Pick<
    Shipment,
    | 'id'
    | 'status'
    | 'direction'
    | 'providerCode'
    | 'errorMessage'
    | 'providerFieldErrors'
    | 'supersededAt'
    | 'labelReason'
    | 'replacesShipmentId'
    | 'createdAt'
  >
): ParcelFacts {
  const { providerCode } = shipment;
  return {
    id: shipment.id,
    status: shipment.status,
    direction: shipment.direction,
    exception:
      TrackingExceptionValues.find((e) => trackingExceptionProviderCode(e) === providerCode) ??
      null,
    // A lost connection or an outage is not a refusal. No code at all is the same doubt.
    labelInDoubt: providerCode === null || deriveRetryabilityClass(providerCode) === 'transient',
    errorMessage: carrierRefusalText(shipment),
    superseded: shipment.supersededAt !== null,
    secondParcel: shipment.labelReason === 'second-parcel',
    replacesShipmentId: shipment.replacesShipmentId,
    createdAt: shipment.createdAt,
  };
}
