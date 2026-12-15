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
import { useState, type FormEvent, type ReactElement } from 'react';
import {
  AbsentValue,
  Alert,
  Button,
  CopyableId,
  PlatformChip,
  StatusBadge,
} from '@openlinker/ui';
import { BenchIcon } from '../../bench';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { OrderIdentityCell } from '../../orders';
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
  /** Codes of the other cards' parcels, to tell a parcel scanned at the wrong courier. */
  foreignCodes?: ReadonlyMap<string, string>;
  /** On a phone, the way back to the list of carrier accounts. */
  onBack?: () => void;
}

const SKIPPED_OUTCOMES: readonly Exclude<HandoverShipmentOutcome, 'handed-over'>[] = [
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
  const [pickupPanel, setPickupPanel] = useState({ open: false, round: 0 });
  const [ownHandover, setOwnHandover] = useState({ open: false, round: 0 });
  const [dropOffPanel, setDropOffPanel] = useState({ open: false, round: 0 });
  const [handoverRound, setHandoverRound] = useState(0);
  const [scanned, setScanned] = useState('');
  const [pendingCode, setPendingCode] = useState<string | undefined>(undefined);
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
    if (result.handover?.hasProtocol) void protocol.download(result.handover.id);
  };

  // A parcel the seller drops off at a locker needs no courier and is on no protocol.
  const dropOffMethods = new Set(capabilities.data?.dropOffMethods ?? []);
  const dropOff = props.shipments.filter((s) => dropOffMethods.has(s.shippingMethod));
  const parcels = props.shipments.filter((s) => !dropOffMethods.has(s.shippingMethod));
  const courierCard = parcels.length > 0 || dropOff.length === 0;
  // A parcel added after the booking is not in it: the table groups it apart and the ticket books the rest.
  const covered = new Set(
    (pickups.data ?? []).filter((p) => LIVE_PICKUP.has(p.status)).flatMap((p) => p.shipmentIds)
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
  });
  const issuesProtocol = capabilities.data?.issuesProtocol;
  // Where the card stands: booking, then handing over, then the protocol.
  const stage = props.result?.handover ? (props.result.handover.hasProtocol ? 3 : 2) : courierExpected ? 1 : 0;

  const scanToHandover = (e: FormEvent): void => {
    e.preventDefault();
    if (!scanned.trim() || parcels.length === 0 || props.readOnly) return;
    setPendingCode(scanned);
    setScanned('');
    setHandoverOpen(true);
  };
  const handedOut = props.result?.shipments.filter((s) => s.outcome === 'handed-over').length ?? 0;
  const total = parcels.length + handedOut;

  return (
    <section
      id={props.anchorId}
      className={problem ? 'courier-view courier-view--attention' : 'courier-view'}
      aria-label={kicker}
    >
      <CourierPickupLine
        capabilities={capabilities.data}
        pickup={pickup}
        carrierLabel={props.carrierLabel}
        parcelCount={uncovered.length}
        coveredCount={coveredCount}
        totalCount={parcels.length}
        readOnly={props.readOnly}
        onBook={() => setPickupPanel((prev) => ({ open: true, round: prev.round + 1 }))}
      >
        {(ticket) => (
          <div className="courier-view__parts" data-testid={courierCard ? 'courier-pickup-line' : undefined}>
            <div className="courier-stage" data-testid={courierCard ? undefined : 'handover-dropoff'}>
              <div className="courier-stage__crumbs">
                {props.onBack ? (
                  <button type="button" className="courier-stage__back" onClick={props.onBack}>
                    <BenchIcon.Back size={16} />
                    {copy.rail.back}
                  </button>
                ) : null}
                <PlatformChip platform={props.carrier} name={props.carrierLabel} />
                <span className="courier-stage__account" title={props.connectionName}>
                  {props.connectionName}
                </span>
                {parcels.length > 0 ? (
                  <span className="courier-stage__count">
                    {plural(parcels.length, copy.summary)}
                    {weighed.length > 0 ? <span>{kg(grams)}</span> : null}
                  </span>
                ) : null}
              </div>

              {courierCard ? (
                <>
                  <h2 className="courier-stage__title">{ticket.title || copy.dropOff.title}</h2>
                  {ticket.sub ? <div className="courier-stage__sub">{ticket.sub}</div> : null}
                  {coveredCount > 0 && uncovered.length > 0 ? (
                    <p className="courier-stage__sub">
                      {interpolate(copy.pickup.covers, {
                        n: String(coveredCount),
                        of: String(parcels.length),
                      })}
                    </p>
                  ) : null}
                  <div className="courier-stage__actions">
                    {parcels.length > 0 ? (
                      <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
                        <Button
                          tone={courierExpected || !ticket.actions ? 'primary' : 'secondary'}
                          disabled={props.readOnly}
                          onClick={() => setHandoverOpen(true)}
                        >
                          {interpolate(copy.handover.openCount, { n: String(parcels.length) })}
                        </Button>
                      </ReadOnlyLock>
                    ) : null}
                    {ticket.actions}
                  </div>
                  {ticket.error}
                  {parcels.length > 0 ? (
                    <form className="courier-scanline" onSubmit={scanToHandover}>
                      <BenchIcon.Keyboard size={16} />
                      <input
                        className="courier-scanline__input"
                        value={scanned}
                        onChange={(e) => setScanned(e.target.value)}
                        placeholder={copy.scanLine.placeholder}
                        aria-label={copy.scanLine.label}
                        disabled={props.readOnly}
                      />
                      <kbd className="courier-scanline__key">{copy.scanLine.key}</kbd>
                    </form>
                  ) : allHandedOver ? (
                    <p className="courier-stage__done">{copy.handover.allDone}</p>
                  ) : null}
                </>
              ) : (
                <>
                  <h2 className="courier-stage__title">{copy.dropOff.title}</h2>
                  <div className="courier-stage__sub">{plural(dropOff.length, copy.dropOff.text)}</div>
                  <div className="courier-stage__actions">
                    <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
                      <Button
                        tone="primary"
                        disabled={props.readOnly}
                        onClick={() => setDropOffPanel((prev) => ({ open: true, round: prev.round + 1 }))}
                      >
                        {interpolate(copy.dropOff.openCount, { n: String(dropOff.length) })}
                      </Button>
                    </ReadOnlyLock>
                  </div>
                </>
              )}
            </div>

            <div className="courier-list">
              {parcels.length > 0 ? (
                <ManifestTable
                  shipments={parcels}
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
              ) : null}
              {dropOff.length > 0 ? (
                courierCard ? (
                  <div className="courier-stage__dropoff" data-testid="handover-dropoff">
                    <div>
                      <h3>{copy.dropOff.title}</h3>
                      <p>{plural(dropOff.length, copy.dropOff.text)}</p>
                    </div>
                    <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
                      <Button
                        tone="secondary"
                        disabled={props.readOnly}
                        onClick={() => setDropOffPanel((prev) => ({ open: true, round: prev.round + 1 }))}
                      >
                        {interpolate(copy.dropOff.openCount, { n: String(dropOff.length) })}
                      </Button>
                    </ReadOnlyLock>
                  </div>
                ) : (
                  <ManifestTable shipments={dropOff} groups={null} locker />
                )
              ) : null}
            </div>

            <aside className="courier-side" aria-label={copy.side.label}>
              {courierCard ? (
                <div className="courier-side__block">
                  <div className="courier-side__head">
                    <h3>{copy.side.progress}</h3>
                    <span className="courier-side__count">
                      <b>{handedOut}</b> / {total} {copy.side.handedOut}
                    </span>
                  </div>
                  <ol className="courier-segments" aria-label={copy.steps.label}>
                    {[copy.steps.pickup, copy.steps.handover, copy.steps.protocol].map((label, i) => (
                      <li key={label} className={i < stage ? 'is-done' : i === stage ? 'is-now' : undefined}>
                        <span>{label}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              {courierCard ? (
                <div className="courier-doc">
                  <div className="courier-doc__head">
                    <BenchIcon.Truck size={18} />
                    <h3>{copy.side.courier}</h3>
                    {ticket.badge}
                  </div>
                  {ticket.details ?? <p className="courier-side__note">{copy.side.noBooking}</p>}
                  {ticket.cancel ? <div className="courier-doc__foot">{ticket.cancel}</div> : null}
                </div>
              ) : null}

              <div className="courier-doc">
                <div className="courier-doc__head">
                  <BenchIcon.Note size={18} />
                  <h3>{copy.steps.protocol}</h3>
                </div>
                {props.result ? (
                  <HandoverDone result={props.result} protocol={protocol} />
                ) : issuesProtocol === false || !courierCard ? (
                  <p className="courier-side__note">{copy.done.noProtocol}</p>
                ) : (
                  <>
                    <p className="courier-side__note">
                      {issuesProtocol === null ? copy.protocol.maybe : copy.protocol.before}
                    </p>
                    <Button tone="secondary" disabled>
                      {copy.done.download}
                    </Button>
                  </>
                )}
              </div>
            </aside>
          </div>
        )}
      </CourierPickupLine>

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
          key={`handover-${handoverRound}`}
          open={handoverOpen}
          onOpenChange={(open) => {
            if (!open) setPendingCode(undefined);
            setHandoverOpen(open);
          }}
          connectionId={props.connectionId}
          kicker={kicker}
          parcels={parcels}
          foreignCodes={props.foreignCodes}
          initialCode={pendingCode}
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
      <tr key={s.id}>
        <td className="handover-manifest__order-cell">
          <div className="handover-manifest__order">
            <OrderIdentityCell
              orderId={s.orderId}
              orderNumber={s.orderSummary?.orderNumber}
              firstItemName={s.orderSummary?.firstItemName}
              firstItemImageUrl={s.orderSummary?.firstItemImageUrl}
              itemCount={s.orderSummary?.itemCount}
            />
            {who ? <span className="handover-manifest__who muted-text">{who}</span> : null}
          </div>
        </td>
        <td className="handover-manifest__waybill" data-label={t.waybill}>
          {waybill ? (
            <span className="handover-manifest__waybill-line">
              <CopyableId id={waybill} copyLabel={t.copyWaybill} />
              {tracking ? (
                <a href={tracking} target="_blank" rel="noreferrer" className="handover-manifest__track">
                  {t.track}
                </a>
              ) : null}
            </span>
          ) : (
            <AbsentValue label={t.noWaybill} />
          )}
        </td>
        <td
          className={
            days >= 5
              ? 'handover-manifest__age handover-manifest__age--late'
              : days >= 2
                ? 'handover-manifest__age handover-manifest__age--old'
                : 'handover-manifest__age'
          }
          data-label={t.age}
          title={interpolate(t.labelFrom, { date: format.date(s.createdAt) })}
        >
          {days === 0 ? t.ageToday : days === 1 ? t.ageYesterday : plural(days, t.ageDays)}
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
            <Button
              tone="ghost"
              className="handover-manifest__print-button"
              disabled={label.isDownloading}
              onClick={() => void label.download(s.id)}
            >
              {t.printLabel}
            </Button>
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
    <table className="handover-manifest__table">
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
