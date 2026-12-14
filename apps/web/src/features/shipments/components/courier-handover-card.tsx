/**
 * Courier Handover Card (#831)
 *
 * One carrier account's parcels waiting for the courier, laid out like the
 * protocol the courier signs: one row per parcel (order, waybill, weight, cash
 * on delivery) and a total the courier checks against what he loads. The
 * operator unticks what stays, hands the rest over in one call (protocol +
 * handover + the notice to the sales channel) and reads the result in place.
 * The result stays after the handed-over parcels leave the awaiting list, so
 * the protocol can still be downloaded.
 *
 * @module features/shipments/components
 */
import { useState, type ReactElement } from 'react';
import { AbsentValue, Alert, Button, StatusBadge } from '@openlinker/ui';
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
  useHandoverProtocolDownload,
} from '../hooks/use-courier-handover';
import {
  useCourierPickupCapabilitiesQuery,
  useCourierPickupsQuery,
} from '../hooks/use-courier-pickup';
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
  /** Start of today, for the pickups booked today. */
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

/** Cash on delivery summed per currency; a card rarely mixes them, but it may. */
function sumCod(shipments: readonly Shipment[]): { amount: number; currency: string }[] {
  const byCurrency = new Map<string, number>();
  for (const s of shipments) {
    if (s.cashOnDelivery)
      byCurrency.set(
        s.cashOnDelivery.currency,
        (byCurrency.get(s.cashOnDelivery.currency) ?? 0) + s.cashOnDelivery.amount
      );
  }
  return [...byCurrency].map(([currency, amount]) => ({ amount, currency }));
}

