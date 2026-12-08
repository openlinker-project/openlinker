/**
 * DHL Parcel shipment details
 *
 * The DHL-specific facts on the order's label card: the service, cash on delivery,
 * the DHL shipment number and what DHL's handover protocol covers. Content only -
 * the host owns the "Details from DHL" disclosure.
 *
 * @module plugins/dhl/components
 */
import type { ReactElement } from 'react';
import type { ShipmentDetailsSectionProps } from '../../../shared/plugins';
import { useFormat } from '../../../shared/i18n';
import { FactList, type FactRow } from '../../../shared/ui';
import { useDhlMessages } from '../messages';

export function DhlShipmentDetailsSection({
  shipment,
}: ShipmentDetailsSectionProps): ReactElement {
  const copy = useDhlMessages().dhlShipmentDetails;
  const format = useFormat();
  const rows: FactRow[] = [
    {
      key: 'service',
      label: copy.service,
      value: shipment.serviceCode ? shipment.serviceCode : copy.notStored,
      muted: !shipment.serviceCode,
    },
    {
      key: 'cod',
      label: copy.cod,
      value:
        shipment.cashOnDelivery == null
          ? copy.none
          : format.money(shipment.cashOnDelivery.amount, shipment.cashOnDelivery.currency),
      muted: shipment.cashOnDelivery == null,
    },
    {
      key: 'reference',
      label: copy.reference,
      value: shipment.providerShipmentId ? <code>{shipment.providerShipmentId}</code> : copy.notStored,
      muted: !shipment.providerShipmentId,
    },
    // DHL's getPnp reports the whole account's day, not the shipments the operator picked.
    { key: 'protocol', label: copy.protocol, value: copy.protocolScope, muted: true },
  ];
  return <FactList rows={rows} bare />;
}
