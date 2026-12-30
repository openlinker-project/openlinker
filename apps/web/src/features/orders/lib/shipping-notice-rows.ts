/**
 * Shipping-notice rows (#4381, #4382)
 *
 * One row per connection the order is shared with: the source channel and each
 * shop copy. The rows come from what the page already holds (the source
 * connection and the synced destinations); a connection the server stored an
 * outcome for takes that outcome. Each channel gets the number at its own moment
 * (#4465), so one row can be told while another still waits: a row with no
 * stored outcome, whose channel waits for the handover while a label is bought
 * but the parcel not yet posted, says it is waiting for the parcel.
 *
 * @module features/orders/lib
 */
import {
  ParcelLinkStateValues,
  type OrderShippingNoticeEntry,
  type ParcelLinkState,
  type ShippingNoticeState,
  type ShippingNoticeWarning,
} from '../api/orders.types';

/**
 * How long a stored `pending` counts as still being sent. The relay marks the
 * entry pending and records the answer in two separate best-effort writes, so a
 * worker that dies between them (or a lost second write) leaves `pending`
 * behind for good; past this age the row says so instead of "sending", and the
 * page stops polling for it.
 */
export const SHIPPING_NOTICE_PENDING_LIVE_MS = 2 * 60_000;

/**
 * `stale`: a `pending` too old to still be in flight, the answer was never recorded.
 * `awaiting-handover`: nothing stored yet, and the channel waits for the parcel to be posted.
 */
export type ShippingNoticeRowState = ShippingNoticeState | 'stale' | 'awaiting-handover';

export interface ShippingNoticeRow {
  connectionId: string;
  role: 'source' | 'mirror';
  /** `null` until the relay has stored an outcome for this connection. */
  state: ShippingNoticeRowState | null;
  at?: string;
  errorDetail?: string;
  accessDeniedStatus?: number;
  warning?: ShippingNoticeWarning;
}

export function buildShippingNoticeRows(input: {
  sourceConnectionId: string;
  syncStatus: ReadonlyArray<{ destinationConnectionId: string; status: string }> | null | undefined;
  shippingNotice: readonly OrderShippingNoticeEntry[] | null | undefined;
  /** Channels whose moment is "when the parcel is handed over" (the default). */
  onHandoverConnectionIds?: ReadonlySet<string>;
  /** An outbound shipment has a label (`generated`) but is not posted yet. */
  labelAwaitingHandover?: boolean;
  now?: number;
}): ShippingNoticeRow[] {
  const now = input.now ?? Date.now();
  const derived: ShippingNoticeRow[] = [
    { connectionId: input.sourceConnectionId, role: 'source', state: null },
  ];
  for (const destination of input.syncStatus ?? []) {
    // A copy that is failed or still pending will not be told "shipped".
    if (destination.status === 'synced' && destination.destinationConnectionId !== input.sourceConnectionId) {
      derived.push({ connectionId: destination.destinationConnectionId, role: 'mirror', state: null });
    }
  }
  const stored = new Map(
    (input.shippingNotice ?? []).map((entry): [string, ShippingNoticeRow] => [
      entry.connectionId,
      {
        connectionId: entry.connectionId,
        role: entry.role,
        state: entry.state === 'pending' && !isLivePending(entry, now) ? 'stale' : entry.state,
        at: entry.at,
        ...(entry.errorDetail ? { errorDetail: entry.errorDetail } : {}),
        ...(entry.accessDeniedStatus ? { accessDeniedStatus: entry.accessDeniedStatus } : {}),
        ...(entry.warning ? { warning: entry.warning } : {}),
      },
    ])
  );
  const rows = derived.map((row): ShippingNoticeRow => {
    const outcome = stored.get(row.connectionId);
    if (outcome) return outcome;
    const waits = input.labelAwaitingHandover === true && input.onHandoverConnectionIds?.has(row.connectionId) === true;
    return waits ? { ...row, state: 'awaiting-handover' } : row;
  });
  // A stored outcome for a connection the page no longer derives still shows.
  const known = new Set(derived.map((row) => row.connectionId));
  rows.push(...[...stored.values()].filter((row) => !known.has(row.connectionId)));
  return [...rows.filter((r) => r.role === 'source'), ...rows.filter((r) => r.role === 'mirror')];
}

/**
 * How long "waiting for the channel to show the parcel" stays believable. The
 * server stops reading after a limited number of tries (#4692), so a channel
 * that never gave a readable answer leaves the entry waiting for good.
 */
export const PARCEL_LINK_LIVE_MS = 48 * 60 * 60_000;

function isParcelLinkState(state: ShippingNoticeRowState | null): state is ParcelLinkState {
  return (ParcelLinkStateValues as readonly (string | null)[]).includes(state);
}

/**
 * The row of a channel that finds the parcel by itself (#4692). OpenLinker sends
 * it nothing, so an outcome of the relay ("does not accept", "waiting for the
 * parcel to be posted") says nothing about it. Only the parcel check counts.
 */
export function toParcelLinkRow(row: ShippingNoticeRow, now: number = Date.now()): ShippingNoticeRow {
  if (!isParcelLinkState(row.state)) {
    return { connectionId: row.connectionId, role: row.role, state: null };
  }
  const overdue =
    row.state === 'awaiting-link' && !(now - Date.parse(row.at ?? '') < PARCEL_LINK_LIVE_MS);
  return overdue ? { ...row, state: 'stale' } : row;
}

function isLivePending(entry: OrderShippingNoticeEntry, now: number): boolean {
  // An unparseable `at` is NaN, so it compares false and reads as stale.
  return entry.state === 'pending' && now - Date.parse(entry.at) < SHIPPING_NOTICE_PENDING_LIVE_MS;
}

/** True while at least one stored outcome is still being sent (the page polls then). */
export function hasPendingShippingNotice(
  notices: readonly OrderShippingNoticeEntry[] | null | undefined,
  now: number = Date.now()
): boolean {
  return (notices ?? []).some((entry) => isLivePending(entry, now));
}

/**
 * Whether the section shows at all (decision 9): always once something was
 * stored. With nothing stored it is the BEFORE-close promise ("when you close
 * the box, the system tells these..."), so it shows only while the box is still
 * open, and never for an order a destination fulfils or one already past
 * close or dispatch (it predates the record, and promising a future notice for
 * a parcel that has gone is false).
 */
export function shouldShowShippingNotice(input: {
  hasStoredOutcome: boolean;
  /** A channel still waits for the parcel to be posted (#4465): shown even after the box closed. */
  awaitingHandover?: boolean;
  fulfilmentOwnedByDestination: boolean;
  /** The box is already closed or the order shipped, delivered or cancelled. */
  pastClose: boolean;
}): boolean {
  return (
    input.hasStoredOutcome ||
    input.awaitingHandover === true ||
    (!input.fulfilmentOwnedByDestination && !input.pastClose)
  );
}

/** True once the box was closed (packed) or the order left, whatever the rollup says next. */
export function isPastShippingNoticeClose(order: {
  packedAt?: string | null;
  fulfillmentState?: string | null;
}): boolean {
  return (
    Boolean(order.packedAt) ||
    order.fulfillmentState === 'dispatched' ||
    order.fulfillmentState === 'delivered'
  );
}
