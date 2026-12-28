/**
 * Order Labels List
 *
 * Under the order's label card (#4467): the way to add one more label, and,
 * once an order has more than one, every label it ever had - why each was
 * added, which one replaced which, and its PDF. The card above keeps showing
 * the order's active label; this list is where the others stay visible.
 *
 * @module apps/web/src/features/orders/components
 */
import type { ReactElement } from 'react';
import { Button } from '@openlinker/ui';

import {
  DisplayStatusBadge,
  resolveLabelDownloadError,
  useLabelDownload,
  type Shipment,
} from '../../shipments';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';

interface OrderLabelsListProps {
  /** Every shipment of the order, return labels included, as the panel holds them. */
  shipments: readonly Shipment[];
  /** Whether the operator may add a label now (permission, payment, an existing label). */
  canAdd: boolean;
  onAdd: () => void;
}

const numberOf = (shipment: Shipment): string =>
  shipment.trackingNumber ?? shipment.providerShipmentId ?? shipment.id;
const short = (value: string): string => (value.length > 8 ? `…${value.slice(-4)}` : value);

/** Labels that were bought at the carrier, newest first. Drafts and failures never were. */
export function boughtLabels(shipments: readonly Shipment[]): Shipment[] {
  return shipments
    .filter((s) => s.providerShipmentId !== null && s.status !== 'draft' && s.status !== 'failed')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function OrderLabelsList({ shipments, canAdd, onAdd }: OrderLabelsListProps): ReactElement | null {
  const copy = useMessages('orders').orderShipmentPanel.labels;
  const labelDownload = useLabelDownload();
  const { showToast } = useToast();
  const labels = boughtLabels(shipments);
  const byId = new Map(shipments.map((s) => [s.id, s]));

  if (labels.length === 0) return null;

  const add = (
    <Button tone="secondary" className="button--sm" disabled={!canAdd} onClick={onAdd}>
      {copy.addButton}
    </Button>
  );

  if (labels.length === 1) {
    return canAdd ? (
      <div className="order-labels-more">
        <p>{copy.addPrompt}</p>
        {add}
      </div>
    ) : null;
  }

  const meta = (shipment: Shipment): string => {
    const replacedBy = shipments.find((s) => s.replacesShipmentId === shipment.id);
    if (shipment.direction === 'return') return copy.returnLabel;
    if (replacedBy) {
      return interpolate(shipment.supersededAt ? copy.replacedByNotCancelled : copy.replacedBy, {
        number: short(numberOf(replacedBy)),
      });
    }
    if (shipment.labelReason === 'second-parcel') return copy.secondParcel;
    if (shipment.labelReason === 'replacement') {
      const replaced = shipment.replacesShipmentId ? byId.get(shipment.replacesShipmentId) : undefined;
      return interpolate(copy.replacement, { number: replaced ? short(numberOf(replaced)) : '' });
    }
    return copy.first;
  };

  const download = (shipment: Shipment): void => {
    void labelDownload.download(shipment.id).then((result) => {
      if (!result.ok) {
        const mapped = resolveLabelDownloadError(result.error);
        showToast({
          tone: mapped.tone,
          title: mapped.pending ? mapped.title : copy.downloadFailed,
          description: mapped.description,
        });
      }
    });
  };

  return (
    <section className="order-labels" aria-label={copy.listTitle}>
      <header className="order-labels__head">
        <h4 className="order-labels__title">
          {copy.listTitle} <span className="order-labels__count">{labels.length}</span>
        </h4>
        {canAdd ? add : null}
      </header>
      <ul className="order-labels__list">
        {labels.map((shipment) => (
          <li key={shipment.id} className="order-labels__row">
            <div className="order-labels__main">
              <span className="order-labels__number">{numberOf(shipment)}</span>
              <span className="order-labels__meta">{meta(shipment)}</span>
            </div>
            <DisplayStatusBadge status={shipment.displayStatus} orderId={shipment.orderId} variant="word" />
            <Button
              tone="ghost"
              className="button--sm"
              disabled={shipment.labelPdfRef === null || shipment.status === 'cancelled'}
              aria-label={interpolate(copy.downloadAria, { number: numberOf(shipment) })}
              onClick={() => download(shipment)}
            >
              {copy.download}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
