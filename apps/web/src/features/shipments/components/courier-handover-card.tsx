/**
 * Courier Handover Card (#831)
 *
 * One carrier account's parcels waiting for the courier. The card leads with
 * the booked courier as a ticket (the day, the window set large, how long until
 * it opens), keeps the actions in one column beside it so "book", "hand over"
 * and "download the protocol" read as a sequence, and lists the parcels below
 * as the protocol lists them, grouped by whether the booking covers them. The
 * handover itself happens in its own panel, where nothing starts ticked.
 *
 * @module features/shipments/components
 */
import { DO_NOT_SEND_REASON_VALUES } from '../api/display-status.types';
import { useState, type ReactElement } from 'react';
import {
  ErrorPopoverTooltip,
  AbsentValue,
  Alert,
  Button,
  PlatformChip,
  StatusBadge,
} from '@openlinker/ui';
import { BenchIcon } from '../../bench';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { OrderSummaryMenuCell } from '../../orders';
import type {
  CourierHandover,
  CourierHandoverResult,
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
import { useLabelDownload } from '../hooks/use-label-download';
import { buildCarrierTrackingUrl } from '../lib/carrier-tracking-url';
import { cardHasProblem, daysWaiting, LIVE_PICKUP } from '../lib/courier-handover-day';
import { isLockerTemplate, LOCKER_TEMPLATE_GABARYT } from '../lib/parcel-templates';
import { HandoverProtocolButtons } from './handover-protocol-buttons';
import { CourierHandoverPanel } from './courier-handover-panel';
import {
  CarrierMessage,
  CourierPickupLine,
  CourierPickupPanel,
  findCardPickup,
  useWhen,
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
  /** Anchor the day summary links to. */
  anchorId?: string;
  /** Controlled handover panel, so the page's "courier is here" bar can open it. */
  handoverOpen?: boolean;
  onHandoverOpenChange?: (open: boolean) => void;
  /** On a phone, the way back to the list of carrier accounts. */
  onBack?: () => void;
}

const SKIPPED_OUTCOMES: readonly Exclude<HandoverShipmentOutcome, 'handed-over' | 'do-not-send'>[] = [
  'already-handed-over',
  'not-eligible',
  'other-connection',
  'not-found',
];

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
  const format = useFormat();
  const plural = usePlural();
  const when = useWhen();
  const protocol = useHandoverProtocolDownload();
  const capabilities = useCourierPickupCapabilitiesQuery(props.connectionId, props.carrier);
  const pickups = useCourierPickupsQuery(props.connectionId, props.todaySince);
  // Parcels already handed over still belong to the card's pickup: the courier comes for them too.
  const pickup = findCardPickup(pickups.data, [
    ...props.shipments.map((s) => s.id),
    ...(props.result?.shipments.map((s) => s.shipmentId) ?? []),
  ]);
  // Each panel is remounted per opening (`round`) so it starts fresh; kept mounted to animate out.
  const [pickupPanel, setPickupPanel] = useState<{ open: boolean; round: number; exclude?: readonly string[] }>({
    open: false,
    round: 0,
  });
  const [ownHandover, setOwnHandover] = useState({ open: false, round: 0 });
  const [dropOffPanel, setDropOffPanel] = useState({ open: false, round: 0 });
  const [handoverRound, setHandoverRound] = useState(0);
  const handoverOpen = props.handoverOpen ?? ownHandover.open;
  const setHandoverOpen = (open: boolean): void => {
    if (open) setHandoverRound((r) => r + 1);
    if (props.onHandoverOpenChange) props.onHandoverOpenChange(open);
    else setOwnHandover((prev) => ({ ...prev, open }));
  };

  const onResult = (result: CourierHandoverResult): void => {
    setHandoverOpen(false);
    props.onResult(result);
    // The courier signs it while he waits, so it should not take another click.
    if (result.handover?.hasProtocol) void protocol.downloadAll(result.handover);
  };

  // A parcel the seller drops off at a locker needs no courier and is on no protocol.
  const dropOffMethods = new Set(capabilities.data?.dropOffMethods ?? []);
  const dropOff = props.shipments.filter((s) => dropOffMethods.has(s.shippingMethod));
  const parcels = props.shipments.filter((s) => !dropOffMethods.has(s.shippingMethod));
  const courierCard = parcels.length > 0 || dropOff.length === 0;
  // A parcel added after the booking is not in it: the table groups it apart and the ticket books the rest.
  const covered = new Set(
    (pickups.data ?? [])
      .filter((p) => LIVE_PICKUP.has(p.status))
      // Only what the booking still holds: a parcel left behind or refused is free to book again.
      .flatMap((p) => p.activeShipmentIds ?? p.shipmentIds)
  );
  const uncovered = parcels.filter((s) => !covered.has(s.id));
  const coveredCount = parcels.length - uncovered.length;
  const weighed = parcels.filter((s) => typeof s.parcel?.weightGrams === 'number');
  const grams = weighed.reduce((sum, s) => sum + (s.parcel?.weightGrams ?? 0), 0);
  const kg = (g: number): string => `${format.number(g / 1000, { maximumFractionDigits: 2 })} kg`;
  const kicker = `${props.carrierLabel}, ${props.connectionName}`;
  const courierExpected = pickup?.status === 'confirmed';
  const allHandedOver = parcels.length === 0 && props.result !== null;
  const problem = cardHasProblem({
    courierParcels: parcels,
    dropOffParcels: dropOff,
    pickup,
    uncoveredCount: uncovered.length,
    unknown: capabilities.isError || pickups.isError,
  });
  const issuesProtocol = capabilities.data?.issuesProtocol;

  const handButton = (primary: boolean): ReactElement | null =>
    parcels.length > 0 ? (
      <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
        <Button
          tone={primary ? 'primary' : 'secondary'}
          disabled={props.readOnly}
          onClick={() => setHandoverOpen(true)}
        >
          {interpolate(copy.handover.openCount, {
            n: String(parcels.length),
          })}
        </Button>
      </ReadOnlyLock>
    ) : null;
  const oldest = parcels.reduce((max, s) => Math.max(max, daysWaiting(s.createdAt, new Date())), 0);
  const dropOffButton = (primary: boolean): ReactElement => (
    <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
      <Button
        tone={primary ? 'primary' : 'secondary'}
        disabled={props.readOnly}
        onClick={() => setDropOffPanel((prev) => ({ open: true, round: prev.round + 1 }))}
      >
        {interpolate(copy.dropOff.openCount, { n: String(dropOff.length) })}
      </Button>
    </ReadOnlyLock>
  );

  return (
    <section
      id={props.anchorId}
      className={problem ? 'courier-view courier-view--attention' : 'courier-view'}
      aria-label={kicker}
    >
      <div className="courier-view__crumbs">
        {props.onBack ? (
          <button type="button" className="courier-view__back" onClick={props.onBack}>
            <BenchIcon.Back size={16} />
            {copy.rail.back}
          </button>
        ) : null}
        <PlatformChip platform={props.carrier} name={props.carrierLabel} />
        <span className="courier-view__account" title={props.connectionName}>
          {props.connectionName}
        </span>
      </div>

      {courierCard ? (
        <CourierPickupLine
          capabilities={capabilities.data}
          pickup={pickup}
          carrierLabel={props.carrierLabel}
          parcelCount={uncovered.length}
          coveredCount={coveredCount}
          totalCount={parcels.length}
          oldestDays={oldest}
          readOnly={props.readOnly}
          onBook={(exclude) => setPickupPanel((prev) => ({ open: true, round: prev.round + 1, exclude }))}
          loadFailed={capabilities.isError || pickups.isError}
          onReload={() => {
            void capabilities.refetch();
            void pickups.refetch();
          }}
        >
          {(ticket) => {
            // When the courier is on his way, handing over is the act; until then, booking him is.
            const handFirst = courierExpected || !ticket.actions || allHandedOver;
            const handed = props.result?.shipments.filter((r) => r.outcome === 'handed-over').length ?? 0;
            const total = parcels.length + handed;
            const steps: { label: string; state: 'done' | 'now' | 'bad' | 'todo' }[] = [
              { label: plural(total, copy.steps.ready), state: total > 0 ? 'done' : 'todo' },
              {
                label: ticket.step || copy.steps.pickup,
                state: ticket.attention ? 'bad' : courierExpected ? 'done' : 'now',
              },
              {
                label: interpolate(copy.steps.handedCount, { n: String(handed), of: String(total) }),
                state: allHandedOver ? 'done' : courierExpected ? 'now' : 'todo',
              },
              {
                label: copy.steps.protocol,
                state: props.result?.handover?.hasProtocol
                  ? 'done'
                  : props.result
                    ? 'now'
                    : 'todo',
              },
            ];
            return (
              <div className="courier-view__parts" data-testid="courier-pickup-line">
                <h2 className="courier-view__title">{ticket.title}</h2>
                {ticket.sub ? <div className="courier-view__sub">{ticket.sub}</div> : null}
                {coveredCount > 0 && uncovered.length > 0 ? (
                  <p className="courier-view__sub">
                    {interpolate(copy.pickup.covers, {
                      n: String(coveredCount),
                      of: String(parcels.length),
                    })}
                  </p>
                ) : null}

                <div className="courier-desk">
                  <ol className="courier-steps" aria-label={copy.steps.label}>
                    {steps.map((step, i) => (
                      <li key={i} className={`is-${step.state}`}>
                        <span>{step.label}</span>
                      </li>
                    ))}
                  </ol>
                  {ticket.details ? <div className="courier-desk__facts">{ticket.details}</div> : null}
                  {props.result ? (
                    <HandoverDone result={props.result} protocol={protocol} />
                  ) : issuesProtocol === false ? (
                    <p className="courier-desk__note">{copy.done.noProtocol}</p>
                  ) : null}
                  {allHandedOver ? <p className="courier-desk__note">{copy.handover.allDone}</p> : null}
                  <div className="courier-desk__actions">
                    {handFirst ? (
                      <>
                        {handButton(true)}
                        {ticket.actions}
                      </>
                    ) : (
                      <>
                        {ticket.actions}
                        {handButton(false)}
                      </>
                    )}
                    {ticket.cancel ? <span className="courier-desk__cancel">{ticket.cancel}</span> : null}
                  </div>
                  {ticket.error}
                </div>
              </div>
            );
          }}
        </CourierPickupLine>
      ) : (
        <div className="courier-view__parts" data-testid="handover-dropoff">
          <h2 className="courier-view__title">{copy.dropOff.title}</h2>
          <p className="courier-view__sub">{plural(dropOff.length, copy.dropOff.text)}</p>
          <div className="courier-desk courier-desk--plain">
            {issuesProtocol === false ? null : (
              <p className="courier-desk__note">{copy.done.noProtocol}</p>
            )}
            <div className="courier-desk__actions">{dropOffButton(true)}</div>
          </div>
        </div>
      )}

      {parcels.length > 0 ? (
        <div className="courier-parcels">
          <div className="courier-parcels__head">
            <h3>{copy.manifest.title}</h3>
            <span className="courier-parcels__meta">
              {plural(parcels.length, copy.summary)}
              {weighed.length > 0 ? `, ${kg(grams)}` : null}
            </span>
            {oldest >= 3 ? (
              <span className="courier-parcels__warn">
                {plural(oldest, copy.manifest.oldest)}
              </span>
            ) : null}
          </div>
          <ManifestTable
            shipments={parcels}
            rejected={
              // A refused booking, or a confirmed one the carrier took only part of.
              (pickup?.rejectedShipmentIds?.length ?? 0) > 0
                ? new Set((pickup?.rejectedShipmentIds ?? []).filter((id) => !covered.has(id)))
                : undefined
            }
            rejectedReason={
              pickup && (pickup.rejectedShipmentIds?.length ?? 0) > 0
                ? { text: pickup.errorMessage ?? copy.pickup.refusedText, code: pickup.providerCode }
                : undefined
            }
            groups={
              coveredCount > 0 && uncovered.length > 0
                ? {
                    covered,
                    coveredTitle: interpolate(copy.manifest.groupCovered, {
                      when: (pickup && when(pickup.window)) ?? copy.pickup.noWindowWhen,
                      n: String(coveredCount),
                    }),
                    uncoveredTitle: interpolate(copy.manifest.groupUncovered, {
                      n: String(uncovered.length),
                    }),
                  }
                : null
            }
          />
        </div>
      ) : null}

      {dropOff.length > 0 ? (
        courierCard ? (
          <div className="courier-parcels courier-parcels--dropoff" data-testid="handover-dropoff">
            <div className="courier-parcels__head">
              <h3>{copy.dropOff.title}</h3>
              <span className="courier-parcels__meta">{plural(dropOff.length, copy.dropOff.text)}</span>
              <span className="courier-parcels__act">{dropOffButton(false)}</span>
            </div>
          </div>
        ) : (
          <div className="courier-parcels">
            <div className="courier-parcels__head">
              <h3>{copy.manifest.title}</h3>
              <span className="courier-parcels__meta">{plural(dropOff.length, copy.summary)}</span>
            </div>
            <ManifestTable shipments={dropOff} groups={null} locker />
          </div>
        )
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
          exclude={pickupPanel.exclude}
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
          key={`handover-${handoverRound}`}
          open={handoverOpen}
          onOpenChange={setHandoverOpen}
          connectionId={props.connectionId}
          kicker={kicker}
          parcels={parcels}
          issuesProtocol={issuesProtocol}
          onResult={onResult}
        />
      ) : null}
    </section>
  );
}

