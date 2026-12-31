/**
 * Currency parts
 *
 * The symbol and the number of decimal places of a currency, for a field that
 * draws its unit beside the amount instead of formatting both together.
 *
 * @module shared/format
 */
import type { SupportedLocale } from '../i18n/i18n.types';
import { numberFormat } from '../i18n/intl-cache';
import { formattingLocale } from './format-locale';

function currencyFormat(currency: string, locale?: SupportedLocale): Intl.NumberFormat {
  return numberFormat(formattingLocale(locale), { style: 'currency', currency });
}

/** `zł` for PLN in Polish, `PLN` in English. */
export function currencySymbol(currency: string, locale?: SupportedLocale): string {
  const parts = currencyFormat(currency, locale).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

/**
 * Decimal places `formatAmount` shows for a currency. Display only: some differ
 * from the ISO table amounts are published with (HUF shows none), so rounding a
 * price stays with `minorUnitExponentFor`.
 */
export function currencyFractionDigits(currency: string): number {
  return currencyFormat(currency).resolvedOptions().maximumFractionDigits ?? 2;
}
