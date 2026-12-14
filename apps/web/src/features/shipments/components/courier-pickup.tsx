/**
 * Courier pickup line + panel (#831)
 *
 * "Zamów kuriera" on a courier handover section: one "Kurier" line above the
 * parcels that either offers to book a courier for the ticked parcels or says
 * where the last booking for them stands, and the side panel where the operator picks
 * the day and, when the carrier proposes them, the hours.
 *
 * @module features/shipments/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Alert, Button, SegmentedControl, SidePanel, StatusBadge } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import {
  getBcp47Locale,
  interpolate,
  useActiveLocale,
  useMessages,
  usePlural,
} from '../../../shared/i18n';
import { RadioCardGroup } from '../../../shared/ui/radio-card-group';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import type {
  CourierPickup,
  CourierPickupCapabilities,
  PickupWindow,
} from '../api/shipments.types';
import {
  useBookCourierPickupMutation,
  useCourierPickupActionMutation,
  usePickupWindowsQuery,
} from '../hooks/use-courier-pickup';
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

function useWhen(): (w: PickupWindow | null) => string | null {
  const day = useDayLabel();
  return (w) => (w ? `${day(w.date)}, ${w.from}-${w.to}` : null);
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

interface PickupLineProps {
  capabilities: CourierPickupCapabilities | undefined;
  pickup: CourierPickup | null;
  selectedCount: number;
  readOnly: boolean;
  onBook: () => void;
  /** Lays the parts out; the handover section puts the status under its title and the actions beside its primary button. */
  children: (parts: {
    status: ReactElement;
    actions: ReactElement | null;
    error: ReactElement | null;
  }) => ReactElement;
}

export function CourierPickupLine(props: PickupLineProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.pickup;
  const when = useWhen();
  const action = useCourierPickupActionMutation();
  const caps = props.capabilities;
  if (!caps) return props.children({ status: <span />, actions: null, error: null });

  const lock = (button: ReactElement): ReactElement => (
    <ReadOnlyLock active={props.readOnly} message={copy.readOnly}>
      {button}
    </ReadOnlyLock>
  );
  const act = (
    kind: 'refresh' | 'retry' | 'cancel',
    label: string,
    tone: 'secondary' | 'ghost' = 'secondary'
  ): ReactElement =>
    lock(
      <Button
        tone={tone}
        disabled={props.readOnly || action.isPending}
        onClick={() => props.pickup && action.mutate({ pickupId: props.pickup.id, action: kind })}
      >
        {label}
      </Button>
    );
  const bookButton = (label: string): ReactElement =>
    lock(
      <Button
        tone="secondary"
        disabled={props.readOnly || props.selectedCount === 0}
        onClick={props.onBook}
      >
        {label}
      </Button>
    );

  const pickup = props.pickup;
  const cancellable =
    caps.canCancel && (pickup?.status === 'requested' || pickup?.status === 'confirmed');
  let status: ReactElement;
  let actions: ReactElement | null = null;
  if (!pickup) {
    status = <span className="muted-text">{caps.canBook ? t.notBooked : t.cannotBook}</span>;
    actions = caps.canBook ? bookButton(t.book) : null;
  } else if (pickup.status === 'confirmed') {
    status = (
      <>
        <StatusBadge tone="success" withDot>
          {t.confirmed}
        </StatusBadge>
        <span>{when(pickup.window) ?? t.noWindowWhen}</span>
        {pickup.carrierPickupReference ? (
          <span className="courier-pickup-line__ref">
            {interpolate(t.reference, { ref: pickup.carrierPickupReference })}
          </span>
        ) : null}
      </>
    );
  } else if (pickup.status === 'refused') {
    status = (
      <>
        <StatusBadge tone="error" withDot>
          {t.refused}
        </StatusBadge>
        <span className="muted-text">{pickup.errorMessage ?? t.refusedText}</span>
      </>
    );
    actions = caps.canBook ? bookButton(t.action.rebook) : null;
  } else if (pickup.status === 'failed') {
    status = (
      <>
        <StatusBadge tone="warning" withDot>
          {t.failed}
        </StatusBadge>
        <span className="muted-text">{pickup.errorMessage ?? t.failedText}</span>
      </>
    );
    actions = (
      <>
        {act('cancel', t.action.abandon, 'ghost')}
        {act('retry', t.action.retry)}
      </>
    );
  } else {
    // `requested`, and `draft` for the moment before the carrier was called.
    status = (
      <>
        <StatusBadge tone="info" withDot pulse>
          {t.requested}
        </StatusBadge>
        <span className="muted-text">
          {interpolate(t.requestedWhen, { when: when(pickup.window) ?? t.noWindowWhen })}
        </span>
      </>
    );
    actions = pickup.status === 'requested' ? act('refresh', t.action.refresh) : null;
  }
  if (cancellable) {
    actions = (
      <>
        {act('cancel', t.action.cancel, 'ghost')}
        {actions}
      </>
    );
  }

  return props.children({
    status: (
      <div className="courier-pickup-line" data-testid="courier-pickup-line">
        <span className="courier-pickup-line__label">{t.label}</span>
        {status}
      </div>
    ),
    actions,
    error: action.error ? (
      <Alert tone="error" title={t.actionFailed}>
        {describeApiError(action.error)}
      </Alert>
    ) : null,
  });
}

