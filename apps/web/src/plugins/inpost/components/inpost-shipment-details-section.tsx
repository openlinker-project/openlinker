/**
 * InPost shipment details (#4326)
 *
 * The InPost-specific facts on the order's label card: the ShipX service code,
 * the carrier's shipment id, the locker or pickup point and cash on delivery.
 * Content only - the host owns the "Details from InPost" disclosure. A fact the
 * shipment does not carry is shown as "not stored", never guessed.
 *
 * @module plugins/inpost/components
 */
import type { ReactElement } from 'react';
import type { ShipmentDetailsSectionProps } from '../../../shared/plugins';
import { useFormat } from '../../../shared/i18n';
import { FactList, type FactRow } from '../../../shared/ui';
import { useInpostMessages } from '../messages';

export function InpostShipmentDetailsSection({
  shipment,
}: ShipmentDetailsSectionProps): ReactElement {
  const copy = useInpostMessages().inpostShipmentDetails;
  const format = useFormat();
  const rows: FactRow[] = [
    {
      key: 'service',
      label: copy.service,
      value: shipment.serviceCode ? <code>{shipment.serviceCode}</code> : copy.notStored,
      muted: !shipment.serviceCode,
    },
    {
      key: 'shipmentId',
      label: copy.shipmentId,
      value: shipment.providerShipmentId ? <code>{shipment.providerShipmentId}</code> : '—',
      muted: !shipment.providerShipmentId,
    },
  ];
  if (shipment.paczkomatId) {
    rows.push({
      key: 'point',
      // Named for what the carrier calls it: a locker, or a PaczkoPunkt shop.
      label: shipment.shippingMethod === 'pickup' ? copy.pickupShop : copy.locker,
      value: <code>{shipment.paczkomatId}</code>,
    });
  }
  rows.push({
    key: 'cod',
    label: copy.cod,
    value:
      shipment.cashOnDelivery == null
        ? copy.none
        : format.money(shipment.cashOnDelivery.amount, shipment.cashOnDelivery.currency),
    muted: shipment.cashOnDelivery == null,
  });
  return <FactList rows={rows} bare />;
}
