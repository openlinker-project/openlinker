/**
 * Handed over to couriers (#831)
 *
 * The handover ledger under the cards: today, yesterday or the last 7 days,
 * one group per carrier account, newest first, each row with its protocol and
 * its parcels' waybills. It is fed every carrier account rather than the cards
 * on screen, so an account with nothing left waiting keeps its history, and it
 * renders in every state, so the section does not vanish after the last
 * handover of the day.
 *
 * @module features/shipments/components
 */
import { useId, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AbsentValue,
  Alert,
  Button,
  ChevronRightIcon,
  CopyButton,
  DetailSection,
  SegmentedControl,
  useMediaQuery,
} from '@openlinker/ui';
import type { Connection } from '../../connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { CourierHandover } from '../api/shipments.types';
import {
  useCourierHandoversQueries,
  useHandoverProtocolDownload,
  useRetryHandoverProtocolMutation,
} from '../hooks/use-courier-handover';
import { getCarrierDisplayName } from '../lib/carrier-tracking-url';

const HANDOVER_DAY_RANGES = ['today', 'yesterday', 'week'] as const;
export type HandoverDayRange = (typeof HANDOVER_DAY_RANGES)[number];

const PHONE_QUERY = '(max-width: 720px)';

export interface CourierHandoversTodayProps {
  /** Every carrier account to show, including those with nothing waiting. */
  connections: ReadonlyArray<Connection>;
}

interface HandoverGroup {
  connection: Connection;
  handovers: CourierHandover[];
}

