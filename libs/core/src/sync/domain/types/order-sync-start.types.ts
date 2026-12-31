/**
 * Order Sync Start Intent
 *
 * The operator's choice, made when a connection is created, of where its order
 * feed starts (#4228): from now (the default), from a date, or the whole
 * history. It is stored as a ONE-SHOT INTENT in a `connection_cursors` row, never
 * in the connection config: a start date kept in config would go stale after the
 * first poll and read as a live setting. The first poll consumes it and the
 * existing `.seededAt` marker then gates re-entry for good.
 *
 * The key is adapter-independent (the order cursor keys are adapter-defined and
 * the connection page has no adapter at create time), and the value is a JSON
 * string because `connection_cursors.cursorValue` is text.
 *
 * Pure-rule exception (`docs/engineering-standards.md`): these functions ARE the
 * rule for the intent's key, wire shape and bounds, shared by the API validator
 * and the ingestion reader so the two cannot disagree.
 *
 * @module domain/types
 */

export const ORDER_SYNC_START_CURSOR_KEY = 'orders.syncStart';

/**
 * The record of the start that was APPLIED (#4228): the intent row above is
 * one-shot and deleted at the first poll, so without this the choice the operator
 * made (new orders only, since a date, everything, and in which order) would be
 * lost the moment it took effect. It is not a feed cursor: it carries no
 * platform prefix, so a restart never deletes it and the next seed overwrites it.
 */
export const ORDER_SYNC_STARTED_CURSOR_KEY = 'orders.syncStarted';

export const OrderSyncStartModeValues = ['now', 'from', 'all'] as const;
export type OrderSyncStartMode = (typeof OrderSyncStartModeValues)[number];

export const OrderSyncStartOrderValues = ['oldest-first', 'newest-first'] as const;
/** Which end of the history is imported first; only meaningful for `from` and `all`. */
export type OrderSyncStartOrder = (typeof OrderSyncStartOrderValues)[number];

export type OrderSyncStart =
  | { mode: 'now' }
  | { mode: 'from'; from: string; order?: OrderSyncStartOrder }
  | { mode: 'all'; order?: OrderSyncStartOrder };

/** Modes an adapter supports when its manifest declares nothing. */
export const DEFAULT_ORDER_SYNC_START_MODES: readonly OrderSyncStartMode[] = ['now', 'all'];

/** Oldest start date accepted; older history is almost never worth importing. */
export const ORDER_SYNC_START_MAX_AGE_YEARS = 5;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The modes an adapter supports, defaulting when its manifest is silent. */
export function resolveOrderSyncStartModes(
  declared: readonly OrderSyncStartMode[] | undefined | null
): readonly OrderSyncStartMode[] {
  return declared ?? DEFAULT_ORDER_SYNC_START_MODES;
}

/**
 * Why a `from` value is unusable, or null when it is fine. A bare date and a full
 * ISO instant are both accepted; the date must not be in the future and not older
 * than {@link ORDER_SYNC_START_MAX_AGE_YEARS}.
 */
export function describeInvalidOrderSyncStartDate(from: unknown, now: Date): string | null {
  if (typeof from !== 'string' || from.trim() === '') {
    return 'orderSyncStart.from must be an ISO date (YYYY-MM-DD) or ISO date-time';
  }
  const value = from.trim();
  const parsed = new Date(DATE_ONLY.test(value) ? `${value}T00:00:00.000Z` : value);
  if (Number.isNaN(parsed.getTime())) {
    return 'orderSyncStart.from must be an ISO date (YYYY-MM-DD) or ISO date-time';
  }
  if (parsed.getTime() > now.getTime()) {
    return 'orderSyncStart.from must not be in the future';
  }
  const oldest = new Date(now.getTime());
  oldest.setUTCFullYear(oldest.getUTCFullYear() - ORDER_SYNC_START_MAX_AGE_YEARS);
  if (parsed.getTime() < oldest.getTime()) {
    return `orderSyncStart.from must not be older than ${ORDER_SYNC_START_MAX_AGE_YEARS} years`;
  }
  return null;
}

/**
 * The calendar day of a `from` value as stored: a bare date stays, an ISO
 * instant is cut to its UTC date, so the stored intent, the adapter that reads
 * it and the "applied start" shown back to the operator all say the same day.
 * An unparseable value is returned as is; validation runs before this.
 */
