/**
 * Additional Label Fields
 *
 * The part of the generate-label dialog that only exists when the order already
 * has a label (#4467): why this one is added (second parcel or replacement),
 * which label a replacement takes over from, and which carrier connection buys
 * it. Controlled: the dialog owns the choice and sends it with the label.
 *
 * @module apps/web/src/features/orders/components
 */
import { useId, type ReactElement, type ReactNode } from 'react';
import { FormField, SegmentedControl, Select } from '@openlinker/ui';

import type { Shipment, ShipmentLabelReason } from '../../shipments';
import { interpolate, useMessages } from '../../../shared/i18n';

export interface AdditionalLabelChoice {
  readonly reason: ShipmentLabelReason;
  /** The label a replacement cancels first; `null` for a second parcel. */
  readonly replacesShipmentId: string | null;
  /** The carrier connection that buys the label. */
  readonly connectionId: string;
}

export interface AdditionalLabelCarrierOption {
  readonly id: string;
  readonly label: string;
}

interface AdditionalLabelFieldsProps {
  value: AdditionalLabelChoice;
  onChange: (next: AdditionalLabelChoice) => void;
  /** Live labels of the order a second parcel goes next to. Empty only when a replacement awaits a retry. */
  labels: readonly Shipment[];
  /**
   * The labels a replacement may take over from: live and not yet delivered,
   * or cancelled by a replacement whose new label was not bought (a retry).
   */
  replaceable: readonly Shipment[];
  carriers: readonly AdditionalLabelCarrierOption[];
  /** The parcel goes to a pickup point, so `carriers` is limited to one network. */
  pickupRestricted: boolean;
  /** Shown under the carrier list, e.g. that the sales channel will not show the parcel (#4739). */
  carrierNotice?: ReactNode;
}

const shortNumber = (shipment: Shipment): string =>
  shipment.trackingNumber ?? shipment.providerShipmentId ?? shipment.id;

export function AdditionalLabelFields({
  value,
  onChange,
  labels,
  replaceable,
  carriers,
  pickupRestricted,
  carrierNotice,
}: AdditionalLabelFieldsProps): ReactElement {
  const copy = useMessages('orders').generateLabelForm.additional;
  const words = useMessages('shipments').displayStatus.kinds;
  const reasonId = useId();
  const replace = value.reason === 'replacement';
  const target = replaceable.find((s) => s.id === value.replacesShipmentId) ?? replaceable[0];
  const firstLabel = labels[0];

  return (
    <div className="generate-label-form__additional">
      <div className="form-field">
        <span className="form-field__label" id={reasonId}>
          {copy.reasonLabel}
        </span>
        <SegmentedControl<ShipmentLabelReason>
          aria-labelledby={reasonId}
          value={value.reason}
          onChange={(reason) =>
            onChange({
              ...value,
              reason,
              replacesShipmentId: reason === 'replacement' ? (target?.id ?? null) : null,
              connectionId:
                reason === 'replacement' && target ? target.connectionId : value.connectionId,
            })
          }
          options={[
            {
              value: 'second-parcel',
              label: copy.reasons['second-parcel'],
              disabled: labels.length === 0,
            },
            {
              value: 'replacement',
              label: copy.reasons.replacement,
              disabled: replaceable.length === 0,
            },
          ]}
        />
        <p className="form-field__description">
          {replace && target?.status === 'cancelled'
            ? interpolate(copy.retryReplacementNote, { number: shortNumber(target) })
            : replace
              ? copy.replacementNote
              : interpolate(copy.secondParcelNote, {
                number: firstLabel ? shortNumber(firstLabel) : '',
              })}
        </p>
      </div>

      {replace && replaceable.length > 1 ? (
        <FormField label={copy.replaceTargetLabel} name="replacesShipmentId">
          <Select
            value={value.replacesShipmentId ?? ''}
            onChange={(event) => {
              const next = replaceable.find((s) => s.id === event.target.value);
              onChange({
                ...value,
                replacesShipmentId: next?.id ?? null,
                connectionId: next?.connectionId ?? value.connectionId,
              });
            }}
          >
            {replaceable.map((shipment) => (
              <option key={shipment.id} value={shipment.id}>
                {interpolate(copy.replaceTargetOption, {
                  number: shortNumber(shipment),
                  status: shipment.displayStatus ? words[shipment.displayStatus.kind] : '',
                })}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}

      <FormField
        label={copy.carrierLabel}
        name="additionalLabelConnectionId"
        description={pickupRestricted ? copy.carrierPointHint : undefined}
      >
        <Select
          value={value.connectionId}
          onChange={(event) => onChange({ ...value, connectionId: event.target.value })}
        >
          {carriers.map((carrier) => (
            <option key={carrier.id} value={carrier.id}>
              {carrier.label}
            </option>
          ))}
        </Select>
      </FormField>
      {carrierNotice}
    </div>
  );
}
