/**
 * Order Delivery Window (#4663)
 *
 * When the sales channel promised the buyer the parcel. Not the ship-by window
 * (`OrderDispatchWindow`). Only what the channel says is kept; nothing is
 * estimated.
 *
 * @module libs/core/src/orders/domain/types
 */

/**
 * Each bound is an ISO 8601 instant, or a bare `YYYY-MM-DD` when the channel
 * gives no time. Either may be absent.
 */
export interface OrderDeliveryWindow {
  from?: string;
  to?: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The one stored form: a bare date as it came, anything else as
 * `toISOString()`. An unreadable bound is dropped, so a channel's odd value never
 * fails ingestion and never reaches the SQL twin of {@link readDeliverBy}.
 */
export function normalizeDeliveryTime(
  window: OrderDeliveryWindow | undefined
): OrderDeliveryWindow | undefined {
  const from = normalizeBound(window?.from);
  const to = normalizeBound(window?.to);
  if (from === undefined && to === undefined) return undefined;
  return { ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
}

function normalizeBound(value: string | undefined): string | undefined {
  const parsed = new Date(value ?? NaN);
  if (value === undefined || Number.isNaN(parsed.getTime())) return undefined;
  const iso = parsed.toISOString();
  if (!DATE_ONLY.test(value)) return iso;
  // `2026-02-31` parses as 3 March; it is not a day the channel can have meant.
  return iso.startsWith(value) ? value : undefined;
}

/** Until when the parcel is on time, read off a stored window. A bare date counts to its end. */
export function readDeliverBy(window: unknown): Date | null {
  const to = (window as OrderDeliveryWindow | null | undefined)?.to;
  if (typeof to !== 'string') return null;
  const parsed = new Date(DATE_ONLY.test(to) ? `${to}T23:59:59.999Z` : to);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
