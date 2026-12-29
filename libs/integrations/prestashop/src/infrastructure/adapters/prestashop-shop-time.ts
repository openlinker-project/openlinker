/**
 * PrestaShop shop time (#3608)
 *
 * PrestaShop writes `date_add` / `date_upd` as a naive `YYYY-MM-DD HH:MM:SS`
 * in the shop's own zone (`PS_TIMEZONE`). Read as UTC, a message written at
 * 11:35 in Warsaw shows as 12:35; read in the shop's zone it is the real
 * instant.
 *
 * @module libs/integrations/prestashop/src/infrastructure/adapters
 */

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asIfUtc - Math.floor(utcMs / 1000) * 1000;
}

/** The instant a shop wall-clock value denotes; read as UTC when the zone is unknown or unreadable. */
export function prestashopShopTimeToIso(value: string, timeZone: string | null): string | null {
  const naive = Date.parse(`${value.trim().replace(' ', 'T')}Z`);
  if (Number.isNaN(naive)) return null;
  if (!timeZone) return new Date(naive).toISOString();
  try {
    // Two passes: the offset at the wall-clock reading can differ from the
    // offset at the instant it denotes across a DST boundary.
    const first = naive - zoneOffsetMs(naive, timeZone);
    return new Date(naive - zoneOffsetMs(first, timeZone)).toISOString();
  } catch {
    return new Date(naive).toISOString();
  }
}
