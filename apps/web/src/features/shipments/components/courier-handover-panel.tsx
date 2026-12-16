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
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { AbsentValue, Alert, Button, FormField, Input, SidePanel } from '@openlinker/ui';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { CameraScan, playScanSound } from '../../bench';
import { formatOrderRef } from '../../orders';
import type { CourierHandoverResult, Shipment } from '../api/shipments.types';
import { useCourierHandoverMutation } from '../hooks/use-courier-handover';
import { codesOf, normalizeHandoverCode } from '../lib/handover-codes';

interface CourierHandoverPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  kicker: string;
  parcels: readonly Shipment[];
  onResult: (result: CourierHandoverResult) => void;
  /** `dropOff`: the seller put these in a locker; the same handover, worded for that. */
  mode?: 'courier' | 'dropOff';
  /** Codes of the OTHER carriers' parcels (normalized, see `codesOf`) to the carrier's label. */
  foreignCodes?: ReadonlyMap<string, string>;
  /** A code scanned on the page before the panel opened: read as if scanned here. */
  initialCode?: string;
}

/** The answer to the last read: shown first, the sound only follows it. */
interface ScanFeedback {
  readonly tone: 'ok' | 'info' | 'error';
  readonly text: string;
}

/** A buzz on phones that can; iOS has no `vibrate` and must not throw. */
function buzz(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern);
}

/** A phone or tablet: no keyboard to type into, so the field is not focused on open. */
function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false)
  );
}

export function CourierHandoverPanel(props: CourierHandoverPanelProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = props.mode === 'dropOff' ? { ...copy.panel, ...copy.dropOffPanel } : copy.panel;
  const format = useFormat();
  const plural = usePlural();
  const mutation = useCourierHandoverMutation();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [code, setCode] = useState('');
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [flashed, setFlashed] = useState<string | null>(null);
  const [coarse] = useState(isCoarsePointer);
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

  const orderOf = (p: Shipment): string => p.orderSummary?.orderNumber ?? p.orderId;

  const read = (raw: string): void => {
    const wanted = normalizeHandoverCode(raw);
    if (!wanted) return;
    const hit = props.parcels.find((p) => codesOf(p).includes(wanted));
    if (hit && ticked.has(hit.id)) {
      setFeedback({ tone: 'info', text: t.scanAlready });
      return;
    }
    if (hit) {
      setTicked((prev) => new Set(prev).add(hit.id));
      setFlashed(hit.id);
      setFeedback({ tone: 'ok', text: interpolate(t.scanAdded, { order: orderOf(hit) }) });
      playScanSound('ok');
      buzz(40);
      return;
    }
    const carrier = props.foreignCodes?.get(wanted);
    setFeedback({
      tone: 'error',
      text:
        carrier === undefined
          ? interpolate(t.scanNotFound, { code: raw.trim() })
          : interpolate(t.scanForeign, { carrier }),
    });
    playScanSound('wrong-item');
    if (carrier !== undefined) buzz([80, 60, 80]);
  };

  // The panel is remounted per opening, so the page's scan is read exactly once.
  const firstCode = useRef(props.initialCode);
  useEffect(() => {
    if (firstCode.current) read(firstCode.current);
    firstCode.current = undefined;
  }, []);

  const onScan = (e: FormEvent): void => {
    e.preventDefault();
    read(code);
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
        <div className="handover-panel__count" aria-live="polite">
          {allTicked && props.parcels.length > 0 ? (
            <p className="handover-panel__count-done">
              {interpolate(t.allDone, { n: String(props.parcels.length) })}
            </p>
          ) : (
            <>
              <p className="handover-panel__count-big">
                {`${selected.length} / ${props.parcels.length}`}
              </p>
              <p className="handover-panel__count-label">{t.counterLabel}</p>
            </>
          )}
          {grams > 0 ? (
            <p className="handover-panel__count-label">
              {format.number(grams / 1000, {
                style: 'unit',
                unit: 'kilogram',
                maximumFractionDigits: 2,
              })}
            </p>
          ) : null}
        </div>
        <CameraScan
          label={t.cameraScan}
          onRead={read}
          whenUnsupported="hide"
          note={feedback?.text ?? t.cameraKeepScanning}
        />
        <form className="handover-panel__scan" onSubmit={onScan}>
          <FormField
            label={t.scanLabel}
            name={`handover-scan-${props.connectionId}`}
            description={t.scanHint}
          >
            <Input
              ref={scan}
              value={code}
              autoComplete="off"
              // A wedge scanner types into the focused field; on a phone the keyboard would cover the list.
              autoFocus={!coarse}
              onChange={(e) => {
                setCode(e.target.value);
              }}
            />
          </FormField>
        </form>
        {feedback ? (
          <p
            className={`handover-panel__feedback is-${feedback.tone}`}
            role={feedback.tone === 'error' ? 'alert' : 'status'}
            data-testid="handover-scan-feedback"
          >
            {feedback.text}
          </p>
        ) : null}
        <Button
          tone="secondary"
          className="handover-panel__all"
          onClick={() => setTicked(allTicked ? new Set() : new Set(props.parcels.map((p) => p.id)))}
        >
          {allTicked ? t.clearAll : interpolate(t.selectAll, { n: String(props.parcels.length) })}
        </Button>
        <ul className="handover-panel__list">
          {props.parcels.map((p) => {
            const order = orderOf(p);
            const on = ticked.has(p.id);
            const cls = [on ? 'is-on' : '', flashed === p.id ? 'is-flash' : ''].join(' ').trim();
            return (
              <li key={p.id} className={cls || undefined}>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggle(p.id)}
                    aria-label={interpolate(copy.parcelLabel, { order })}
                  />
                  <span className="handover-panel__order">
                    <b title={order}>{formatOrderRef(order)}</b>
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
