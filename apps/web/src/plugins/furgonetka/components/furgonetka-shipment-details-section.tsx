/**
 * Furgonetka shipment details (#4501)
 *
 * The Furgonetka facts on the order's label card: the service the label was
 * bought for, Furgonetka's own package id (what its panel and support quote),
 * the carrier's waybill and cash on delivery. Content only - the host owns the
 * disclosure and the real carrier's name.
 *
 * @module plugins/furgonetka/components
 */
import type { ReactElement } from 'react';
import type { ShipmentDetailsSectionProps } from '../../../shared/plugins';
import { useFormat } from '../../../shared/i18n';
import { FactList, type FactRow } from '../../../shared/ui';
import { useFurgonetkaMessages } from '../messages';

export function FurgonetkaShipmentDetailsSection({
  shipment,
}: ShipmentDetailsSectionProps): ReactElement {
  const copy = useFurgonetkaMessages().shipmentDetails;
  const format = useFormat();
  const code = (value: string | null | undefined): ReactElement | string =>
    value ? <code>{value}</code> : copy.notStored;
  const rows: FactRow[] = [
    {
      key: 'service',
      label: copy.service,
      value: shipment.serviceCode ? shipment.serviceCode : copy.notStored,
      muted: !shipment.serviceCode,
    },
    {
      key: 'package',
      label: copy.packageId,
      value: code(shipment.providerShipmentId),
      muted: !shipment.providerShipmentId,
    },
    {
      key: 'waybill',
      label: copy.waybill,
      value: code(shipment.trackingNumber),
      muted: !shipment.trackingNumber,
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
  ];
  return <FactList rows={rows} bare />;
}