interface PickupPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionId: string;
  kicker: string;
  shipmentIds: readonly string[];
  capabilities: CourierPickupCapabilities;
  onBooked: () => void;
}

export function CourierPickupPanel(props: PickupPanelProps): ReactElement {
  const t = useMessages('shipments').courierHandover.pickup.panel;
  const plural = usePlural();
  const dayLabel = useDayLabel();
  const when = useWhen();
  const [days] = useState(() => nextWorkingDays(new Date(), DAYS_OFFERED));
  const [day, setDay] = useState(days[0]);
  const [chosen, setChosen] = useState<string | null>(null);
  const book = useBookCourierPickupMutation();
  const proposes = props.capabilities.proposesWindows;
  const windows = usePickupWindowsQuery(
    { connectionId: props.connectionId, shipmentIds: props.shipmentIds, readyDate: day },
    props.open && proposes
  );
  const picked = windows.data?.find((w) => windowKey(w) === chosen) ?? null;
  const today = toLocalYmd(new Date());
  const description = plural(props.shipmentIds.length, t.description);
  // No window on a loaded day: the carrier takes the day alone and sets the hour (InPost on Allegro).
  const dayOnly = proposes && windows.isSuccess && windows.data.length === 0;
  const canSubmit =
    props.shipmentIds.length > 0 && !book.isPending && (!proposes || picked !== null || dayOnly);

  const submit = (): void => {
    book.mutate(
      {
        connectionId: props.connectionId,
        shipmentIds: [...props.shipmentIds],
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
  } else if ((windows.data ?? []).length === 0) {
    hours = <p className="muted-text">{t.noWindows}</p>;
  } else {
    hours = (
      <>
        <RadioCardGroup
          name={`pickup-window-${props.connectionId}`}
          aria-label={t.hours}
          value={chosen}
          onChange={setChosen}
          options={(windows.data ?? []).map((w) => ({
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
      description={description}
      footer={
        <div className="courier-pickup-panel__foot">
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
      }
    >
      <div className="courier-pickup-panel">
        <p>{description}</p>
        {book.error ? (
          <Alert tone="error" title={t.bookFailed}>
            {describeApiError(book.error)}
          </Alert>
        ) : null}
        <section>
          <span className="courier-pickup-panel__label">{t.address}</span>
          <p className="muted-text">{t.addressNote}</p>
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
                  label: d === today ? interpolate(t.dayToday, { day: dayLabel(d) }) : dayLabel(d),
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
        {props.capabilities.canCancel ? null : <p className="muted-text">{t.noCancel}</p>}
      </div>
    </SidePanel>
  );
}
