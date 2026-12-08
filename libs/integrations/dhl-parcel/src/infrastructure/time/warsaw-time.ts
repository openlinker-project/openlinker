/**
 * Europe/Warsaw Calendar Helpers
 *
 * DHL24 speaks Polish local time: shipment dates are `YYYY-MM-DD` calendar
 * days in Warsaw and tracking timestamps are `YYYY-MM-DD HH:mm:ss` wall-clock
 * with no zone. A UTC calendar day would be the wrong date for an hour or two
 * around midnight, so every conversion goes through the zone. `Intl` only, no
 * timezone library.
 *
 * @module libs/integrations/dhl-parcel/src/infrastructure/time
 */

const ZONE = 'Europe/Warsaw';

const PARTS_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function warsawParts(instant: Date): Record<string, number> {
  const parts: Record<string, number> = {};
  for (const part of PARTS_FORMAT.formatToParts(instant)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  // Some engines render midnight as hour 24.
  if (parts.hour === 24) {
    parts.hour = 0;
  }
  return parts;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The Warsaw calendar day of `instant`, as `YYYY-MM-DD`. */
export function warsawDate(instant: Date): string {
  const p = warsawParts(instant);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Add whole days to a `YYYY-MM-DD` calendar date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * The shipment date to book: today when it is a weekday in Warsaw, otherwise
 * the following Monday. DHL accepts today plus the next two business days, so
 * today is always valid; a weekend date would only push the waybill and the
 * handover protocol onto a day no courier collects. Public holidays are not
 * modelled here - the create path recovers from DHL's own list of allowed
 * dates instead (see the adapter).
 */
export function shipmentDateFor(now: Date): string {
  const today = warsawDate(now);
  const [y, m, d] = today.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (weekday === 6) {
    return addDays(today, 2);
  }
  if (weekday === 0) {
    return addDays(today, 1);
  }
  return today;
}

/**
 * Parse DHL's zone-less `YYYY-MM-DD HH:mm:ss` (Warsaw wall-clock) into a real
 * instant. Returns `undefined` for a missing or malformed value.
 */
export function parseWarsawTimestamp(raw: string | undefined): Date | undefined {
  const match = raw ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw) : null;
  if (!match) {
    return undefined;
  }
  const [, y, mo, d, h, mi, s] = match;
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  // The zone offset around this instant (CET or CEST).
  const p = warsawParts(new Date(asUtc));
  const offsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - asUtc;
  return new Date(asUtc - offsetMs);
}
