/**
 * DPD shipment details (#4326)
 *
 * The DPD-specific facts on the order's label card: the service, cash on delivery
 * and the carrier's reference. Content only - the host owns the "Details from
 * DPD" disclosure.
 *
 * @module plugins/dpd/components
 */
import type { ReactElement } from 'react';
import type { ShipmentDetailsSectionProps } from '../../../shared/plugins';
import { useFormat } from '../../../shared/i18n';
import { FactList, type FactRow } from '../../../shared/ui';
import { useDpdMessages } from '../messages';

export function DpdShipmentDetailsSection({
  shipment,
}: ShipmentDetailsSectionProps): ReactElement {
  const copy = useDpdMessages().dpdShipmentDetails;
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
      value: shipment.providerShipmentId ? <code>{shipment.providerShipmentId}</code> : '—',
      muted: !shipment.providerShipmentId,
    },
  ];
  return <FactList rows={rows} bare />;
}
