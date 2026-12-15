/**
 * Courier pickup line + panel (#831)
 *
 * Step 1 ("Odbiór") of a courier handover card: what the courier booking for
 * the card's parcels stands at, with the one action that state allows, and the
 * side panel where the operator books it (what goes, the day and, when the
 * carrier proposes them, the hours). No booking is a normal state - a standing
 * pickup or a drop-off needs none - so it reads neutral, never as a gap.
 *
 * @module features/shipments/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  ConfirmDialog,
  CopyableId,
  SegmentedControl,
  SidePanel,
  StatusBadge,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import {
  getBcp47Locale,
  interpolate,
  useActiveLocale,
  useFormat,
  useMessages,
  usePlural,
} from '../../../shared/i18n';
import { RadioCardGroup } from '../../../shared/ui/radio-card-group';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type {
  CourierPickup,
  CourierPickupCapabilities,
  PickupWindow,
  Shipment,
} from '../api/shipments.types';
import {
  useBookCourierPickupMutation,
  useCourierPickupActionMutation,
  usePickupWindowsQuery,
} from '../hooks/use-courier-pickup';
import { useNow } from '../../../shared/hooks/use-now';
import {
  pickupTimeIsOver,
  pickupWindowEnd,
  pickupWindowStart,
} from '../lib/courier-handover-day';
import { nextWorkingDays, parseLocalYmd, toLocalYmd } from '../lib/pickup-days';

const DAYS_OFFERED = 3;

function windowKey(w: PickupWindow): string {
  return `${w.date}|${w.from}|${w.to}`;
}

/** "śr 16.12" in the active language. */
function useDayLabel(): (ymd: string) => string {
  const tag = getBcp47Locale(useActiveLocale());
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat(tag, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    });
    return (ymd: string) => fmt.format(parseLocalYmd(ymd));
  }, [tag]);
}

export function useWhen(): (w: PickupWindow | null) => string | null {
  const day = useDayLabel();
  return (w) => (w ? `${day(w.date)}, ${w.from}-${w.to}` : null);
}

export { pickupTimeIsOver };

/** "Dziś, śr 16.12", "Jutro, czw 17.12", or the day alone further out. */
export function useDayWord(): (ymd: string, now: Date) => string {
  const copy = useMessages('shipments').courierHandover.pickup.panel;
  const day = useDayLabel();
  return (ymd, now) => {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (ymd === toLocalYmd(now)) return interpolate(copy.dayToday, { day: day(ymd) });
    if (ymd === toLocalYmd(tomorrow)) return interpolate(copy.dayTomorrow, { day: day(ymd) });
    return day(ymd);
  };
}

/** The newest live booking that holds any of these parcels; a cancelled one frees them. */
export function findCardPickup(
  pickups: readonly CourierPickup[] | undefined,
  shipmentIds: readonly string[]
): CourierPickup | null {
  const ids = new Set(shipmentIds);
  return (
    pickups?.find((p) => p.status !== 'cancelled' && p.shipmentIds.some((id) => ids.has(id))) ??
    null
  );
}

/** "17 h 40 min", "40 min": how long until a moment, rounded down to the minute. */
function useDuration(): (ms: number) => string {
  const t = useMessages('shipments').courierHandover.pickup.ticket;
  return (ms) => {
    const minutes = Math.max(1, Math.floor(ms / 60_000));
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return interpolate(t.minutes, { m: String(m) });
    if (m === 0) return interpolate(t.hours, { h: String(h) });
    return interpolate(t.hoursMinutes, { h: String(h), m: String(m) });
  };
}

interface TicketWhenProps {
  pickup: CourierPickup;
  now: Date;
}

/**
 * The booked courier as the operator reads it across the room: the day in
 * words, the window set large, and how long until it opens. The window is the
 * one fact on the card worth that size, so nothing else here competes with it.
 */
