/**
 * Courier Handover Card (#831)
 *
 * One carrier account's parcels waiting for the courier: tick the ones the
 * courier takes, hand them over in one call (protocol + handover + the notice
 * to the sales channel), then read what happened. The result stays on the card
 * after the handed-over parcels leave the awaiting list, so the protocol can
 * still be downloaded.
 *
 * @module features/shipments/components
 */
import { useState, type ReactElement } from 'react';
import { Alert, Button, StatusBadge } from '@openlinker/ui';
import { ApiError } from '../../../shared/api/api-error';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type {
  CourierHandoverResult,
  HandoverShipmentOutcome,
  Shipment,
} from '../api/shipments.types';
import {
  useCourierHandoverMutation,
  useCourierHandoversQuery,
  useHandoverProtocolDownload,
} from '../hooks/use-courier-handover';
import { useCourierPickupCapabilitiesQuery, useCourierPickupsQuery } from '../hooks/use-courier-pickup';
import { CourierPickupLine, CourierPickupPanel, findCardPickup } from './courier-pickup';

export interface CourierHandoverCardProps {
  connectionId: string;
  connectionName: string;
  carrierLabel: string;
  /** Parcels of this card still waiting; may be empty once all were handed over. */
  shipments: readonly Shipment[];
  /** The last handover made from this card, kept after its parcels leave the list. */
  result: CourierHandoverResult | null;
  onResult: (result: CourierHandoverResult) => void;
  /** Shows the connection's handovers since `todaySince`; one card per connection carries it. */
  showToday: boolean;
  todaySince: string;
  readOnly: boolean;
}

