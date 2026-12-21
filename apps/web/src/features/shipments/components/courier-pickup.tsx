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
  FormField,
  Input,
  Textarea,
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
import { BenchIcon } from '../../bench';
import { parcelOrderLabel } from '../lib/parcel-order-label';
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
import { nextWorkingDays, parseLocalYmd, toLocalYmd, warsawToday } from '../lib/pickup-days';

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

type ConfirmKind = 'cancel' | 'abandon' | 'missed';

/** The booking as the courier screen lays it out: one large line, what follows it, and its facts. */
export interface PickupParts {
  /** The one large line: when the courier comes, or why it does not. */
  title: string;
  /** Under it: how long until the window, or the carrier's reason. */
  sub: ReactElement | null;
  /** The booking's state in words and colour. */
  badge: ReactElement | null;
  /** The booking's state in two or three words, for the pickup step of the stepper. */
  step: string;
  /** Facts for the side card: the booking number, when it was booked, what the carrier allows. */
  details: ReactElement | null;
  /** Actions the state allows; the first one is the one to take. */
  actions: ReactElement | null;
  /** Calling the courier off, kept apart from booking so it is never hit by mistake. */
  cancel: ReactElement | null;
  error: ReactElement | null;
  /** True when the operator must act now: a refusal, no answer, a missed courier. */
  attention: boolean;
}

interface PickupLineProps {
  capabilities: CourierPickupCapabilities | undefined;
  pickup: CourierPickup | null;
  carrierLabel: string;
  /** Parcels the next booking would cover: the card's parcels outside any live booking. */
  parcelCount: number;
  /** Of the card's waiting parcels, how many a live booking already covers. */
  coveredCount: number;
  totalCount: number;
  /** How many days the oldest waiting parcel has waited, so "no courier" says what is at stake. */
  oldestDays?: number;
  readOnly: boolean;
  /** `exclude`: parcels to leave unticked, e.g. the ones the carrier refused. */
  onBook: (exclude?: readonly string[]) => void;
  /**
   * The bookings or the carrier's options could not be read. Shown as such:
   * read as "no booking", it would invite a second courier for parcels one may
   * already be coming for.
   */
  loadFailed?: boolean;
  onReload?: () => void;
  children: (parts: PickupParts) => ReactElement;
}

/** Codes a person can be told about in plain words; the carrier's own text stays one click away. */
/**
 * A booking still `draft` two minutes on was cut off around the carrier call;
 * like `failed`, nobody knows if the carrier got it (mirrors the service rule).
 */
const STUCK_DRAFT_MS = 2 * 60 * 1000;
function isStuckDraft(pickup: CourierPickup, now: number): boolean {
  return pickup.status === 'draft' && now - new Date(pickup.updatedAt).getTime() > STUCK_DRAFT_MS;
}

/** One booking carries at most this many parcels; the service refuses more (Allegro's cap). */
const MAX_PARCELS_PER_BOOKING = 100;

const EXPLAINED_CODES = {
  'pickup.sender-address-mismatch': 'senderAddressMismatch',
  'pickup.already-booked': 'alreadyBooked',
} as const;

