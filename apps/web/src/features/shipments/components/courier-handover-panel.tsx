/**
 * "Kurier przyjechał" panel (#831)
 *
 * The handover itself, opened when the courier is at the door. Nothing starts
 * ticked: the handover tells the sales channels the parcels were sent and
 * cannot be undone, so the operator ticks (or scans) what the courier actually
 * takes, and whatever stays unticked waits for the next pickup.
 *
 * @module features/shipments/components
 */
import { useRef, useState, type FormEvent, type ReactElement } from 'react';
import { AbsentValue, Alert, Button, FormField, Input, SidePanel } from '@openlinker/ui';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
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
}

/** What a scanned or typed code may match: the waybill, the provider id or the order number. */
function codesOf(s: Shipment): string[] {
  return [s.trackingNumber, s.providerShipmentId, s.orderSummary?.orderNumber]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map((v) => v.trim().toLowerCase().replace(/^#/, ''));
}

export function CourierHandoverPanel(props: CourierHandoverPanelProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = props.mode === 'dropOff' ? { ...copy.panel, ...copy.dropOffPanel } : copy.panel;
  const format = useFormat();
  const plural = usePlural();
  const mutation = useCourierHandoverMutation();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [code, setCode] = useState('');
  const [missing, setMissing] = useState<string | null>(null);
  const scan = useRef<HTMLInputElement>(null);

  const selected = props.parcels.filter((p) => ticked.has(p.id));
  const grams = selected.reduce((sum, p) => sum + (p.parcel?.weightGrams ?? 0), 0);
  const allTicked = selected.length === props.parcels.length;

  const toggle = (id: string): void =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onScan = (e: FormEvent): void => {
    e.preventDefault();
    const wanted = code.trim().toLowerCase().replace(/^#/, '');
    if (!wanted) return;
    const hit = props.parcels.find((p) => codesOf(p).includes(wanted));
    if (hit) {
      setTicked((prev) => new Set(prev).add(hit.id));
      setMissing(null);
    } else {
      setMissing(code.trim());
    }
    setCode('');
    scan.current?.focus();
  };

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
        <div className="courier-pickup-panel__foot">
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
                  : plural(selected.length, t.submit)}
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
        <form className="handover-panel__scan" onSubmit={onScan}>
          <FormField
            label={t.scanLabel}
            name={`handover-scan-${props.connectionId}`}
            description={t.scanHint}
            error={missing ? interpolate(t.scanNotFound, { code: missing }) : undefined}
          >
            <Input
              ref={scan}
              value={code}
              autoComplete="off"
              onChange={(e) => {
                setCode(e.target.value);
                setMissing(null);
              }}
            />
          </FormField>
        </form>
        <div className="handover-panel__bar">
          <span aria-live="polite">
            {interpolate(t.counter, {
              n: String(selected.length),
              of: String(props.parcels.length),
            })}
            {grams > 0 ? `, ${format.number(grams / 1000, { maximumFractionDigits: 2 })} kg` : null}
          </span>
          <Button
            tone="ghost"
            onClick={() =>
              setTicked(allTicked ? new Set() : new Set(props.parcels.map((p) => p.id)))
            }
          >
            {allTicked ? t.clearAll : interpolate(t.selectAll, { n: String(props.parcels.length) })}
          </Button>
        </div>
        <ul className="handover-panel__list">
          {props.parcels.map((p) => {
            const order = p.orderSummary?.orderNumber ?? p.orderId;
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
                  <span className="handover-panel__order">{order}</span>
                  <span className="handover-panel__waybill">
                    {p.trackingNumber ?? p.providerShipmentId ?? (
                      <AbsentValue label={copy.manifest.noWaybill} />
                    )}
                  </span>
                  <span className="handover-panel__state">{on ? null : t.stays}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
    </SidePanel>
  );
}