function TicketWhen({ pickup, now }: TicketWhenProps): ReactElement {
  const copy = useMessages('shipments').courierHandover.pickup;
  const dayWord = useDayWord();
  const duration = useDuration();
  const w = pickup.window;
  if (!w) {
    return <span className="handover-ticket__window handover-ticket__window--none">{copy.noWindowWhen}</span>;
  }
  const dayText = dayWord(w.date, now);
  const start = pickupWindowStart(pickup);
  const end = pickupWindowEnd(pickup);
  let countdown: string | null = null;
  if (pickup.status === 'confirmed' && start && end) {
    if (now < start) countdown = interpolate(copy.ticket.in, { duration: duration(start.getTime() - now.getTime()) });
    else if (now <= end) countdown = interpolate(copy.ticket.now, { to: w.to });
  }
  return (
    <>
      <span className="handover-ticket__day">{dayText}</span>
      <span className="handover-ticket__window">
        {w.from}-{w.to}
      </span>
      {countdown ? <span className="handover-ticket__countdown">{countdown}</span> : null}
    </>
  );
}

type ConfirmKind = 'cancel' | 'abandon' | 'missed';

interface PickupLineProps {
  capabilities: CourierPickupCapabilities | undefined;
  pickup: CourierPickup | null;
  carrierLabel: string;
  /** Parcels the next booking would cover: the card's parcels outside any live booking. */
  parcelCount: number;
  /** Of the card's waiting parcels, how many a live booking already covers. */
  coveredCount: number;
  totalCount: number;
  readOnly: boolean;
  onBook: () => void;
  /** Lays the parts out inside the card. */
  children: (parts: {
    /** The state of the booking: the pickup ticket, or why there is none. */
    status: ReactElement;
    /** Actions the state allows; the first one is the one to take. */
    actions: ReactElement | null;
    /** Calling the courier off, kept apart from booking so it is never hit by mistake. */
    cancel: ReactElement | null;
    error: ReactElement | null;
  }) => ReactElement;
}

