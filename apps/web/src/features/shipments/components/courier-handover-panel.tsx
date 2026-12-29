/**
 * "Przekaż kurierowi" panel (#831)
 *
 * The handover itself: every parcel on the card starts ticked, the operator
 * unticks what the courier does not take, and the confirm stores the handover,
 * fetches the protocol the courier signs and tells the sales channels. Nothing
 * is scanned here: the courier scans with his own device and the carrier
 * reports the pickup, so the screen only has to say what leaves.
 *
 * @module features/shipments/components
 */
import { useState, type ReactElement } from 'react';
import { AbsentValue, Alert, Button, SidePanel } from '@openlinker/ui';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { parcelOrderLabel } from '../lib/parcel-order-label';
import type { CourierHandoverResult, Shipment } from '../api/shipments.types';
import { useCourierHandoverMutation } from '../hooks/use-courier-handover';

interface CourierHandoverPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  kicker: string;
  parcels: readonly Shipment[];
  onResult: (result: CourierHandoverResult) => void;
  /** `dropOff`: the seller put these in a locker; the same handover, worded for that. */
  mode?: 'courier' | 'dropOff';
  /** False when the carrier gives no protocol: the confirm then only marks the parcels handed over. */
  issuesProtocol?: boolean | null;
}

export function CourierHandoverPanel(props: CourierHandoverPanelProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = props.mode === 'dropOff' ? { ...copy.panel, ...copy.dropOffPanel } : copy.panel;
  const format = useFormat();
  const plural = usePlural();
  const mutation = useCourierHandoverMutation();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(props.parcels.map((p) => p.id)));

  const selected = props.parcels.filter((p) => ticked.has(p.id));
  const grams = selected.reduce((sum, p) => sum + (p.parcel?.weightGrams ?? 0), 0);
  const allTicked = selected.length === props.parcels.length;
  const printsProtocol = props.mode !== 'dropOff' && props.issuesProtocol !== false;

  const toggle = (id: string): void =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const orderOf = (p: Shipment): string => p.orderSummary?.orderNumber ?? p.orderId;

  const submit = (): void => {
    mutation.mutate(
      { connectionId: props.connectionId, shipmentIds: selected.map((p) => p.id) },
      { onSuccess: props.onResult }
    );
  };

  const refused =
    mutation.error instanceof ApiError && mutation.error.code === 'SHIPPING_PROVIDER_REJECTED';

  return (
    <SidePanel
      open={props.open}
      onOpenChange={props.onOpenChange}
      kicker={props.kicker}
      title={t.title}
      description={t.description}
      footer={
        <div className="courier-pickup-panel__foot handover-panel__foot">
          <p className="courier-pickup-panel__note">{t.warning}</p>
          <div className="courier-pickup-panel__buttons">
            <Button tone="ghost" onClick={() => props.onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button
              tone="primary"
              disabled={selected.length === 0 || mutation.isPending}
              onClick={submit}
            >
              {mutation.isPending
                ? copy.submitting
                : selected.length === 0
                  ? t.submitNone
                  : plural(selected.length, printsProtocol ? copy.panel.submitProtocol : t.submit)}
            </Button>
          </div>
        </div>
      }
    >
      <div className="handover-panel">
        {mutation.error ? (
          <Alert tone="error" title={refused ? copy.refusedTitle : copy.failedTitle}>
            {describeApiError(mutation.error)} {copy.unchanged}
          </Alert>
        ) : null}
        <div className="handover-panel__bar">
          <p className="handover-panel__tally" aria-live="polite">
            {interpolate(t.tally, { n: String(selected.length), of: String(props.parcels.length) })}
            {grams > 0
              ? `, ${format.number(grams / 1000, { style: 'unit', unit: 'kilogram', maximumFractionDigits: 2 })}`
              : null}
          </p>
          <Button
            tone="ghost"
            onClick={() => setTicked(allTicked ? new Set() : new Set(props.parcels.map((p) => p.id)))}
          >
            {allTicked ? t.clearAll : interpolate(t.selectAll, { n: String(props.parcels.length) })}
          </Button>
        </div>
        <ul className="handover-panel__list">
          {props.parcels.map((p) => {
            const order = orderOf(p);
            const on = ticked.has(p.id);
            return (
              <li key={p.id} className={on ? 'is-on' : undefined}>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(p.id)}
                    aria-label={interpolate(copy.parcelLabel, { order })}
                  />
                  <span className="handover-panel__order">
                    <b title={order}>{parcelOrderLabel(p)}</b>
                    {p.shipTo?.name ? <span>{p.shipTo.name}</span> : null}
                  </span>
                  <span className="handover-panel__waybill">
                    {p.trackingNumber ?? p.providerShipmentId ?? (
                      <AbsentValue label={copy.manifest.noWaybill} />
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </SidePanel>
  );
}