const SKIPPED_OUTCOMES: readonly Exclude<HandoverShipmentOutcome, 'handed-over'>[] = [
  'already-handed-over',
  'not-eligible',
  'other-connection',
  'not-found',
];

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function CourierHandoverCard(props: CourierHandoverCardProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const format = useFormat();
  const mutation = useCourierHandoverMutation();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const selected = props.shipments.filter((s) => !excluded.has(s.id));
  const today = startOfToday();
  const capabilities = useCourierPickupCapabilitiesQuery(props.connectionId);
  const pickups = useCourierPickupsQuery(props.connectionId, props.todaySince);
  const pickup = findCardPickup(pickups.data, props.shipments.map((s) => s.id));
  const [pickupPanel, setPickupPanel] = useState({ open: false, round: 0 });

  const toggle = (id: string): void =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = (): void => {
    mutation.mutate(
      { connectionId: props.connectionId, shipmentIds: selected.map((s) => s.id) },
      { onSuccess: props.onResult },
    );
  };

  const refused = mutation.error instanceof ApiError && mutation.error.code === 'SHIPPING_PROVIDER_REJECTED';

  return (
    <section className="courier-handover-card" aria-label={`${props.carrierLabel}, ${props.connectionName}`}>
      <header className="courier-handover-card__head">
        <div>
          <h2>{props.carrierLabel}</h2>
          <p className="muted-text">{props.connectionName}</p>
        </div>
        {props.shipments.length > 0 ? (
          <span className="courier-handover-card__count">
            {interpolate(copy.toHandOver, { n: String(props.shipments.length) })}
          </span>
        ) : null}
      </header>

      {props.result ? <HandoverDone result={props.result} /> : null}

      {props.shipments.length > 0 ? (
        <>
          {mutation.error ? (
            <Alert tone="error" title={refused ? copy.refusedTitle : copy.failedTitle}>
              {describeApiError(mutation.error)} {copy.unchanged}
            </Alert>
          ) : null}
          <ul className="courier-handover-card__rows">
            {props.shipments.map((s) => {
              const order = s.orderSummary?.orderNumber ?? s.orderId;
              const waybill = s.trackingNumber ?? s.providerShipmentId ?? '';
              return (
                <li key={s.id} title={interpolate(copy.waybill, { waybill })}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!excluded.has(s.id)}
                      disabled={props.readOnly || mutation.isPending}
                      onChange={() => toggle(s.id)}
                      aria-label={interpolate(copy.parcelLabel, { order })}
                    />
                    <span className="courier-handover-card__main">
                      <strong>{s.orderSummary?.firstItemName ?? order}</strong>{' '}
                      <span className="muted-text">{order}</span>
                    </span>
                    {new Date(s.createdAt).getTime() < today ? (
                      <StatusBadge tone="warning" compact>
                        {interpolate(copy.labelFrom, { date: format.date(s.createdAt) })}
                      </StatusBadge>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
          <CourierPickupLine
            capabilities={capabilities.data}
            pickup={pickup}
            selectedCount={selected.length}
            readOnly={props.readOnly}
            onBook={() => setPickupPanel((prev) => ({ open: true, round: prev.round + 1 }))}
          />
          <footer className="courier-handover-card__foot">
            <p className="muted-text">{copy.note}</p>
            <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
              <Button
                tone="primary"
                disabled={props.readOnly || selected.length === 0 || mutation.isPending}
                onClick={submit}
              >
                {mutation.isPending ? copy.submitting : interpolate(copy.submit, { n: String(selected.length) })}
              </Button>
            </ReadOnlyLock>
          </footer>
        </>
      ) : null}

      {capabilities.data?.canBook ? (
        // Remounted per opening (`round`) so the day and window start fresh; kept mounted to animate out.
        <CourierPickupPanel
          key={pickupPanel.round}
          open={pickupPanel.open}
          onOpenChange={(open) => setPickupPanel((prev) => ({ ...prev, open }))}
          connectionId={props.connectionId}
          kicker={`${props.carrierLabel}, ${props.connectionName}`}
          shipmentIds={selected.map((s) => s.id)}
          capabilities={capabilities.data}
          onBooked={() => setPickupPanel((prev) => ({ ...prev, open: false }))}
        />
      ) : null}

      {props.showToday ? (
        <HandoversToday
          connectionId={props.connectionId}
          since={props.todaySince}
          hideId={props.result?.handover?.id ?? null}
        />
      ) : null}
    </section>
  );
}

function HandoverDone({ result }: { result: CourierHandoverResult }): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const format = useFormat();
  const plural = usePlural();
  const protocol = useHandoverProtocolDownload();
  const handedOver = result.shipments.filter((s) => s.outcome === 'handed-over').length;
  const skipped = SKIPPED_OUTCOMES.map((outcome) => ({
    outcome,
    n: result.shipments.filter((s) => s.outcome === outcome).length,
  })).filter((entry) => entry.n > 0);
  const handover = result.handover;
  return (
    <div className="courier-handover-card__done" data-testid="courier-handover-done">
      {handover ? (
        <>
          <div className="courier-handover-card__fact">
            <StatusBadge tone="success" withDot>
              {copy.done.badge}
            </StatusBadge>
            <span>{plural(handedOver, copy.done.count, { time: format.time(handover.createdAt) })}</span>
          </div>
          {handover.hasProtocol ? (
            <div className="courier-handover-card__fact">
              <span>{copy.done.protocolReady}</span>
              <Button tone="secondary" disabled={protocol.isDownloading} onClick={() => void protocol.download(handover.id)}>
                {protocol.isDownloading ? copy.done.downloading : copy.done.download}
              </Button>
            </div>
          ) : (
            <p className="muted-text">{copy.done.noProtocol}</p>
          )}
          {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
        </>
      ) : (
        <div className="courier-handover-card__fact">
          <StatusBadge tone="warning" withDot>
            {copy.done.badgeNothing}
          </StatusBadge>
          <span>{copy.done.nothing}</span>
        </div>
      )}
      {skipped.length > 0 ? (
        <p className="muted-text">
          {copy.done.skipped}{' '}
          {format.list(skipped.map((entry) => interpolate(copy.done.outcome[entry.outcome], { n: String(entry.n) })))}
        </p>
      ) : null}
    </div>
  );
}

function HandoversToday(props: { connectionId: string; since: string; hideId: string | null }): ReactElement | null {
  const copy = useMessages('shipments').courierHandover;
  const format = useFormat();
  const plural = usePlural();
  const query = useCourierHandoversQuery(props.connectionId, props.since);
  const protocol = useHandoverProtocolDownload();
  const items = (query.data ?? []).filter((h) => h.id !== props.hideId);
  if (items.length === 0) return null;
  return (
    <div className="courier-handover-card__today">
      <h3>{copy.today.title}</h3>
      <ul>
        {items.map((h) => (
          <li key={h.id}>
            <span>{plural(h.shipmentIds.length, copy.today.row, { time: format.time(h.createdAt) })}</span>
            {h.hasProtocol ? (
              <Button tone="ghost" disabled={protocol.isDownloading} onClick={() => void protocol.download(h.id)}>
                {copy.done.download}
              </Button>
            ) : (
              <span className="muted-text">{copy.today.noProtocol}</span>
            )}
          </li>
        ))}
      </ul>
      {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
    </div>
  );
}