interface ManifestGroups {
  covered: ReadonlySet<string>;
  coveredTitle: string;
  uncoveredTitle: string;
}

interface ManifestTableProps {
  shipments: readonly Shipment[];
  /** Split rows by the booking; null lists them in one run. */
  groups: ManifestGroups | null;
  /** Locker drop-offs: the point code stands where a courier parcel shows its city. */
  locker?: boolean;
  /** Parcels the carrier refused in the last booking, marked so the operator sees which. */
  rejected?: ReadonlySet<string>;
  /** Why: the carrier's words (or their plain reading) and its code, shown on the mark. */
  rejectedReason?: { text: string; code: string | null };
}

/**
 * The parcels as the protocol lists them: the order, the number the courier
 * scans, how long the parcel has waited and what it weighs, with the total he
 * checks against what he loads. A column nobody filled (no parcel is cash on
 * delivery) is left out rather than shown as a row of dashes.
 */
function ManifestTable(props: ManifestTableProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.manifest;
  const format = useFormat();
  const plural = usePlural();
  const label = useLabelDownload();
  const now = new Date();
  const cod = sumCod(props.shipments);
  const showCod = cod.length > 0;
  const weighed = props.shipments.filter((s) => typeof s.parcel?.weightGrams === 'number');
  const grams = weighed.reduce((sum, s) => sum + (s.parcel?.weightGrams ?? 0), 0);
  const kg = (g: number): string => `${format.number(g / 1000, { maximumFractionDigits: 2 })} kg`;
  const columns = showCod ? 6 : 5;

  const row = (s: Shipment): ReactElement => {
    const waybill = s.trackingNumber ?? s.providerShipmentId;
    const tracking = buildCarrierTrackingUrl(s);
    const days = daysWaiting(s.createdAt, now);
    const where = props.locker ? s.paczkomatId : s.shipTo?.city;
    const who = [s.shipTo?.name, where].filter(Boolean).join(', ');
    const template = s.parcel?.template;
    const size =
      template && isLockerTemplate(template)
        ? interpolate(t.gabaryt, { size: LOCKER_TEMPLATE_GABARYT[template] })
        : null;
    return (
      <tr key={s.id} className={props.rejected?.has(s.id) ? 'is-rejected' : undefined}>
        <td className="handover-manifest__order-cell">
          <div className="handover-manifest__order">
            {s.orderId ? (
              <OrderSummaryMenuCell
                orderId={s.orderId}
                orderNumber={s.orderSummary?.orderNumber}
                firstItemName={s.orderSummary?.firstItemName}
                firstItemImageUrl={s.orderSummary?.firstItemImageUrl}
                firstItemVariantId={s.orderSummary?.firstItemVariantId}
                firstItemProductId={s.orderSummary?.firstItemProductId}
                itemCount={s.orderSummary?.itemCount}
                buyer={s.shipTo?.name}
                city={s.shipTo?.city}
                thumbnailBadge={
                  props.rejected?.has(s.id) ? (
                    <ErrorPopoverTooltip label={t.rejected} title={t.rejected} width={300}>
                      <p className="handover-manifest__reason">{props.rejectedReason?.text}</p>
                      {props.rejectedReason?.code ? (
                        <p className="handover-manifest__reason-code">
                          {interpolate(t.rejectedCode, { code: props.rejectedReason.code })}
                        </p>
                      ) : null}
                    </ErrorPopoverTooltip>
                  ) : undefined
                }
              />
            ) : null}
            {who ? <span className="handover-manifest__who">{who}</span> : null}
          </div>
        </td>
        <td className="handover-manifest__waybill" data-label={t.waybill}>
          {waybill ? (
            <span className="handover-manifest__waybill-line">
              <span className="handover-manifest__code">{waybill}</span>
              <button
                type="button"
                className="handover-manifest__icon"
                title={t.copyWaybill}
                aria-label={t.copyWaybill}
                onClick={() => void navigator.clipboard?.writeText(waybill)}
              >
                <BenchIcon.Copy size={15} />
              </button>
              {tracking ? (
                <a
                  href={tracking}
                  target="_blank"
                  rel="noreferrer"
                  className="handover-manifest__track"
                  title={t.track}
                >
                  {t.track}
                </a>
              ) : null}
            </span>
          ) : (
            <AbsentValue label={t.noWaybill} />
          )}
        </td>
        <td
          className={days >= 3 ? 'handover-manifest__age handover-manifest__age--old' : 'handover-manifest__age'}
          data-label={t.age}
          title={interpolate(t.labelFrom, { date: format.date(s.createdAt) })}
        >
          {days === 0 ? t.ageToday : interpolate(t.ageShort, { n: String(days) })}
        </td>
        <td className="handover-manifest__num handover-manifest__weight" data-label={t.weight}>
          {typeof s.parcel?.weightGrams === 'number' ? (
            kg(s.parcel.weightGrams)
          ) : (
            <AbsentValue label={t.noWeight} />
          )}
          {size ? <span className="handover-manifest__note muted-text">{size}</span> : null}
        </td>
        {showCod ? (
          <td className="handover-manifest__num handover-manifest__cod" data-label={t.cod}>
            {s.cashOnDelivery ? (
              format.money(s.cashOnDelivery.amount, s.cashOnDelivery.currency)
            ) : (
              <AbsentValue label={t.noCod} />
            )}
          </td>
        ) : null}
        <td className="handover-manifest__print">
          {s.labelPdfRef ? (
            <button
              type="button"
              className="handover-manifest__icon handover-manifest__print-button"
              title={t.printLabel}
              aria-label={t.printLabel}
              disabled={label.isDownloading}
              onClick={() => void label.download(s.id)}
            >
              <BenchIcon.Printer size={17} />
            </button>
          ) : null}
        </td>
      </tr>
    );
  };

  const groupHead = (title: string): ReactElement => (
    <tr className="handover-manifest__group">
      <th scope="rowgroup" colSpan={columns}>
        {title}
      </th>
    </tr>
  );

  const groups = props.groups;
  return (
    <table
      className={
        props.locker ? 'handover-manifest__table handover-manifest__table--locker' : 'handover-manifest__table'
      }
    >
      <thead>
        <tr>
          <th scope="col">{t.order}</th>
          <th scope="col" className="handover-manifest__col-waybill">
            {t.waybill}
          </th>
          <th scope="col" className="handover-manifest__col-age">
            {t.age}
          </th>
          <th scope="col" className="handover-manifest__num handover-manifest__col-num">
            {t.weight}
          </th>
          {showCod ? (
            <th scope="col" className="handover-manifest__num handover-manifest__col-num">
              {t.cod}
            </th>
          ) : null}
          <th scope="col" className="handover-manifest__col-print">
            <span className="sr-only">{t.printLabel}</span>
          </th>
        </tr>
      </thead>
      {groups ? (
        <>
          <tbody>
            {groupHead(groups.coveredTitle)}
            {props.shipments.filter((s) => groups.covered.has(s.id)).map(row)}
          </tbody>
          <tbody>
            {groupHead(groups.uncoveredTitle)}
            {props.shipments.filter((s) => !groups.covered.has(s.id)).map(row)}
          </tbody>
        </>
      ) : (
        <tbody>{props.shipments.map(row)}</tbody>
      )}
      <tfoot>
        <tr>
          <th scope="row" colSpan={3} className="handover-manifest__total">
            {interpolate(t.total, { parcels: plural(props.shipments.length, t.parcels) })}
            {showCod ? null : <span className="handover-manifest__note muted-text">{t.noCodAll}</span>}
          </th>
          <td className="handover-manifest__num handover-manifest__weight" data-label={t.weight}>
            {weighed.length > 0 ? kg(grams) : <AbsentValue label={t.noWeight} />}
            {weighed.length > 0 && weighed.length < props.shipments.length ? (
              <span className="handover-manifest__note muted-text">
                {interpolate(t.unweighed, { n: String(props.shipments.length - weighed.length) })}
              </span>
            ) : null}
          </td>
          {showCod ? (
            <td className="handover-manifest__num handover-manifest__cod" data-label={t.cod}>
              {cod.map((c) => format.money(c.amount, c.currency)).join(', ')}
            </td>
          ) : null}
          <td className="handover-manifest__print" />
        </tr>
      </tfoot>
    </table>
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
  const skipped = [
    ...SKIPPED_OUTCOMES.map((outcome) => ({
      text: copy.done.outcome[outcome],
      n: result.shipments.filter((s) => s.outcome === outcome).length,
    })),
    ...DO_NOT_SEND_REASON_VALUES.map((reason) => ({
      text: copy.done.doNotSend[reason],
      n: result.shipments.filter((s) => s.doNotSend === reason).length,
    })),
  ].filter((entry) => entry.n > 0);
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
              <HandoverProtocolButtons handover={handover} protocol={protocol} />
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
              interpolate(entry.text, { n: String(entry.n) })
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
        <HandoverProtocolButtons handover={handover} protocol={props.protocol} tone="primary" />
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