export function CourierPickupLine(props: PickupLineProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.pickup;
  const when = useWhen();
  const dayWord = useDayWord();
  const plural = usePlural();
  const duration = useDuration();
  const format = useFormat();
  const now = useNow(60_000);
  const action = useCourierPickupActionMutation();
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const caps = props.capabilities;
  if (props.loadFailed) {
    return props.children({
      title: t.loadErrorTitle,
      sub: <span>{t.loadErrorText}</span>,
      badge: (
        <StatusBadge tone="warning" withDot>
          {t.loadErrorBadge}
        </StatusBadge>
      ),
      step: t.loadErrorBadge,
      details: null,
      actions: props.onReload ? (
        <Button tone="primary" onClick={props.onReload}>
          {t.loadErrorRetry}
        </Button>
      ) : null,
      cancel: null,
      error: null,
      attention: true,
    });
  }
  if (!caps) {
    return props.children({
      title: '',
      sub: null,
      badge: null,
      step: '',
      details: null,
      actions: null,
      cancel: null,
      error: null,
      attention: false,
    });
  }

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
  const ask = (kind: ConfirmKind, label: string, danger: boolean): ReactElement =>
    lock(
      <Button
        tone={danger ? 'ghost' : 'secondary'}
        className={danger ? 'handover-cancel-button' : undefined}
        disabled={props.readOnly || action.isPending}
        onClick={() => setConfirm(kind)}
      >
        {label}
      </Button>
    );
  const bookButton = (
    label: string,
    tone: 'primary' | 'secondary' = 'secondary',
    exclude?: readonly string[]
  ): ReactElement =>
    lock(
      <Button tone={tone} disabled={props.readOnly || props.parcelCount === 0} onClick={() => props.onBook(exclude)}>
        {label}
      </Button>
    );

  const pickup = props.pickup;
  // Furgonetka and InPost drop only an order still in their queue; a confirmed one is theirs to call off.
  const cancellable =
    caps.canCancel &&
    (pickup?.status === 'requested' || (pickup?.status === 'confirmed' && caps.canCancelConfirmed));
  const windowLine = (p: CourierPickup): string =>
    p.window ? `${dayWord(p.window.date, now)}, ${p.window.from}-${p.window.to}` : t.noWindowWhen;
  const countdown = (p: CourierPickup): string | null => {
    const start = pickupWindowStart(p);
    const end = pickupWindowEnd(p);
    if (!start || !end || !p.window) return null;
    if (now < start) return interpolate(t.ticket.in, { duration: duration(start.getTime() - now.getTime()) });
    if (now <= end) return interpolate(t.ticket.now, { to: p.window.to });
    return null;
  };
  const facts = pickup ? (
    <dl className="courier-facts">
      {pickup.carrierPickupReference ? (
        <div>
          <dt>{t.ticket.reference}</dt>
          <dd>
            <CopyableId id={pickup.carrierPickupReference} copyLabel={t.ticket.copyReference} />
          </dd>
        </div>
      ) : null}
      <div>
        <dt>{t.ticket.bookedLabel}</dt>
        <dd>{format.dateTime(pickup.createdAt)}</dd>
      </div>
      {pickup.window ? (
        <div>
          <dt>{t.ticket.windowLabel}</dt>
          <dd>{when(pickup.window)}</dd>
        </div>
      ) : null}
      {/* What support asks for first: the carrier's own code for the refusal. */}
      {pickup.providerCode && (pickup.status === 'refused' || pickup.status === 'failed') ? (
        <div>
          <dt>{t.ticket.errorCode}</dt>
          <dd>
            <CopyableId id={pickup.providerCode} copyLabel={t.ticket.copyErrorCode} />
          </dd>
        </div>
      ) : null}
    </dl>
  ) : null;
  const badgeOf = (tone: 'success' | 'error' | 'warning' | 'info', label: string, pulse = false): ReactElement => (
    <StatusBadge tone={tone} withDot pulse={pulse}>
      {label}
    </StatusBadge>
  );

  let parts: Omit<PickupParts, 'error' | 'cancel'> & { cancel: ReactElement | null };
  if (!pickup) {
    parts = {
      title: caps.canBook ? t.ticket.titleNone : t.cannotBook,
      sub: (
        <span>
          {!caps.canBook
            ? t.ticket.subCannotBook
            : (props.oldestDays ?? 0) >= 2
              ? plural(props.oldestDays ?? 0, t.ticket.subOldest)
              : t.notBookedHint}
        </span>
      ),
      badge: null,
      step: t.ticket.stepNone,
      details: null,
      actions: caps.canBook && props.parcelCount > 0 ? bookButton(t.book, 'primary') : null,
      cancel: null,
      attention: false,
    };
  } else if (pickup.status === 'confirmed') {
    const over = props.coveredCount > 0 && pickupTimeIsOver(pickup, now);
    const left = countdown(pickup);
    // The carrier took the booking without some parcels: say so, they are marked on the list.
    const leftOut = (pickup.rejectedShipmentIds ?? []).length;
    parts = {
      title: windowLine(pickup),
      sub: over ? (
        <span className="courier-stage__warn">{t.timeOver}</span>
      ) : leftOut > 0 ? (
        <span className="courier-stage__warn">
          {interpolate(t.partial, { carrier: props.carrierLabel, n: String(leftOut) })}
        </span>
      ) : left ? (
        <span className="courier-stage__go">{left}</span>
      ) : null,
      badge: badgeOf('success', t.confirmed),
      step: t.confirmed,
      details: (
        <>
          {facts}
          {caps.canCancel && !caps.canCancelConfirmed ? (
            <p className="courier-side__note">{t.cancelAtCarrier}</p>
          ) : null}
        </>
      ),
      actions: over ? ask('missed', t.action.missed, false) : null,
      cancel: null,
      attention: over || leftOut > 0,
    };
  } else if (pickup.status === 'refused') {
    const alreadyBooked = pickup.providerCode === 'pickup.already-booked';
    const named = pickup.rejectedShipmentIds ?? [];
    const explained =
      pickup.providerCode && pickup.providerCode in EXPLAINED_CODES
        ? interpolate(t.errors[EXPLAINED_CODES[pickup.providerCode as keyof typeof EXPLAINED_CODES]], {
            carrier: props.carrierLabel,
            n: String(named.length),
          })
        : null;
    const without = props.parcelCount - named.length;
    parts = {
      title: interpolate(alreadyBooked ? t.ticket.alreadyBookedTitle : t.ticket.refusedBy, {
        carrier: props.carrierLabel,
      }),
      sub: explained ? (
        <span className="muted-text carrier-message">
          {explained}
          {pickup.errorMessage ? (
            <details className="carrier-message__details">
              <summary>{t.carrierDetails}</summary>
              <span>{pickup.errorMessage}</span>
            </details>
          ) : null}
        </span>
      ) : (
        <CarrierMessage message={pickup.errorMessage} short={t.refusedShort} empty={t.refusedText} inline />
      ),
      badge: alreadyBooked ? badgeOf('warning', t.ticket.badgeAlreadyBooked) : badgeOf('error', t.refused),
      step: t.refused,
      details: facts,
      actions:
        caps.canBook && props.parcelCount > 0
          ? named.length > 0 && without > 0
            ? bookButton(interpolate(t.action.rebookWithout, { n: String(without) }), 'primary', named)
            : // Booking parcels a courier already comes for would only be refused again.
              alreadyBooked
              ? null
              : bookButton(t.action.rebook, 'primary')
          : null,
      cancel: null,
      attention: true,
    };
  } else if (pickup.status === 'missed') {
    parts = {
      title: t.missed,
      sub: <span>{t.missedText}</span>,
      badge: badgeOf('warning', t.ticket.badgeMissed),
      step: t.missed,
      details: facts,
      actions: caps.canBook && props.parcelCount > 0 ? bookButton(t.action.rebook, 'primary') : null,
      cancel: null,
      attention: true,
    };
  } else if (pickup.status === 'failed' || isStuckDraft(pickup, now.getTime())) {
    parts = {
      title: t.ticket.titleFailed,
      sub: caps.canRetryBooking ? (
        <CarrierMessage message={pickup.errorMessage} short={t.failedShort} empty={t.failedText} inline />
      ) : (
        // A resend could book a second courier on a carrier that does not dedupe it.
        <>
          <CarrierMessage message={pickup.errorMessage} short={t.failedShort} empty={t.failedShort} inline />{' '}
          <span className="courier-stage__warn">{interpolate(t.failedCheckCarrier, { carrier: props.carrierLabel })}</span>
        </>
      ),
      badge: badgeOf('warning', t.failed),
      step: t.failed,
      details: facts,
      actions: caps.canRetryBooking ? act('retry', t.action.retry, 'primary') : null,
      cancel: ask('abandon', t.action.abandon, true),
      attention: true,
    };
  } else {
    // `requested`, and `draft` for the moment before the carrier was called.
    // A carrier that never answers must not hold the parcels past their time.
    const unanswered = pickup.status === 'requested' && props.coveredCount > 0 && pickupTimeIsOver(pickup, now);
    parts = {
      title: t.ticket.titleRequested,
      sub: <span>{interpolate(t.requestedWhen, { when: when(pickup.window) ?? t.noWindowWhen })}</span>,
      badge: badgeOf('info', t.requested, true),
      step: t.requested,
      details: facts,
      actions:
        pickup.status === 'requested' ? (
          unanswered ? (
            <>
              {act('refresh', t.action.refresh)}
              {ask('missed', t.action.missed, false)}
            </>
          ) : (
            act('refresh', t.action.refresh)
          )
        ) : null,
      cancel: null,
      attention: unanswered,
    };
  }
  const live = pickup !== null && pickup.status !== 'refused' && pickup.status !== 'missed';
  if (live && props.coveredCount < props.totalCount && props.parcelCount > 0 && caps.canBook) {
    const rest = bookButton(interpolate(t.bookRest, { n: String(props.parcelCount) }));
    parts.actions = parts.actions ? (
      <>
        {parts.actions}
        {rest}
      </>
    ) : (
      rest
    );
  }
  if (cancellable) parts.cancel = ask('cancel', t.action.cancel, true);

  const dialog = pickup ? confirmCopy(t, confirm, props.carrierLabel, when(pickup.window)) : null;
  return (
    <>
      {props.children({
        ...parts,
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
  /** Parcels that start unticked, e.g. the ones the carrier refused last time. */
  exclude?: readonly string[];
}

export function CourierPickupPanel(props: PickupPanelProps): ReactElement {
  const t = useMessages('shipments').courierHandover.pickup.panel;
  const parcelLabel = useMessages('shipments').courierHandover.parcelLabel;
  const plural = usePlural();
  const format = useFormat();
  const dayLabel = useDayLabel();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => {
    const out = new Set(props.exclude ?? []);
    return new Set(
      props.parcels
        .map((p) => p.id)
        .filter((id) => !out.has(id))
        .slice(0, MAX_PARCELS_PER_BOOKING)
    );
  });
  const chosenParcels = props.parcels.filter((p) => ticked.has(p.id));
  // React Query hashes the key by value, so a fresh array each render asks nothing new.
  const shipmentIds = chosenParcels.map((p) => p.id);
  const grams = chosenParcels.reduce((sum, p) => sum + (p.parcel?.weightGrams ?? 0), 0);
  const toggleParcel = (id: string): void =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const when = useWhen();
  const [days] = useState(() => nextWorkingDays(warsawToday(), DAYS_OFFERED));
  const [day, setDay] = useState(days[0]);
  // A booking that leaves parcels out opens with the list shown, so it is clear which.
  const [showParcels, setShowParcels] = useState((props.exclude?.length ?? 0) > 0);
  const [contactPhone, setContactPhone] = useState('');
  const [note, setNote] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const book = useBookCourierPickupMutation();
  const proposes = props.capabilities.proposesWindows;
  const windows = usePickupWindowsQuery(
    { connectionId: props.connectionId, shipmentIds, readyDate: day },
    props.open && proposes
  );
  const offered = windows.data?.windows ?? [];
  const picked = offered.find((w) => windowKey(w) === chosen) ?? null;
  const todayDate = warsawToday();
  const today = toLocalYmd(todayDate);
  const tomorrow = toLocalYmd(new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate() + 1));
  const description = plural(shipmentIds.length, t.description);
  const summary =
    grams > 0
      ? `${description.replace(/\.$/, '')}, ${format.number(grams / 1000, { maximumFractionDigits: 2 })} kg.`
      : description;
  // No window on a loaded day: the carrier takes the day alone and sets the hour (InPost on Allegro).
  const dayOnly = proposes && windows.isSuccess && offered.length === 0 && windows.data.dayOnly;
  const overCap = shipmentIds.length > MAX_PARCELS_PER_BOOKING;
  const canSubmit =
    shipmentIds.length > 0 && !overCap && !book.isPending && (!proposes || picked !== null || dayOnly);
  const waitsForHours = proposes && windows.isSuccess && offered.length > 0 && picked === null;

  const submit = (): void => {
    book.mutate(
      {
        connectionId: props.connectionId,
        shipmentIds: [...shipmentIds],
        // A carrier that picks the time takes no date either (InPost has no such field).
        ...(proposes ? { readyDate: day } : {}),
        ...(proposes && picked ? { window: picked } : {}),
        ...(props.capabilities.acceptsPhone && contactPhone.trim() ? { contactPhone: contactPhone.trim() } : {}),
        ...(props.capabilities.acceptsNote && note.trim() ? { note: note.trim() } : {}),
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
          {props.parcels.length > MAX_PARCELS_PER_BOOKING ? (
            <p className="courier-pickup-panel__note">
              {interpolate(t.capNote, { max: String(MAX_PARCELS_PER_BOOKING) })}
            </p>
          ) : null}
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
        <div className="courier-pickup-panel__summary">
          <button
            type="button"
            className="courier-pickup-panel__toggle"
            aria-expanded={showParcels}
            onClick={() => setShowParcels((v) => !v)}
          >
            <span>{summary}</span>
            <span className="courier-pickup-panel__toggle-label">
              {showParcels ? t.hideParcels : t.showParcels}
              <BenchIcon.Chevron size={14} className={showParcels ? 'is-open' : undefined} />
            </span>
          </button>
          {showParcels ? (
            <>
              {(props.exclude?.length ?? 0) > 0 ? <p className="courier-pickup-panel__excluded">{t.excludedNote}</p> : null}
              <ul className="courier-pickup-panel__parcels">
                {props.parcels.map((p) => {
                  const order = p.orderSummary?.orderNumber ?? p.orderId;
                  const who = [p.shipTo?.name, p.shipTo?.city].filter(Boolean).join(', ');
                  return (
                    <li key={p.id} className={ticked.has(p.id) ? undefined : 'is-off'}>
                      <label>
                        <input
                          type="checkbox"
                          checked={ticked.has(p.id)}
                          onChange={() => toggleParcel(p.id)}
                          aria-label={interpolate(parcelLabel, { order })}
                        />
                        <span className="courier-pickup-panel__order">
                          <b title={order}>{parcelOrderLabel(p)}</b>
                          {who ? <span>{who}</span> : null}
                        </span>
                        <span className="courier-pickup-panel__waybill">
                          {p.trackingNumber ?? p.providerShipmentId}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </div>
        {book.error ? (
          <Alert tone="error" title={t.bookFailed}>
            {describeApiError(book.error)}
          </Alert>
        ) : null}
        <section>
          <span className="courier-pickup-panel__label">{t.address}</span>
          {props.capabilities.pickupAddress ? (
            <div className="courier-pickup-panel__address">
              <address>
                {props.capabilities.pickupAddress.name ? (
                  <strong>{props.capabilities.pickupAddress.name}</strong>
                ) : null}
                <span>{props.capabilities.pickupAddress.street}</span>
                <span>
                  {props.capabilities.pickupAddress.postalCode} {props.capabilities.pickupAddress.city}
                  {props.capabilities.pickupAddress.countryCode !== 'PL'
                    ? `, ${props.capabilities.pickupAddress.countryCode}`
                    : null}
                </span>
              </address>
              <Link to={`/connections/${props.connectionId}`}>{t.addressChange}</Link>
            </div>
          ) : (
            <p className="muted-text">
              {interpolate(t.addressNote, { name: props.connectionName })}{' '}
              <Link to={`/connections/${props.connectionId}`}>{t.addressLink}</Link>
            </p>
          )}
        </section>
        {/* Only fields the carrier passes to its courier: a field that goes nowhere would be a promise we break. */}
        {props.capabilities.acceptsPhone || props.capabilities.acceptsNote ? (
          <section className="courier-pickup-panel__contact">
            {props.capabilities.acceptsPhone ? (
              <FormField name={`pickup-phone-${props.connectionId}`} label={t.phoneLabel} description={t.phoneHint}>
                <Input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                />
              </FormField>
            ) : null}
            {props.capabilities.acceptsNote ? (
              <FormField name={`pickup-note-${props.connectionId}`} label={t.noteLabel} description={t.noteHint}>
                <Textarea rows={2} maxLength={150} value={note} onChange={(e) => setNote(e.target.value)} />
              </FormField>
            ) : null}
          </section>
        ) : null}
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
