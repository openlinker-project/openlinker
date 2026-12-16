/**
 * Handed over to couriers (#831)
 *
 * The "Przekazane" tab of "Odbiór kuriera", built like the "Do odbioru" tab:
 * the rail lists each handover the way the departure board lists accounts
 * (carrier, account, protocol state, time), and the main column shows the one
 * picked: what happened, the protocol with the carrier's own words when it
 * gave none, and the parcels in the same table as the desk.
 *
 * It is fed every carrier account rather than the cards on screen, so an
 * account with nothing left waiting keeps its history.
 *
 * @module features/shipments/components
 */
import type { ReactElement } from 'react';
import { AbsentValue, Alert, Button, CopyButton, PlatformChip, SegmentedControl } from '@openlinker/ui';
import { BenchIcon } from '../../bench';
import type { Connection } from '../../connections';
import { OrderSummaryMenuCell } from '../../orders';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useFormat, useMessages, usePlural } from '../../../shared/i18n';
import type { CourierHandover } from '../api/shipments.types';
import {
  useCourierHandoversQueries,
  useHandoverProtocolDownload,
  useRetryHandoverProtocolMutation,
} from '../hooks/use-courier-handover';
import { getCarrierDisplayName } from '../lib/carrier-tracking-url';

export const HANDOVER_DAY_RANGES = ['today', 'yesterday', 'week'] as const;
export type HandoverDayRange = (typeof HANDOVER_DAY_RANGES)[number];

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

/** One row of the tab: a handover with the account it belongs to. */
export interface HandedOverEntry {
  id: string;
  connection: Connection;
  carrierLabel: string;
  handover: CourierHandover;
  /** The carrier gave no protocol for anything handed over at the desk and never said why. */
  carrierIssuesNone: boolean;
}

export interface HandedOverDay {
  key: string;
  iso: string;
  entries: HandedOverEntry[];
}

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
  return [merged, ...handovers.filter((h) => h.source !== 'carrier')];
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export interface HandedOverData {
  days: HandedOverDay[];
  entries: HandedOverEntry[];
  isLoading: boolean;
  failedNames: string[];
}

/** Every handover in the range, newest first, grouped by day. */
export function useHandedOver(
  connections: ReadonlyArray<Connection>,
  range: HandoverDayRange,
  dayStart: Date
): HandedOverData {
  const unknown = useMessages('shipments').courierHandover.carrierUnknown;
  const span = handoverRangeWindow(range, dayStart);
  const results = useCourierHandoversQueries(
    connections.map((c) => c.id),
    span.since,
    span.until
  );
  const entries = connections
    .flatMap((connection, i) => {
      const handovers = results[i]?.data ?? [];
      const none = issuesNoProtocol(handovers);
      return mergeCarrierPickups(handovers).map((handover) => ({
        id: handover.id,
        connection,
        carrierLabel: getCarrierDisplayName(connection.platformType) ?? unknown,
        handover,
        carrierIssuesNone: none,
      }));
    })
    .sort((a, b) => b.handover.createdAt.localeCompare(a.handover.createdAt));
  const days: HandedOverDay[] = [];
  for (const entry of entries) {
    const key = range === 'week' ? localDayKey(entry.handover.createdAt) : 'all';
    const day = days.find((d) => d.key === key);
    if (day) day.entries.push(entry);
    else days.push({ key, iso: entry.handover.createdAt, entries: [entry] });
  }
  return {
    days,
    entries,
    isLoading: entries.length === 0 && results.some((r) => r.isLoading),
    failedNames: connections.filter((_, i) => results[i]?.isError).map((c) => c.name),
  };
}

type ProtocolState = 'ready' | 'failed' | 'later' | 'carrier' | 'none';

function protocolState(entry: HandedOverEntry): ProtocolState {
  const h = entry.handover;
  if (h.source === 'carrier') return 'carrier';
  if (h.hasProtocol) return 'ready';
  if (h.protocolIssue) return h.protocolIssue;
  return 'none';
}

const STATE_TONE: Record<ProtocolState, 'ok' | 'bad' | 'soon' | 'muted'> = {
  ready: 'ok',
  failed: 'bad',
  later: 'soon',
  carrier: 'ok',
  none: 'muted',
};

