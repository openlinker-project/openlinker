/**
 * Courier Handover Card (#831)
 *
 * One carrier account's parcels waiting for the courier, as the three steps
 * the operator goes through in order: the pickup (booked, or none needed),
 * the handover when the courier is at the door, and the protocol he signs.
 * Each step shows its state and the one action that state allows, so the
 * order of "book" and "hand over" is on the screen rather than in the
 * operator's head. The handover itself happens in its own panel, where
 * nothing starts ticked. Below the steps, the parcels as the protocol lists
 * them, with the total the courier checks against what he loads.
 *
 * @module features/shipments/components
 */
import { useState, type ReactElement } from 'react';
import { AbsentValue, Alert, Button, StatusBadge } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type {
  CourierHandover,
  CourierHandoverResult,
  CourierPickupStatus,
  HandoverShipmentOutcome,
  Shipment,
} from '../api/shipments.types';
import {
  useHandoverProtocolDownload,
  useRetryHandoverProtocolMutation,
} from '../hooks/use-courier-handover';
import {
  useCourierPickupCapabilitiesQuery,
  useCourierPickupsQuery,
} from '../hooks/use-courier-pickup';
import { CourierHandoverPanel } from './courier-handover-panel';
import {
  CarrierMessage,
  CourierPickupLine,
  CourierPickupPanel,
  findCardPickup,
} from './courier-pickup';