export function canonicalOrderSyncStartDate(from: string): string {
  const value = from.trim();
  if (DATE_ONLY.test(value)) {
    return value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString().slice(0, 10);
}

/** The persisted wire value of an intent. */
export function serializeOrderSyncStart(start: OrderSyncStart): string {
  // `oldest-first` is the default and is never written, so an intent stored by an
  // older build and one stored today for the same choice are the same string.
  const order =
    start.mode !== 'now' && start.order === 'newest-first' ? { order: start.order } : {};
  return JSON.stringify(
    start.mode === 'from'
      ? { mode: 'from', from: canonicalOrderSyncStartDate(start.from), ...order }
      : { mode: start.mode, ...order }
  );
}

/**
 * Read a stored intent back. Total: anything unreadable returns null, which the
 * caller treats as "now" and warns about, never as a guess at a date.
 */
export function parseOrderSyncStart(raw: string | null | undefined): OrderSyncStart | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as { mode?: unknown; from?: unknown; order?: unknown };
  const order: { order?: OrderSyncStartOrder } =
    candidate.order === 'newest-first' ? { order: 'newest-first' } : {};
  if (candidate.mode === 'now') {
    return { mode: 'now' };
  }
  if (candidate.mode === 'all') {
    return { mode: 'all', ...order };
  }
  if (
    candidate.mode === 'from' &&
    typeof candidate.from === 'string' &&
    candidate.from.trim() !== ''
  ) {
    return { mode: 'from', from: candidate.from.trim(), ...order };
  }
  return null;
}

/** The start choice that was applied, and when OpenLinker applied it. */
export interface OrderSyncStartedRecord {
  start: OrderSyncStart;
  /** When the choice took effect (the feed was seeded). */
  at: Date;
}

export function serializeOrderSyncStarted(start: OrderSyncStart, at: Date): string {
  return JSON.stringify({ ...JSON.parse(serializeOrderSyncStart(start)), at: at.toISOString() });
}

/** Read the applied-start record back; anything unreadable is null, never a guess. */
export function parseOrderSyncStarted(
  raw: string | null | undefined
): OrderSyncStartedRecord | null {
  const start = parseOrderSyncStart(raw);
  if (start === null || !raw) return null;
  try {
    const at = new Date((JSON.parse(raw) as { at?: unknown }).at as string);
    return Number.isNaN(at.getTime()) ? null : { start, at };
  } catch {
    return null;
  }
}

/**
 * The per-connection floor "orders placed from" (#4776): an order the source
 * reports as placed before this instant is not ingested, even when it changes
 * later, so a channel moving to OpenLinker from another system leaves the older
 * orders with that system. An order OpenLinker already holds is never affected.
 *
 * Stored as an ISO instant in its own `connection_cursors` row, never in the
 * connection config: the first poll writes it when the start is applied, and a
 * core write to the config would race the operator's own config edits. No row
 * means no floor, which is how every connection created before this behaves.
 */
export const ORDERS_PLACED_FROM_CURSOR_KEY = 'orders.placedFrom';

/**
 * The earliest UTC offset in use. A start DATE is a calendar day in the shop's
 * time zone, which core does not know, so the floor for it is the first instant
 * of that day anywhere: the floor never hides an order the start itself reads.
 */
const EARLIEST_UTC_OFFSET = '+14:00';

/**
 * The floor a start sets: the moment the feed was seeded for "now", the first
 * instant of the start day for "from", and none for "all", which asks for the
 * whole history.
 */
export function ordersPlacedFromForStart(start: OrderSyncStart, seededAt: Date): Date | null {
  if (start.mode === 'now') {
    return seededAt;
  }
  if (start.mode === 'from') {
    const day = canonicalOrderSyncStartDate(start.from);
    const floor = new Date(`${day}T00:00:00.000${EARLIEST_UTC_OFFSET}`);
    return Number.isNaN(floor.getTime()) ? null : floor;
  }
  return null;
}

/** Read a stored floor back; anything unreadable is no floor, never a guess. */
export function parseOrdersPlacedFrom(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const floor = new Date(raw);
  return Number.isNaN(floor.getTime()) ? null : floor;
}

/**
 * Why an operator-entered floor is unusable, or null when it is fine. A future
 * floor is refused: it would skip every new order until that moment.
 */
export function describeInvalidOrdersPlacedFrom(value: unknown, now: Date): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return 'placedFrom must be an ISO date-time';
  }
  const floor = new Date(value.trim());
  if (Number.isNaN(floor.getTime())) {
    return 'placedFrom must be an ISO date-time';
  }
  if (floor.getTime() > now.getTime()) {
    return 'placedFrom must not be in the future';
  }
  return null;
}

/**
 * Whether an order was placed before the floor: `true` or `false` when the
 * source reported a readable placed time, `null` when it did not. The caller
 * ingests an order whose placed time is unknown, because skipping it would drop
 * an order on a guess.
 */
export function isPlacedBeforeFloor(placedAt: string | undefined, floor: Date): boolean | null {
  if (placedAt === undefined || placedAt.trim() === '') {
    return null;
  }
  const placed = new Date(placedAt);
  if (Number.isNaN(placed.getTime())) {
    return null;
  }
  return placed.getTime() < floor.getTime();
}