export interface HandedOverListProps {
  data: HandedOverData;
  range: HandoverDayRange;
  onRangeChange: (range: HandoverDayRange) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** The rail of the "Przekazane" tab: the range, then one row per handover. */
export function HandedOverList(props: HandedOverListProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.today;
  const format = useFormat();
  const plural = usePlural();

  const row = (entry: HandedOverEntry): ReactElement => {
    const state = protocolState(entry);
    const open = entry.id === props.selectedId;
    return (
      <li key={entry.id}>
        <button
          type="button"
          className={open ? 'courier-row is-open' : 'courier-row'}
          aria-current={open ? 'true' : undefined}
          onClick={() => props.onSelect(entry.id)}
        >
          <span className="courier-row__tile" aria-hidden="true">
            <BenchIcon.Truck size={18} />
          </span>
          <span className="courier-row__body">
            <span className="courier-row__1">{entry.carrierLabel}</span>
            <span className="courier-row__2" title={entry.connection.name}>
              {entry.connection.name}
            </span>
            <span className="courier-row__3">
              <span className={`courier-row__state is-${STATE_TONE[state]}`}>
                {state === 'none' && entry.carrierIssuesNone ? t.state.carrierNone : t.state[state]}
              </span>
              <span>{plural(entry.handover.shipmentIds.length, t.parcels)}</span>
            </span>
          </span>
          <span className="courier-row__due">
            <b>{format.time(entry.handover.createdAt)}</b>
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="courier-rail__handed">
      <SegmentedControl
        aria-label={t.range.label}
        value={props.range}
        onChange={props.onRangeChange}
        options={HANDOVER_DAY_RANGES.map((value) => ({ value, label: t.range[value] }))}
      />
      {props.data.isLoading ? (
        <p className="courier-rail__empty" aria-busy="true">
          {t.loading}
        </p>
      ) : props.data.entries.length === 0 ? (
        <p className="courier-rail__empty">{t.empty[props.range]}</p>
      ) : (
        props.data.days.map((day) => (
          <div key={day.key} className="courier-rail__group">
            <h3 className="courier-rail__group-title">
              {props.range === 'week' ? format.date(day.iso) : t.title[props.range]}
            </h3>
            <ul className="courier-rail__list">{day.entries.map(row)}</ul>
          </div>
        ))
      )}
      {props.data.failedNames.length > 0 ? (
        <Alert tone="error">{interpolate(t.loadError, { names: props.data.failedNames.join(', ') })}</Alert>
      ) : null}
    </div>
  );
}

export interface HandedOverDetailProps {
  entry: HandedOverEntry;
  onBack?: () => void;
}

/** The main column of the "Przekazane" tab: one handover, laid out like the desk. */
export function HandedOverDetail(props: HandedOverDetailProps): ReactElement {
  const copy = useMessages('shipments').courierHandover;
  const t = copy.today;
  const m = copy.manifest;
  const format = useFormat();
  const plural = usePlural();
  const protocol = useHandoverProtocolDownload();
  const retry = useRetryHandoverProtocolMutation();
  const { entry } = props;
  const h = entry.handover;
  const state = protocolState(entry);
  const parcels = h.parcels ?? [];
  const retrying = retry.isPending && retry.variables === h.id;

  return (
    <section className="courier-view" aria-label={`${entry.carrierLabel}, ${entry.connection.name}`}>
      <div className="courier-view__crumbs">
        {props.onBack ? (
          <button type="button" className="courier-view__back" onClick={props.onBack}>
            <BenchIcon.Back size={16} />
            {copy.rail.back}
          </button>
        ) : null}
        <PlatformChip platform={entry.connection.platformType} name={entry.carrierLabel} />
        <span className="courier-view__account" title={entry.connection.name}>
          {entry.connection.name}
        </span>
      </div>

      <div className="courier-view__parts">
        <h2 className="courier-view__title">
          {interpolate(t.detail.title, { time: format.time(h.createdAt) })}
        </h2>
        <p className="courier-view__sub">
          {[plural(h.shipmentIds.length, t.parcels), format.date(h.createdAt)].join(', ')}
        </p>

        <div className="courier-desk courier-desk--plain">
          <div className={`courier-desk__protocol is-${STATE_TONE[state]}`} role="status">
            <strong>{state === 'none' && entry.carrierIssuesNone ? t.state.carrierNone : t.detail[state]}</strong>
            {(state === 'failed' || state === 'later') && h.protocolIssueMessage ? (
              <span>{interpolate(t.detail.reason, { message: h.protocolIssueMessage })}</span>
            ) : null}
          </div>
          <div className="courier-desk__actions">
            {state === 'ready' ? (
              <Button tone="primary" disabled={protocol.isDownloading} onClick={() => void protocol.download(h.id)}>
                <BenchIcon.Printer size={16} />
                {protocol.isDownloading ? copy.done.downloading : copy.done.download}
              </Button>
            ) : state === 'failed' || state === 'later' ? (
              <Button tone="secondary" disabled={retry.isPending} onClick={() => retry.mutate(h.id)}>
                {retrying ? copy.protocolIssue.retrying : state === 'later' ? t.checkAgain : t.tryAgain}
              </Button>
            ) : null}
          </div>
          {protocol.error ? <Alert tone="error">{describeApiError(protocol.error)}</Alert> : null}
          {retry.error ? <Alert tone="error">{describeApiError(retry.error)}</Alert> : null}
        </div>
      </div>

      {parcels.length > 0 ? (
        <div className="courier-parcels">
          <div className="courier-parcels__head">
            <h3>{m.title}</h3>
            <span className="courier-parcels__meta">{plural(parcels.length, copy.summary)}</span>
          </div>
          <table className="handover-manifest__table handover-manifest__table--handed">
            <thead>
              <tr>
                <th scope="col">{m.order}</th>
                <th scope="col" className="handover-manifest__col-waybill">
                  {m.waybill}
                </th>
              </tr>
            </thead>
            <tbody>
              {parcels.map((p) => (
                <tr key={p.shipmentId}>
                  <td className="handover-manifest__order-cell">
                    <div className="handover-manifest__order">
                      <OrderSummaryMenuCell
                        orderId={p.orderId}
                        orderNumber={p.orderSummary?.orderNumber}
                        firstItemName={p.orderSummary?.firstItemName}
                        firstItemImageUrl={p.orderSummary?.firstItemImageUrl}
                        firstItemVariantId={p.orderSummary?.firstItemVariantId}
                        firstItemProductId={p.orderSummary?.firstItemProductId}
                        itemCount={p.orderSummary?.itemCount}
                      />
                    </div>
                  </td>
                  <td className="handover-manifest__waybill" data-label={m.waybill}>
                    {p.trackingNumber ? (
                      <CopyButton value={p.trackingNumber} display={p.trackingNumber} />
                    ) : (
                      <AbsentValue label={t.noTracking} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