export function CourierPickupLine(props: PickupLineProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.pickup;
  const when = useWhen();
  const format = useFormat();
  const now = useNow(60_000);
  const action = useCourierPickupActionMutation();
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const caps = props.capabilities;
  if (!caps) return props.children({ status: <span />, actions: null, cancel: null, error: null });

  const lock = (button: ReactElement): ReactElement => (
    <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
      {button}
    </ReadOnlyLock>
  );
  const run = (kind: 'refresh' | 'retry' | 'cancel' | 'missed'): void => {
    if (props.pickup) action.mutate({ pickupId: props.pickup.id, action: kind });
  };
  const act = (
    kind: 'refresh' | 'retry',
    label: string,
    tone: 'primary' | 'secondary' = 'secondary'
  ): ReactElement =>
    lock(
      <Button tone={tone} disabled={props.readOnly || action.isPending} onClick={() => run(kind)}>
        {label}
      </Button>
    );
  const ask = (kind: ConfirmKind, label: string, tone: 'secondary' | 'danger'): ReactElement =>
    lock(
      <Button
        tone={tone === 'danger' ? 'ghost' : tone}
        className={tone === 'danger' ? 'handover-cancel-button' : undefined}
        disabled={props.readOnly || action.isPending}
        onClick={() => setConfirm(kind)}
      >
        {label}
      </Button>
    );
  const bookButton = (label: string, tone: 'primary' | 'secondary' = 'secondary'): ReactElement =>
    lock(
      <Button tone={tone} disabled={props.readOnly || props.parcelCount === 0} onClick={props.onBook}>
        {label}
      </Button>
    );

  const pickup = props.pickup;
  // Furgonetka and InPost drop only an order still in their queue; a confirmed one is theirs to call off.
  const cancellable =
    caps.canCancel &&
    (pickup?.status === 'requested' || (pickup?.status === 'confirmed' && caps.canCancelConfirmed));
  const reference = pickup?.carrierPickupReference ? (
    <span className="handover-ticket__meta handover-ticket__reference">
      <span className="muted-text">{t.ticket.reference}</span>
      <CopyableId id={pickup.carrierPickupReference} copyLabel={t.ticket.copyReference} />
    </span>
  ) : null;
  const booked = pickup ? (
    <span className="handover-ticket__meta muted-text">
      {interpolate(t.ticket.booked, { when: format.dateTime(pickup.createdAt) })}
    </span>
  ) : null;

  let status: ReactElement;
  let actions: ReactElement | null = null;
  let cancel: ReactElement | null = null;
  if (!pickup) {
    status = (
      <>
        <span className="handover-ticket__state">{t.notBooked}</span>
        <span className="muted-text">{caps.canBook ? t.notBookedHint : t.cannotBook}</span>
      </>
    );
    actions = caps.canBook && props.parcelCount > 0 ? bookButton(t.book, 'primary') : null;
  } else if (pickup.status === 'confirmed') {
    const over = props.coveredCount > 0 && pickupTimeIsOver(pickup, now);
    status = (
      <>
        <StatusBadge tone="success" withDot>
          {t.confirmed}
        </StatusBadge>
        <TicketWhen pickup={pickup} now={now} />
        {over ? <span className="handover-step__warn">{t.timeOver}</span> : null}
        {reference}
        {booked}
        {caps.canCancel && !caps.canCancelConfirmed ? (
          <span className="muted-text">{t.cancelAtCarrier}</span>
        ) : null}
      </>
    );
    if (over) actions = ask('missed', t.action.missed, 'secondary');
  } else if (pickup.status === 'refused') {
    status = (
      <>
        <StatusBadge tone="error" withDot>
          {t.refused}
        </StatusBadge>
        <span className="handover-ticket__state">
          {interpolate(t.ticket.refusedBy, { carrier: props.carrierLabel })}
        </span>
        <CarrierMessage message={pickup.errorMessage} short={t.refusedShort} empty={t.refusedText} inline />
      </>
    );
    actions = caps.canBook && props.parcelCount > 0 ? bookButton(t.action.rebook, 'primary') : null;
  } else if (pickup.status === 'missed') {
    status = (
      <>
        <StatusBadge tone="warning" withDot>
          {t.missed}
        </StatusBadge>
        <span className="handover-ticket__state">{when(pickup.window) ?? t.noWindowWhen}</span>
        <span className="muted-text">{t.missedText}</span>
      </>
    );
    actions = caps.canBook && props.parcelCount > 0 ? bookButton(t.action.rebook, 'primary') : null;
  } else if (pickup.status === 'failed') {
    status = (
      <>
        <StatusBadge tone="warning" withDot>
          {t.failed}
        </StatusBadge>
        <CarrierMessage message={pickup.errorMessage} short={t.failedShort} empty={t.failedText} inline />
      </>
    );
    actions = act('retry', t.action.retry, 'primary');
    cancel = ask('abandon', t.action.abandon, 'danger');
  } else {
    // `requested`, and `draft` for the moment before the carrier was called.
    status = (
      <>
        <StatusBadge tone="info" withDot pulse>
          {t.requested}
        </StatusBadge>
        <TicketWhen pickup={pickup} now={now} />
        <span className="muted-text">{t.ticket.waitingAnswer}</span>
        {booked}
      </>
    );
    actions = pickup.status === 'requested' ? act('refresh', t.action.refresh) : null;
  }
  const live = pickup !== null && pickup.status !== 'refused' && pickup.status !== 'missed';
  if (live && props.coveredCount < props.totalCount && props.parcelCount > 0) {
    status = (
      <>
        {status}
        <span className="muted-text">
          {interpolate(t.covers, { n: String(props.coveredCount), of: String(props.totalCount) })}
        </span>
      </>
    );
    if (caps.canBook) {
      const rest = bookButton(interpolate(t.bookRest, { n: String(props.parcelCount) }));
      actions = actions ? (
        <>
          {actions}
          {rest}
        </>
      ) : (
        rest
      );
    }
  }
  if (cancellable) cancel = ask('cancel', t.action.cancel, 'danger');

  const dialog = pickup ? confirmCopy(t, confirm, props.carrierLabel, when(pickup.window)) : null;
  return (
    <>
      {props.children({
        status: (
          <div className="handover-ticket" data-testid="courier-pickup-line">
            {status}
          </div>
        ),
        actions,
        cancel,
        error: action.error ? (
          <Alert tone="error" title={t.actionFailed}>
            {describeApiError(action.error)}
          </Alert>
        ) : null,
      })}
      {dialog && confirm ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirm(null)}
          tone={confirm === 'missed' ? 'default' : 'danger'}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirm}
          cancelLabel={t.confirm.keep}
          initialFocus="cancel"
          isConfirming={action.isPending}
          onConfirm={() => {
            run(confirm === 'missed' ? 'missed' : 'cancel');
            setConfirm(null);
          }}
        />
      ) : null}
    </>
  );
}

