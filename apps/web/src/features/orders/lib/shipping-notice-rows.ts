/**
 * Shipping-notice rows (#4381, #4382)
 *
 * One row per connection the order is shared with: the source channel and each
 * shop copy. Before anything was relayed the rows come from what the page
 * already holds (the source connection and the synced destinations) and carry no
 * outcome; once the server has stored outcomes, those rows replace the derived
 * ones.
 *
 * @module features/orders/lib
 */
import type {
  OrderShippingNoticeEntry,
  ShippingNoticeState,
  ShippingNoticeWarning,
} from '../api/orders.types';

/**
 * How long a stored `pending` counts as still being sent. The relay marks the
 * entry pending and records the answer in two separate best-effort writes, so a
 * worker that dies between them (or a lost second write) leaves `pending`
 * behind for good; past this age the row says so instead of "sending", and the
 * page stops polling for it.
 */
export const SHIPPING_NOTICE_PENDING_LIVE_MS = 2 * 60_000;

/** A `pending` too old to still be in flight: the answer was never recorded. */
export type ShippingNoticeRowState = ShippingNoticeState | 'stale';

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
  now?: number;
}): ShippingNoticeRow[] {
  const now = input.now ?? Date.now();
  if (input.shippingNotice && input.shippingNotice.length > 0) {
    const stored = input.shippingNotice.map(
      (entry): ShippingNoticeRow => ({
        connectionId: entry.connectionId,
        role: entry.role,
        state: entry.state === 'pending' && !isLivePending(entry, now) ? 'stale' : entry.state,
        at: entry.at,
        ...(entry.errorDetail ? { errorDetail: entry.errorDetail } : {}),
        ...(entry.accessDeniedStatus ? { accessDeniedStatus: entry.accessDeniedStatus } : {}),
        ...(entry.warning ? { warning: entry.warning } : {}),
      })
    );
    return [...stored.filter((r) => r.role === 'source'), ...stored.filter((r) => r.role === 'mirror')];
  }
  const rows: ShippingNoticeRow[] = [
    { connectionId: input.sourceConnectionId, role: 'source', state: null },
  ];
  for (const destination of input.syncStatus ?? []) {
    // A copy that is failed or still pending will not be told "shipped".
    if (destination.status === 'synced' && destination.destinationConnectionId !== input.sourceConnectionId) {
      rows.push({ connectionId: destination.destinationConnectionId, role: 'mirror', state: null });
    }
  }
  return rows;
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
  fulfilmentOwnedByDestination: boolean;
  /** The box is already closed or the order shipped, delivered or cancelled. */
  pastClose: boolean;
}): boolean {
  return input.hasStoredOutcome || (!input.fulfilmentOwnedByDestination && !input.pastClose);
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
