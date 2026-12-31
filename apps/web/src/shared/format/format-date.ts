/**
 * Date formatting
 *
 * Absolute dates and times in the app's language (ADR-081), rather than the
 * browser's, so the page reads in one language.
 *
 * `Intl.DateTimeFormat#format` throws a RangeError on an invalid date, where
 * `toLocaleString` returned the text "Invalid Date". These helpers sit behind
 * many render paths, so a malformed or empty timestamp from the API shows the
 * raw value instead of taking the page to an error boundary.
 *
 * @module shared/format
 * @see {@link formatRelativeTime} for relative ("5m ago") formatting
 */
import type { SupportedLocale } from '../i18n/i18n.types';
import { dateTimeFormat } from '../i18n/intl-cache';
import { formattingLocale } from './format-locale';

function formatWith(
  iso: string,
  options: Intl.DateTimeFormatOptions,
  locale: SupportedLocale | undefined,
): string {
  // `typeof` first: `new Date(null)` is the epoch, a valid but wrong date.
  const date = typeof iso === 'string' && iso !== '' ? new Date(iso) : null;
  if (date === null || Number.isNaN(date.getTime())) {
    return typeof iso === 'string' ? iso : '';
  }
  return dateTimeFormat(formattingLocale(locale), options).format(date);
}

export function formatAbsoluteDate(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { dateStyle: 'medium' }, locale);
}

export function formatDateTime(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { dateStyle: 'medium', timeStyle: 'short' }, locale);
}

export function formatAbsoluteTime(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { timeStyle: 'short' }, locale);
}

/** The day of the week, spelled out ("Saturday", "sobota"). */
export function formatWeekday(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { weekday: 'long' }, locale);
}

/** Weekday, day and month with no year ("Saturday 28 March", "sobota, 28 marca"). */
export function formatLongDate(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { weekday: 'long', day: 'numeric', month: 'long' }, locale);
}

/**
 * A date and time that leaves the year out while it is the current one ("27 lis, 16:05"),
 * and spells it out otherwise. For cards where the year is noise for a recent event; the
 * year comes back the moment the date could be mistaken for another one.
 */
/** Day and short month with no year ("24 Dec", "24 gru"). */
export function formatShortDay(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { day: 'numeric', month: 'short' }, locale);
}

/** Day and month only, e.g. `16.12` in Polish: for dates inside an open case. */
export function formatDayMonth(iso: string, locale?: SupportedLocale): string {
  return formatWith(iso, { day: '2-digit', month: '2-digit' }, locale);
}

export function formatDateTimeThisYear(
  iso: string,
  locale?: SupportedLocale,
  now: Date = new Date(),
): string {
  const date = typeof iso === 'string' && iso !== '' ? new Date(iso) : null;
  if (date === null || Number.isNaN(date.getTime())) return typeof iso === 'string' ? iso : '';
  if (date.getFullYear() !== now.getFullYear()) return formatDateTime(iso, locale);
  return formatWith(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, locale);
}