type PickupCopy = ReturnType<typeof useMessages<'shipments'>>['courierHandover']['pickup'];

function confirmCopy(
  t: PickupCopy,
  kind: ConfirmKind | null,
  carrier: string,
  when: string | null
): { title: string; description: string; confirm: string } | null {
  if (kind === null) return null;
  const c = t.confirm[kind];
  return {
    title: c.title,
    description: interpolate(c.description, { carrier, when: when ?? t.noWindowWhen }),
    confirm: c.confirm,
  };
}

interface PickupPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  connectionName: string;
  kicker: string;
  parcels: readonly Shipment[];
  capabilities: CourierPickupCapabilities;
  onBooked: () => void;
}

export function CourierPickupPanel(props: PickupPanelProps): ReactElement {
  const t = useMessages('shipments').courierHandover.pickup.panel;
  const plural = usePlural();
  const format = useFormat();
  const dayLabel = useDayLabel();
  const shipmentIds = useMemo(() => props.parcels.map((p) => p.id), [props.parcels]);
  const grams = props.parcels.reduce((sum, p) => sum + (p.parcel?.weightGrams ?? 0), 0);
  const when = useWhen();
  const [days] = useState(() => nextWorkingDays(new Date(), DAYS_OFFERED));
  const [day, setDay] = useState(days[0]);
  const [chosen, setChosen] = useState<string | null>(null);
  const book = useBookCourierPickupMutation();
  const proposes = props.capabilities.proposesWindows;
  const windows = usePickupWindowsQuery(
    { connectionId: props.connectionId, shipmentIds, readyDate: day },
    props.open && proposes
  );
  const offered = windows.data?.windows ?? [];
  const picked = offered.find((w) => windowKey(w) === chosen) ?? null;
  const today = toLocalYmd(new Date());
  const tomorrow = toLocalYmd(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const description = plural(shipmentIds.length, t.description);
  const summary =
    grams > 0
      ? `${description.replace(/\.$/, '')}, ${format.number(grams / 1000, { maximumFractionDigits: 2 })} kg.`
      : description;
  // No window on a loaded day: the carrier takes the day alone and sets the hour (InPost on Allegro).
  const dayOnly = proposes && windows.isSuccess && offered.length === 0 && windows.data.dayOnly;
  const canSubmit =
    shipmentIds.length > 0 && !book.isPending && (!proposes || picked !== null || dayOnly);
  const waitsForHours = proposes && windows.isSuccess && offered.length > 0 && picked === null;

  const submit = (): void => {
    book.mutate(
      {
        connectionId: props.connectionId,
        shipmentIds: [...shipmentIds],
        // A carrier that picks the time takes no date either (InPost has no such field).
        ...(proposes ? { readyDate: day } : {}),
        ...(proposes && picked ? { window: picked } : {}),
      },
      { onSuccess: props.onBooked }
    );
  };

  let hours: ReactElement;
  if (!proposes) {
    hours = <p className="muted-text">{t.carrierPicks}</p>;
  } else if (windows.isLoading) {
    hours = (
      <p className="muted-text" aria-busy="true">
        {t.windowsLoading}
      </p>
    );
  } else if (windows.isError) {
    hours = (
      <Alert tone="error" title={t.windowsError}>
        {describeApiError(windows.error)}
      </Alert>
    );
  } else if (offered.length === 0) {
    hours = <p className="muted-text">{dayOnly ? t.dayOnly : t.noWindows}</p>;
  } else {
    hours = (
      <>
        <RadioCardGroup
          name={`pickup-window-${props.connectionId}`}
          aria-label={t.hours}
          value={chosen}
          onChange={setChosen}
          options={offered.map((w) => ({
            value: windowKey(w),
            title: w.date === day ? `${w.from}-${w.to}` : when(w) ?? '',
          }))}
        />
        <p className="muted-text">{t.windowsHint}</p>
      </>
    );
  }

  return (
    <SidePanel
      open={props.open}
      onOpenChange={props.onOpenChange}
      kicker={props.kicker}
      title={t.title}
      description={summary}
      footer={
        <div className="courier-pickup-panel__foot">
          {!props.capabilities.canCancel ? (
            <p className="courier-pickup-panel__note">{t.noCancel}</p>
          ) : !props.capabilities.canCancelConfirmed ? (
            <p className="courier-pickup-panel__note">{t.cancelWhileWaiting}</p>
          ) : null}
          {waitsForHours ? <p className="muted-text">{t.pickHint}</p> : null}
          <div className="courier-pickup-panel__buttons">
            <Button tone="ghost" onClick={() => props.onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button tone="primary" disabled={!canSubmit} onClick={submit}>
              {book.isPending
                ? t.submitting
                : picked
                  ? interpolate(t.submitWhen, { when: when(picked) ?? '' })
                  : t.submit}
            </Button>
          </div>
        </div>
      }
    >
      <div className="courier-pickup-panel">
        <details className="courier-pickup-panel__summary">
          <summary>{summary}</summary>
          <ul>
            {props.parcels.map((p) => (
              <li key={p.id}>
                <span>{p.orderSummary?.orderNumber ?? p.orderId}</span>
                <span className="muted-text">{p.trackingNumber ?? p.providerShipmentId}</span>
              </li>
            ))}
          </ul>
        </details>
        {book.error ? (
          <Alert tone="error" title={t.bookFailed}>
            {describeApiError(book.error)}
          </Alert>
        ) : null}
        <section>
          <span className="courier-pickup-panel__label">{t.address}</span>
          <p className="muted-text">
            {interpolate(t.addressNote, { name: props.connectionName })}{' '}
            <Link to={`/connections/${props.connectionId}`}>{t.addressLink}</Link>
          </p>
        </section>
        {proposes ? (
          <>
            <section>
              <span className="courier-pickup-panel__label" id={`pickup-day-${props.connectionId}`}>
                {t.day}
              </span>
              <SegmentedControl
                aria-labelledby={`pickup-day-${props.connectionId}`}
                value={day}
                onChange={(next) => {
                  setDay(next);
                  setChosen(null);
                }}
                options={days.map((d) => ({
                  value: d,
                  label:
                    d === today
                      ? interpolate(t.dayToday, { day: dayLabel(d) })
                      : d === tomorrow
                        ? interpolate(t.dayTomorrow, { day: dayLabel(d) })
                        : dayLabel(d),
                }))}
              />
            </section>
            <section>
              <span className="courier-pickup-panel__label">{t.hours}</span>
              {hours}
            </section>
          </>
        ) : (
          <section>
            <span className="courier-pickup-panel__label">{t.term}</span>
            {hours}
          </section>
        )}
      </div>
    </SidePanel>
  );
}

/** Above this a carrier's message is a dump (a schema error, a stack), not a sentence. */
const SHORT_CARRIER_MESSAGE = 140;

interface CarrierMessageProps {
  message: string | null;
  /** Said instead of a long message, which then folds under it; empty when the line above already says it. */
  short: string;
  /** Said when the carrier gave no message at all. */
  empty: string;
  /** Show the start of a long message in place, not only a short label. */
  inline?: boolean;
}

/**
 * A carrier's own words, kept readable: a short message is shown as it is, a
 * long one (DPD answers with a whole XML schema error) folds under one plain
 * sentence, so it can still be copied into a support ticket.
 */
export function CarrierMessage(props: CarrierMessageProps): ReactElement {
  const copy = useMessages('shipments').courierHandover.pickup;
  if (!props.message) return <span className="muted-text">{props.empty}</span>;
  if (props.message.length <= SHORT_CARRIER_MESSAGE) {
    return <span className="muted-text carrier-message">{props.message}</span>;
  }
  // On the card the reason is read without a click: its start, then the rest on demand.
  const lead = props.inline ? `${props.message.slice(0, SHORT_CARRIER_MESSAGE).trimEnd()}...` : props.short;
  return (
    <span className="muted-text carrier-message">
      {lead || null}
      <details className="carrier-message__details">
        <summary>{copy.carrierDetails}</summary>
        <span>{props.message}</span>
      </details>
    </span>
  );
}