export function CourierHandoverCard(props: CourierHandoverCardProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.manifest;
  const format = useFormat();
  const plural = usePlural();
  const mutation = useCourierHandoverMutation();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const selected = props.shipments.filter((s) => !excluded.has(s.id));
  const today = startOfToday();
  const capabilities = useCourierPickupCapabilitiesQuery(props.connectionId);
  const pickups = useCourierPickupsQuery(props.connectionId, props.todaySince);
  // Parcels already handed over still belong to the card's pickup: the courier comes for them too.
  const pickup = findCardPickup(pickups.data, [
    ...props.shipments.map((s) => s.id),
    ...(props.result?.shipments.map((s) => s.shipmentId) ?? []),
  ]);
  const [pickupPanel, setPickupPanel] = useState({ open: false, round: 0 });
  const locked = props.readOnly || mutation.isPending;

  const toggle = (id: string): void =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allTicked = selected.length === props.shipments.length;
  const toggleAll = (): void =>
    setExcluded(allTicked ? new Set(props.shipments.map((s) => s.id)) : new Set());

  const submit = (): void => {
    mutation.mutate(
      { connectionId: props.connectionId, shipmentIds: selected.map((s) => s.id) },
      { onSuccess: props.onResult }
    );
  };

  const refused =
    mutation.error instanceof ApiError && mutation.error.code === 'SHIPPING_PROVIDER_REJECTED';
  const weighed = selected.filter((s) => typeof s.parcel?.weightGrams === 'number');
  const totalKg = weighed.reduce((sum, s) => sum + (s.parcel?.weightGrams ?? 0), 0) / 1000;
  const cod = sumCod(selected);
  const kg = (grams: number): string =>
    `${format.number(grams / 1000, { maximumFractionDigits: 2 })} kg`;

  return (
    <section
      className="handover-manifest"
      aria-label={`${props.carrierLabel}, ${props.connectionName}`}
    >
      <CourierPickupLine
        capabilities={capabilities.data}
        pickup={pickup}
        selectedCount={selected.length}
        readOnly={props.readOnly}
        onBook={() => setPickupPanel((prev) => ({ open: true, round: prev.round + 1 }))}
      >
        {({ status, actions, error }) => (
          <>
            <header className="handover-manifest__head">
              <div className="handover-manifest__title">
                <h2>
                  {props.carrierLabel} <span className="muted-text">{props.connectionName}</span>
                </h2>
                {status}
              </div>
              <div className="handover-manifest__actions">
                {props.shipments.length > 0 ? actions : null}
                {props.shipments.length > 0 ? (
                  <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
                    <Button
                      tone="primary"
                      disabled={locked || selected.length === 0}
                      onClick={submit}
                    >
                      {mutation.isPending
                        ? copy.submitting
                        : interpolate(copy.submit, { n: String(selected.length) })}
                    </Button>
                  </ReadOnlyLock>
                ) : null}
              </div>
            </header>
            {error}
          </>
        )}
      </CourierPickupLine>

      {props.result ? <HandoverDone result={props.result} /> : null}

      {mutation.error ? (
        <Alert tone="error" title={refused ? copy.refusedTitle : copy.failedTitle}>
          {describeApiError(mutation.error)} {copy.unchanged}
        </Alert>
      ) : null}

      {props.shipments.length > 0 ? (
        <table className="handover-manifest__table">
          <colgroup>
            <col className="handover-manifest__col-pick" />
            <col />
            <col className="handover-manifest__col-waybill" />
            <col className="handover-manifest__col-num" />
            <col className="handover-manifest__col-num" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="handover-manifest__pick">
                <input
                  type="checkbox"
                  checked={allTicked}
                  ref={(el) => {
                    if (el) el.indeterminate = selected.length > 0 && !allTicked;
                  }}
                  disabled={locked}
                  onChange={toggleAll}
                  aria-label={t.selectAll}
                />
              </th>
              <th scope="col">{t.order}</th>
              <th scope="col">{t.waybill}</th>
              <th scope="col" className="handover-manifest__num">
                {t.weight}
              </th>
              <th scope="col" className="handover-manifest__num">
                {t.cod}
              </th>
            </tr>
          </thead>
          <tbody>
            {props.shipments.map((s) => {
              const order = s.orderSummary?.orderNumber ?? s.orderId;
              const waybill = s.trackingNumber ?? s.providerShipmentId;
              const ticked = !excluded.has(s.id);
              return (
                <tr
                  key={s.id}
                  className={ticked ? undefined : 'handover-manifest__row--off'}
                  onClick={() => !locked && toggle(s.id)}
                >
                  <td className="handover-manifest__pick">
                    <input
                      type="checkbox"
                      checked={ticked}
                      disabled={locked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(s.id)}
                      aria-label={interpolate(copy.parcelLabel, { order })}
                    />
                  </td>
                  <td>
                    <div className="handover-manifest__order">
                      <span className="handover-manifest__order-no">{order}</span>
                      {s.orderSummary?.firstItemName ? (
                        <span className="handover-manifest__item muted-text">
                          {s.orderSummary.firstItemName}
                        </span>
                      ) : null}
                      {new Date(s.createdAt).getTime() < today ? (
                        <StatusBadge tone="warning" compact>
                          {interpolate(copy.labelFrom, { date: format.date(s.createdAt) })}
                        </StatusBadge>
                      ) : null}
                    </div>
                  </td>
                  <td className="handover-manifest__waybill">
                    {waybill ?? <AbsentValue label={t.noWaybill} />}
                  </td>
                  <td className="handover-manifest__num" data-label={t.weight}>
                    {typeof s.parcel?.weightGrams === 'number' ? (
                      kg(s.parcel.weightGrams)
                    ) : (
                      <AbsentValue label={t.noWeight} />
                    )}
                  </td>
                  <td className="handover-manifest__num" data-label={t.cod}>
                    {s.cashOnDelivery ? (
                      format.money(s.cashOnDelivery.amount, s.cashOnDelivery.currency)
                    ) : (
                      <AbsentValue label={t.noCod} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <th scope="row" colSpan={2}>
                {interpolate(t.total, {
                  parcels: plural(selected.length, t.parcels),
                  of: String(props.shipments.length),
                })}
              </th>
              <td className="handover-manifest__num" data-label={t.weight}>
                {weighed.length > 0 ? kg(totalKg * 1000) : <AbsentValue label={t.noWeight} />}
                {weighed.length > 0 && weighed.length < selected.length ? (
                  <span className="handover-manifest__note muted-text">
                    {interpolate(t.unweighed, { n: String(selected.length - weighed.length) })}
                  </span>
                ) : null}
              </td>
              <td className="handover-manifest__num" data-label={t.cod}>
                {cod.length > 0 ? (
                  cod.map((c) => format.money(c.amount, c.currency)).join(', ')
                ) : (
                  <AbsentValue label={t.noCod} />
                )}
              </td>
            </tr>
          </tfoot>
        </table>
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
    <div className="handover-manifest__done" data-testid="courier-handover-done">
      {handover ? (
        <div className="handover-manifest__fact">
          <StatusBadge tone="success" withDot>
            {copy.done.badge}
          </StatusBadge>
          <span>
            {plural(handedOver, copy.done.count, { time: format.time(handover.createdAt) })}
          </span>
          {handover.hasProtocol ? (
            <Button
              tone="secondary"
              disabled={protocol.isDownloading}
              onClick={() => void protocol.download(handover.id)}
            >
              {protocol.isDownloading ? copy.done.downloading : copy.done.download}
            </Button>
          ) : (
            <span className="muted-text">{copy.done.noProtocol}</span>
          )}
        </div>
      ) : (
        <div className="handover-manifest__fact">
          <StatusBadge tone="warning" withDot>
            {copy.done.badgeNothing}
          </StatusBadge>
          <span>{copy.done.nothing}</span>
        </div>
      )}
      {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
      {skipped.length > 0 ? (
        <p className="muted-text">
          {copy.done.skipped}{' '}
          {format.list(
            skipped.map((entry) =>
              interpolate(copy.done.outcome[entry.outcome], { n: String(entry.n) })
            )
          )}
        </p>
      ) : null}
    </div>
  );
}