interface HandoverDay {
  key: string;
  /** Any moment of the day, for its heading. */
  iso: string;
  groups: HandoverGroup[];
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** `[since, until)` for a range; no `until` keeps the window open, so new handovers show up. */
export function handoverRangeWindow(
  range: HandoverDayRange,
  today: Date
): { since: string; until?: string } {
  // setDate, not 24 h steps: a DST night is 23 or 25 hours long.
  const shift = (days: number): string => {
    const d = new Date(today);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  };
  if (range === 'yesterday') return { since: shift(-1), until: today.toISOString() };
  return { since: shift(range === 'week' ? -6 : 0) };
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Days newest first, carrier accounts in `connections` order, handovers newest first. */
function groupByDay(
  connections: ReadonlyArray<Connection>,
  perConnection: ReadonlyArray<CourierHandover[] | undefined>,
  splitDays: boolean
): HandoverDay[] {
  const rows = connections
    .flatMap((connection, i) => (perConnection[i] ?? []).map((handover) => ({ connection, handover })))
    .sort((a, b) => b.handover.createdAt.localeCompare(a.handover.createdAt));
  const days: HandoverDay[] = [];
  for (const { connection, handover } of rows) {
    const key = splitDays ? localDayKey(handover.createdAt) : 'all';
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = { key, iso: handover.createdAt, groups: [] };
      days.push(day);
    }
    let group = day.groups.find((g) => g.connection.id === connection.id);
    if (!group) {
      group = { connection, handovers: [] };
      day.groups.push(group);
    }
    group.handovers.push(handover);
  }
  for (const day of days) {
    day.groups.sort((a, b) => connections.indexOf(a.connection) - connections.indexOf(b.connection));
  }
  return days;
}

const parcelCount = (handovers: readonly CourierHandover[]): number =>
  handovers.reduce((sum, h) => sum + h.shipmentIds.length, 0);

/** The carrier gave no protocol for anything handed over here and never said why: it does not issue them. */
const issuesNoProtocol = (handovers: readonly CourierHandover[]): boolean => {
  const atDesk = handovers.filter((h) => h.source !== 'carrier');
  return atDesk.length > 0 && atDesk.every((h) => !h.hasProtocol && h.protocolIssue === null);
};

/**
 * The carrier reports each parcel it collects on its own, so the pickups it
 * confirmed read as one row of the account rather than one row per parcel.
 */
function mergeCarrierPickups(handovers: readonly CourierHandover[]): CourierHandover[] {
  const byCarrier = handovers.filter((h) => h.source === 'carrier');
  if (byCarrier.length < 2) return [...handovers];
  const merged: CourierHandover = {
    ...byCarrier[0],
    shipmentIds: byCarrier.flatMap((h) => h.shipmentIds),
    parcels: byCarrier.flatMap((h) => h.parcels ?? []),
  };
  return [merged, ...handovers.filter((h) => h.source !== 'carrier')].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
}

export function CourierHandoversToday(props: CourierHandoversTodayProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const today = copy.today;
  const format = useFormat();
  const plural = usePlural();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const titleId = useId();
  const [range, setRange] = useState<HandoverDayRange>('today');
  const [dayStart] = useState(startOfToday);
  const span = handoverRangeWindow(range, dayStart);
  const protocol = useHandoverProtocolDownload();
  // One retry at a time; the answer refreshes the list, so a fetched protocol shows up in its row.
  const retry = useRetryHandoverProtocolMutation();
  const results = useCourierHandoversQueries(
    props.connections.map((c) => c.id),
    span.since,
    span.until
  );
  const days = groupByDay(
    props.connections,
    results.map((r) => r.data),
    range === 'week'
  );
  const all = days.flatMap((d) => d.groups.flatMap((g) => g.handovers));
  const failedNames = props.connections.filter((_, i) => results[i]?.isError).map((c) => c.name);
  const isLoading = all.length === 0 && results.some((r) => r.isLoading);

  const action = (h: CourierHandover, carrierIssuesNone: boolean): ReactNode => {
    if (h.source === 'carrier') {
      return <span className="muted-text">{today.byCarrier}</span>;
    }
    if (h.hasProtocol) {
      return (
        <Button tone="ghost" disabled={protocol.isDownloading} onClick={() => void protocol.download(h.id)}>
          {copy.done.download}
        </Button>
      );
    }
    if (h.protocolIssue) {
      return (
        <>
          <span className="muted-text" title={h.protocolIssueMessage ?? undefined}>
            {h.protocolIssue === 'later' ? today.protocolLater : today.protocolFailed}
          </span>
          <Button tone="ghost" disabled={retry.isPending} onClick={() => retry.mutate(h.id)}>
            {retry.isPending && retry.variables === h.id
              ? copy.protocolIssue.retrying
              : h.protocolIssue === 'later'
                ? today.checkAgain
                : today.tryAgain}
          </Button>
        </>
      );
    }
    return carrierIssuesNone ? null : <span className="muted-text">{today.noProtocol}</span>;
  };

  return (
    <DetailSection className="handover-today" aria-labelledby={titleId}>
      <div className="handover-today__head">
        <h2 id={titleId}>{today.title[range]}</h2>
        <SegmentedControl
          aria-label={today.range.label}
          value={range}
          onChange={setRange}
          options={HANDOVER_DAY_RANGES.map((value) => ({ value, label: today.range[value] }))}
        />
      </div>
      {all.length > 0 ? (
        <p className="handover-today__summary">
          {interpolate(today.summary[range], {
            parcels: plural(parcelCount(all), today.parcels),
            handovers: plural(
              days.reduce(
                (n, d) => n + d.groups.reduce((m, g) => m + mergeCarrierPickups(g.handovers).length, 0),
                0
              ),
              today.handovers
            ),
          })}
        </p>
      ) : null}
      {isLoading ? (
        <p className="muted-text" aria-busy="true">
          {today.loading}
        </p>
      ) : all.length === 0 ? (
        <p className="muted-text">{today.empty[range]}</p>
      ) : (
        days.map((day) => (
          <div key={day.key} className="handover-today__day">
            {range === 'week' ? <h3>{format.date(day.iso)}</h3> : null}
            {day.groups.map((group) => (
              <HandoverGroupCard
                // A phone starts every group closed; remount when the width crosses the line.
                key={`${group.connection.id}:${isPhone ? 'phone' : 'wide'}`}
                group={group}
                collapsible={isPhone}
                action={action}
              />
            ))}
          </div>
        ))
      )}
      {failedNames.length > 0 ? (
        <Alert tone="error">{interpolate(today.loadError, { names: failedNames.join(', ') })}</Alert>
      ) : null}
      {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
      {retry.error ? <Alert tone="error">{describeApiError(retry.error)}</Alert> : null}
    </DetailSection>
  );
}

function HandoverGroupCard(props: {
  group: HandoverGroup;
  collapsible: boolean;
  action: (h: CourierHandover, carrierIssuesNone: boolean) => ReactNode;
}): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const today = copy.today;
  const format = useFormat();
  const plural = usePlural();
  const bodyId = useId();
  const [open, setOpen] = useState(!props.collapsible);
  const { connection, handovers } = props.group;
  const carrier = getCarrierDisplayName(connection.platformType) ?? copy.carrierUnknown;
  const parcels = plural(parcelCount(handovers), today.parcels);
  const noProtocol = issuesNoProtocol(handovers);
  const fullName = `${carrier} - ${connection.name}`;

  return (
    <section className="handover-today__group" aria-label={fullName}>
      {props.collapsible ? (
        <button
          type="button"
          className="handover-today__group-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          title={fullName}
          onClick={() => setOpen((o) => !o)}
        >
          <strong>{carrier}</strong>
          <span className="handover-today__account">{connection.name}</span>
          <span className="handover-today__tally">
            {[parcels, interpolate(today.lastAt, { time: format.time(handovers[0].createdAt) })].join(', ')}
          </span>
          <ChevronRightIcon className="handover-today__chevron" />
        </button>
      ) : (
        <div className="handover-today__group-head">
          <span className="handover-today__carrier" title={fullName}>
            <strong>{carrier}</strong>
            <span className="handover-today__account">{connection.name}</span>
          </span>
          <span className="handover-today__tally">
            {plural(mergeCarrierPickups(handovers).length, today.handovers)}, {parcels}
          </span>
        </div>
      )}
      {open ? (
        <div id={bodyId}>
          {noProtocol ? <p className="handover-today__note">{today.carrierNoProtocol}</p> : null}
          <ul className="handover-today__rows">
            {mergeCarrierPickups(handovers).map((h) => (
              <HandoverRow key={h.id} handover={h} action={props.action(h, noProtocol)} />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function HandoverRow(props: { handover: CourierHandover; action: ReactNode }): ReactElement {
  const today = useMessages('shipments').courierHandover.today;
  const format = useFormat();
  const plural = usePlural();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const h = props.handover;
  const parcels = h.parcels ?? [];
  const cells = (
    <>
      <span className="handover-today__time">
        <ChevronRightIcon className="handover-today__chevron" />
        {format.time(h.createdAt)}
      </span>
      <span>{plural(h.shipmentIds.length, today.parcels)}</span>
    </>
  );

  return (
    <li>
      <div className="handover-today__row">
        {parcels.length > 0 ? (
          <button
            type="button"
            className="handover-today__toggle"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
          >
            {cells}
          </button>
        ) : (
          <span className="handover-today__toggle handover-today__toggle--static">{cells}</span>
        )}
        <span className="handover-today__action">{props.action}</span>
      </div>
      {open ? (
        <ul id={panelId} className="handover-today__parcels">
          {parcels.map((p) => (
            <li key={p.shipmentId}>
              <span className="handover-today__parcel-label">{today.trackingNumber}</span>
              {p.trackingNumber ? (
                <CopyButton value={p.trackingNumber} display={p.trackingNumber} />
              ) : (
                <AbsentValue label={today.noTracking} />
              )}
              <Link className="link" to={`/orders/${p.orderId}`}>
                {today.orderLink}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
