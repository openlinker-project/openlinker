/**
 * InPost Von Halsky Order Window Policy
 *
 * Turns the dates that an operator picks into instants, and reads the position
 * of a window walk. InPost sells in Poland only, so a bare day is a day in
 * Warsaw. An ISO instant is used as it is.
 *
 * @module libs/integrations/inpost-vonhalsky/src/domain/policies
 */
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const OFFSET_PATTERN = /^\d{1,9}$/;

const WARSAW = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** Warsaw's offset from UTC at a whole second. */
function warsawOffsetMs(utcMs: number): number {
  const parts = WARSAW.formatToParts(new Date(utcMs));
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value);
  const wall = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  );
  return wall - utcMs;
}

/** The first instant of a Warsaw day, `daysLater` days after `day`. */
function warsawDayStart(day: string, daysLater: number): number | null {
  const match = DAY_PATTERN.exec(day);
  if (match === null) {
    return null;
  }
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10) !== day) {
    return null;
  }
  const wall = Date.UTC(year, month - 1, date + daysLater);
  // The offset depends on the instant itself, so it takes a second step on the day the clock changes.
  return wall - warsawOffsetMs(wall - warsawOffsetMs(wall));
}

/** Null for a value that is not a date. */
export function readVonHalskyWindowStart(value: string): number | null {
  return readBound(value, 0);
}

/** The first instant AFTER the window: a bare day is included as a whole. */
export function readVonHalskyWindowEnd(value: string): number | null {
  const start = readBound(value, 1);
  return start !== null && !DAY_PATTERN.test(value.trim()) ? start + 1 : start;
}

function readBound(value: string, daysLater: number): number | null {
  const text = value.trim();
  if (DAY_PATTERN.test(text)) {
    return warsawDayStart(text, daysLater);
  }
  const time = INSTANT_PATTERN.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

/** Null for a cursor that this policy did not write. */
export function readVonHalskyWindowOffset(cursor: string | null): number | null {
  if (cursor === null) {
    return 0;
  }
  return OFFSET_PATTERN.test(cursor) ? Number(cursor) : null;
}
