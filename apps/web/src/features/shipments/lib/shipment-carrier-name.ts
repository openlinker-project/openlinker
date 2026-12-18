/**
 * Shipment carrier name (#4501)
 *
 * Which name a shipment's chip and label card show. A single-carrier
 * connection is named after the connection the operator set up. A broker
 * connection buys from several carriers, so its connection name ("Furgonetka")
 * would hide the carrier that actually carries the parcel: there the real
 * carrier leads and the connection follows as secondary text.
 *
 * @module apps/web/src/features/shipments/lib
 */
import { getMessages, interpolate } from '../../../shared/i18n';
import { getCarrierDisplayName } from './carrier-tracking-url';

export interface ShipmentCarrierNameInput {
  /** The shipment's kebab-case carrier, or null when it has none yet. */
  readonly carrier: string | null;
  /** The shipping connection's own name, or null when it is unknown. */
  readonly connectionName: string | null;
  /** The shipping connection's platform declares itself a broker. */
  readonly broker: boolean;
}

export function resolveShipmentCarrierName(input: ShipmentCarrierNameInput): string | null {
  const carrierName = getCarrierDisplayName(input.carrier);
  if (!input.broker || carrierName === null) {
    return input.connectionName ?? carrierName;
  }
  if (input.connectionName === null || input.connectionName === carrierName) {
    return carrierName;
  }
  return interpolate(getMessages('shipments').brokeredCarrier.via, {
    carrier: carrierName,
    connection: input.connectionName,
  });
}