export interface CourierHandoverCardProps {
  connectionId: string;
  connectionName: string;
  /** The carrier key of the card's parcels (`dpd`, `inpost`), or null when not known. */
  carrier: string | null;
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

const DAY_MS = 24 * 60 * 60 * 1000;

/** Bookings that hold their parcels; a refused, cancelled or missed one frees them. */
const LIVE_PICKUP: ReadonlySet<CourierPickupStatus> = new Set([
  'draft',
  'requested',
  'confirmed',
  'failed',
]);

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

interface StepProps {
  n: number;
  label: string;
  done: boolean;
  children: ReactElement;
}

function Step(props: StepProps): ReactElement {
  return (
    <li className={props.done ? 'handover-step handover-step--done' : 'handover-step'}>
      <span className="handover-step__label">
        <span className="handover-step__num" aria-hidden="true">
          {props.n}
        </span>
        {props.label}
      </span>
      {props.children}
    </li>
  );
}

export function CourierHandoverCard(props: CourierHandoverCardProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.manifest;
  const format = useFormat();
  const plural = usePlural();
  const protocol = useHandoverProtocolDownload();
  const today = startOfToday();
  const capabilities = useCourierPickupCapabilitiesQuery(props.connectionId, props.carrier);
  const pickups = useCourierPickupsQuery(props.connectionId, props.todaySince);
  // Parcels already handed over still belong to the card's pickup: the courier comes for them too.
  const pickup = findCardPickup(pickups.data, [
    ...props.shipments.map((s) => s.id),
    ...(props.result?.shipments.map((s) => s.shipmentId) ?? []),
  ]);
  // Each panel is remounted per opening (`round`) so it starts fresh; kept mounted to animate out.
  const [pickupPanel, setPickupPanel] = useState({ open: false, round: 0 });
  const [handoverPanel, setHandoverPanel] = useState({ open: false, round: 0 });
  const [dropOffPanel, setDropOffPanel] = useState({ open: false, round: 0 });

  const onResult = (result: CourierHandoverResult): void => {
    setHandoverPanel((prev) => ({ ...prev, open: false }));
    props.onResult(result);
    // The courier signs it while he waits, so it should not take another click.
    if (result.handover?.hasProtocol) void protocol.download(result.handover.id);
  };

  // A parcel the seller drops off at a locker needs no courier and is on no protocol.
  const dropOffMethods = new Set(capabilities.data?.dropOffMethods ?? []);
  const dropOff = props.shipments.filter((s) => dropOffMethods.has(s.shippingMethod));
  const parcels = props.shipments.filter((s) => !dropOffMethods.has(s.shippingMethod));
  const courierCard = parcels.length > 0 || dropOff.length === 0;
  // A parcel added after the booking is not in it: the card says so and books the rest.
  const covered = new Set(
    (pickups.data ?? []).filter((p) => LIVE_PICKUP.has(p.status)).flatMap((p) => p.shipmentIds)
  );
  const uncovered = parcels.filter((s) => !covered.has(s.id));
  const coveredCount = parcels.length - uncovered.length;
  const weighed = parcels.filter((s) => typeof s.parcel?.weightGrams === 'number');
  const grams = weighed.reduce((sum, s) => sum + (s.parcel?.weightGrams ?? 0), 0);
  const cod = sumCod(parcels);
  const kg = (g: number): string => `${format.number(g / 1000, { maximumFractionDigits: 2 })} kg`;
  const kicker = `${props.carrierLabel}, ${props.connectionName}`;
  const courierExpected = pickup?.status === 'confirmed';
  const allHandedOver = parcels.length === 0 && props.result !== null;

  return (
    <section className="handover-manifest" aria-label={kicker}>
      <header className="handover-manifest__head">
        <h2>
          {props.carrierLabel} <span className="muted-text">{props.connectionName}</span>
        </h2>
        {parcels.length > 0 ? (
          <span className="handover-manifest__summary">
            {plural(parcels.length, copy.summary)}
            {weighed.length > 0 ? `, ${kg(grams)}` : null}
          </span>
        ) : null}
      </header>

      {dropOff.length > 0 ? (
        <div className="handover-dropoff" data-testid="handover-dropoff">
          <div className="handover-step__body">
            <span className="handover-step__value">{copy.dropOff.title}</span>
            <span className="muted-text">{plural(dropOff.length, copy.dropOff.text)}</span>
          </div>
          <div className="handover-step__actions">
            <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
              <Button
                tone="secondary"
                disabled={props.readOnly}
                onClick={() => setDropOffPanel((prev) => ({ open: true, round: prev.round + 1 }))}
              >
                {copy.dropOff.open}
              </Button>
            </ReadOnlyLock>
          </div>
        </div>
      ) : null}

      {courierCard ? (
        <ol className="handover-steps">
          <Step n={1} label={copy.steps.pickup} done={courierExpected}>
            <CourierPickupLine
              capabilities={capabilities.data}
              pickup={pickup}
              parcelCount={uncovered.length}
              coveredCount={coveredCount}
              totalCount={parcels.length}
              readOnly={props.readOnly}
              onBook={() => setPickupPanel((prev) => ({ open: true, round: prev.round + 1 }))}
            >
              {({ status, actions, error }) => (
                <>
                  {status}
                  {actions ? <div className="handover-step__actions">{actions}</div> : null}
                  {error}
                </>
              )}
            </CourierPickupLine>
          </Step>

          <Step n={2} label={copy.steps.handover} done={allHandedOver}>
            <>
              <div className="handover-step__body">
                <span className="handover-step__value">
                  {parcels.length > 0
                    ? plural(parcels.length, copy.handover.waiting)
                    : copy.handover.allDone}
                </span>
              </div>
              {parcels.length > 0 ? (
                <div className="handover-step__actions">
                  <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
                    <Button
                      tone={courierExpected ? 'primary' : 'secondary'}
                      disabled={props.readOnly}
                      onClick={() =>
                        setHandoverPanel((prev) => ({ open: true, round: prev.round + 1 }))
                      }
                    >
                      {copy.handover.open}
                    </Button>
                  </ReadOnlyLock>
                </div>
              ) : null}
            </>
          </Step>

          <Step n={3} label={copy.steps.protocol} done={props.result?.handover != null}>
            {props.result ? (
              <HandoverDone result={props.result} protocol={protocol} />
            ) : (
              <div className="handover-step__body">
                <span className="muted-text">
                  {capabilities.data?.issuesProtocol === false
                    ? copy.done.noProtocol
                    : capabilities.data?.issuesProtocol === null
                      ? copy.protocol.maybe
                      : copy.protocol.before}
                </span>
              </div>
            )}
          </Step>
        </ol>
      ) : null}

      {parcels.length > 0 ? (
        <table className="handover-manifest__table">
          <colgroup>
            <col />
            <col className="handover-manifest__col-waybill" />
            <col className="handover-manifest__col-num" />
            <col className="handover-manifest__col-num" />
          </colgroup>
          <thead>
            <tr>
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
            {parcels.map((s) => {
              const order = s.orderSummary?.orderNumber ?? s.orderId;
              const waybill = s.trackingNumber ?? s.providerShipmentId;
              const created = new Date(s.createdAt).getTime();
              return (
                <tr key={s.id}>
                  <td>
                    <div className="handover-manifest__order">
                      <span className="handover-manifest__order-no">{order}</span>
                      {s.orderSummary?.firstItemName ? (
                        <span className="handover-manifest__item muted-text">
                          {s.orderSummary.firstItemName}
                        </span>
                      ) : null}
                      {coveredCount > 0 && !covered.has(s.id) ? (
                        <StatusBadge tone="neutral" compact>
                          {copy.manifest.notInPickup}
                        </StatusBadge>
                      ) : null}
                      {created < today ? (
                        <StatusBadge tone="warning" compact>
                          {created >= today - DAY_MS
                            ? copy.labelYesterday
                            : interpolate(copy.labelFrom, { date: format.date(s.createdAt) })}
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
              <th scope="row" colSpan={2}>
                {interpolate(t.total, {
                  parcels: plural(parcels.length, t.parcels),
                  of: String(parcels.length),
                })}
              </th>
              <td className="handover-manifest__num" data-label={t.weight}>
                {weighed.length > 0 ? kg(grams) : <AbsentValue label={t.noWeight} />}
                {weighed.length > 0 && weighed.length < parcels.length ? (
                  <span className="handover-manifest__note muted-text">
                    {interpolate(t.unweighed, { n: String(parcels.length - weighed.length) })}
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
        <CourierPickupPanel
          key={`pickup-${pickupPanel.round}`}
          open={pickupPanel.open}
          onOpenChange={(open) => setPickupPanel((prev) => ({ ...prev, open }))}
          connectionId={props.connectionId}
          connectionName={props.connectionName}
          kicker={kicker}
          parcels={uncovered}
          capabilities={capabilities.data}
          onBooked={() => setPickupPanel((prev) => ({ ...prev, open: false }))}
        />
      ) : null}
      {dropOff.length > 0 ? (
        <CourierHandoverPanel
          key={`dropoff-${dropOffPanel.round}`}
          mode="dropOff"
          open={dropOffPanel.open}
          onOpenChange={(open) => setDropOffPanel((prev) => ({ ...prev, open }))}
          connectionId={props.connectionId}
          kicker={kicker}
          parcels={dropOff}
          onResult={(result) => {
            setDropOffPanel((prev) => ({ ...prev, open: false }));
            props.onResult(result);
          }}
        />
      ) : null}
      {parcels.length > 0 ? (
        <CourierHandoverPanel
          key={`handover-${handoverPanel.round}`}
          open={handoverPanel.open}
          onOpenChange={(open) => setHandoverPanel((prev) => ({ ...prev, open }))}
          connectionId={props.connectionId}
          kicker={kicker}
          parcels={parcels}
          onResult={onResult}
        />
      ) : null}
    </section>
  );
}

interface HandoverDoneProps {
  result: CourierHandoverResult;
  protocol: ReturnType<typeof useHandoverProtocolDownload>;
}

function HandoverDone({ result, protocol }: HandoverDoneProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const format = useFormat();
  const plural = usePlural();
  const handedOver = result.shipments.filter((s) => s.outcome === 'handed-over').length;
  const relayed = result.shipments.filter((s) => s.relayQueued).length;
  const skipped = SKIPPED_OUTCOMES.map((outcome) => ({
    outcome,
    n: result.shipments.filter((s) => s.outcome === outcome).length,
  })).filter((entry) => entry.n > 0);
  const handover = result.handover;
  return (
    <div className="handover-step__body" data-testid="courier-handover-done">
      {handover ? (
        <>
          <span className="handover-step__value">
            <StatusBadge tone="success" withDot>
              {copy.done.badge}
            </StatusBadge>
            {plural(handedOver, copy.done.count, { time: format.time(handover.createdAt) })}
          </span>
          {handover.hasProtocol ? (
            <div className="handover-step__actions">
              <Button
                tone="secondary"
                disabled={protocol.isDownloading}
                onClick={() => void protocol.download(handover.id)}
              >
                {protocol.isDownloading ? copy.done.downloading : copy.done.download}
              </Button>
            </div>
          ) : handover.protocolIssue ? (
            <ProtocolIssue handover={handover} protocol={protocol} />
          ) : (
            <span className="muted-text">{copy.done.noProtocol}</span>
          )}
          {relayed > 0 ? (
            <span className="muted-text">{plural(relayed, copy.protocol.relay)}</span>
          ) : null}
        </>
      ) : (
        <>
          <span className="handover-step__value">
            <StatusBadge tone="warning" withDot>
              {copy.done.badgeNothing}
            </StatusBadge>
          </span>
          <span className="muted-text">{copy.done.nothing}</span>
        </>
      )}
      {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
      {skipped.length > 0 ? (
        <span className="muted-text">
          {copy.done.skipped}{' '}
          {format.list(
            skipped.map((entry) =>
              interpolate(copy.done.outcome[entry.outcome], { n: String(entry.n) })
            )
          )}
        </span>
      ) : null}
    </div>
  );
}

interface ProtocolIssueProps {
  handover: CourierHandover;
  protocol: ReturnType<typeof useHandoverProtocolDownload>;
}

/**
 * The parcels are handed over but the carrier gave no protocol: say why and
 * let the operator ask again (DHL issues it on the shipment day). The answer
 * replaces the card's handover, so a fetched protocol shows up in place.
 */
function ProtocolIssue(props: ProtocolIssueProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const retry = useRetryHandoverProtocolMutation();
  const handover = retry.data ?? props.handover;
  if (handover.hasProtocol) {
    return (
      <div className="handover-step__actions">
        <Button
          tone="primary"
          disabled={props.protocol.isDownloading}
          onClick={() => void props.protocol.download(handover.id)}
        >
          {props.protocol.isDownloading ? copy.done.downloading : copy.done.download}
        </Button>
      </div>
    );
  }
  const stillLater = retry.data?.protocolIssue === 'later';
  return (
    <>
      <span className={handover.protocolIssue === 'failed' ? 'handover-step__warn' : 'muted-text'}>
        {stillLater
          ? copy.protocolIssue.stillLater
          : handover.protocolIssue === 'later'
            ? copy.protocolIssue.later
            : copy.protocolIssue.failed}
      </span>
      {handover.protocolIssue === 'failed' && handover.protocolIssueMessage ? (
        <CarrierMessage message={handover.protocolIssueMessage} short="" empty="" />
      ) : null}
      <div className="handover-step__actions">
        <Button
          tone="secondary"
          disabled={retry.isPending}
          onClick={() => retry.mutate(handover.id)}
        >
          {retry.isPending ? copy.protocolIssue.retrying : copy.protocolIssue.retry}
        </Button>
      </div>
      {retry.error ? <Alert tone="error">{describeApiError(retry.error)}</Alert> : null}
    </>
  );
}
