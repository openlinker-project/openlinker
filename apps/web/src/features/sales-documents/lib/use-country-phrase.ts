/**
 * useCountryPhrase
 *
 * A country inside a sentence: "orders from Germany", "default in Germany", "Germany has". Polish
 * declines country names and some take a plural verb ("Niemcy mają"), which no formatter can derive,
 * so the common markets carry hand-written forms in the copy and every other country falls back to
 * a form built around its plain name ("z kraju Andora").
 *
 * @module features/sales-documents/lib
 */
import { useMemo } from 'react';
import { formatCountryName } from '../../../shared/format/format-country';
import { interpolate, useActiveLocale, useMessages } from '../../../shared/i18n';

export interface CountryPhrase {
  name: string;
  from: string;
  in: string;
  has: string;
}

export function useCountryPhrase(code: string): CountryPhrase {
  const phrases = useMessages('sales-documents').perChannel.countryPhrases;
  const locale = useActiveLocale();
  return useMemo(() => {
    const upper = code.toUpperCase();
    const name = formatCountryName(upper, locale);
    const known = (phrases as Readonly<Record<string, { from: string; in: string; has: string }>>)[upper];
    if (known) return { name, ...known };
    const { fallback } = phrases;
    return {
      name,
      from: interpolate(fallback.from, { name }),
      in: interpolate(fallback.in, { name }),
      has: fallback.has,
    };
  }, [code, locale, phrases]);
}
