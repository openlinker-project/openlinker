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
import type { OrderShippingNoticeEntry, ShippingNoticeState } from '../api/orders.types';

export interface ShippingNoticeRow {
  connectionId: string;
  role: 'source' | 'mirror';
  /** `null` until the relay has stored an outcome for this connection. */
  state: ShippingNoticeState | null;
  at?: string;
  errorDetail?: string;
}

export function buildShippingNoticeRows(input: {
  sourceConnectionId: string;
  syncStatus: ReadonlyArray<{ destinationConnectionId: string; status: string }> | null | undefined;
  shippingNotice: readonly OrderShippingNoticeEntry[] | null | undefined;
}): ShippingNoticeRow[] {
  if (input.shippingNotice && input.shippingNotice.length > 0) {
    const stored = input.shippingNotice.map(
      (entry): ShippingNoticeRow => ({
        connectionId: entry.connectionId,
        role: entry.role,
        state: entry.state,
        at: entry.at,
        ...(entry.errorDetail ? { errorDetail: entry.errorDetail } : {}),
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

/** True while at least one stored outcome is still being sent (the page polls then). */
export function hasPendingShippingNotice(
  notices: readonly OrderShippingNoticeEntry[] | null | undefined
): boolean {
  return (notices ?? []).some((entry) => entry.state === 'pending');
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
