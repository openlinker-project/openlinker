/**
 * CountryPicker
 *
 * Any delivery country, with Poland and its neighbours suggested first. Each row shows whether the
 * country already has settings and how many orders went there in the last 30 days, so the operator
 * picks the market that matters. Two looks: `switch` (the market page's country switch, with a
 * link to every country) and `add` (a quiet "Add country" button on the countries page).
 *
 * Keyboard: the search field takes focus on open (not on touch, where it would raise the keyboard
 * over the list), arrow keys move through the options, Escape closes and returns focus.
 *
 * @module features/sales-documents/components
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import { Link } from 'react-router-dom';
import { localizedCountries } from '../../../shared/format/format-country';
import { interpolate, useActiveLocale, useMessages, usePlural } from '../../../shared/i18n';
import type { Iso3166Country } from '../../../shared/lib/iso-3166-1-countries';
import { salesDocumentsPaths } from '../lib/sales-documents-paths';
import { CodeTile } from './code-tile';
import { ChevronGlyph, PlusGlyph, RestOfWorldGlyph, SearchGlyph } from './sales-document-glyphs';

/** Poland and its neighbours: where a Polish seller's orders mostly go. */
export const SUGGESTED_COUNTRY_CODES: readonly string[] = ['PL', 'DE', 'CZ', 'SK', 'LT', 'UA'];

export type CountryPickerMode = 'switch' | 'add';

export interface CountryPickerProps {
  /** The chosen country (switch mode). */
  value?: string;
  onPick: (code: string) => void;
  /** Countries that already have rules or a default. */
  configured: ReadonlySet<string>;
  /** Orders per delivery country in the last 30 days; a missing country shows no count. */
  orderCounts?: Readonly<Record<string, number>>;
  mode?: CountryPickerMode;
  /** Adds "every country" as the first option (picked as `''`) and drops the countries link. */
  allowAny?: boolean;
  /** Offer only these countries, in one list with no suggested group (the order check's markets). */
  codes?: readonly string[];
}

/** Case- and accent-insensitive, so "slowacja" finds "Słowacja". */
function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/ł/g, 'l');
}

export function CountryPicker({
  value,
  onPick,
  configured,
  orderCounts = {},
  mode = 'switch',
  allowAny = false,
  codes,
}: CountryPickerProps): ReactElement {
  const copy = useMessages('sales-documents').perChannel;
  const plural = usePlural();
  const locale = useActiveLocale();
  const countries = useMemo(() => localizedCountries(locale), [locale]);
  const byCode = useMemo(() => new Map(countries.map((c) => [c.code, c])), [countries]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const close = (refocus: boolean): void => {
    setOpen(false);
    setQuery('');
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    if (!window.matchMedia?.('(pointer: coarse)').matches) search.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
        trigger.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (!box.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const needle = fold(query.trim());
  const pool = codes ? countries.filter((c) => codes.includes(c.code)) : countries;
  const hits = needle
    ? pool.filter((c) => fold(c.name).includes(needle) || c.code.toLowerCase() === needle)
    : [];
  const suggested = SUGGESTED_COUNTRY_CODES.map((code) => byCode.get(code)).filter(
    (c): c is Iso3166Country => c !== undefined
  );
  const rest = countries.filter((c) => !SUGGESTED_COUNTRY_CODES.includes(c.code));

  const pick = (code: string): void => {
    onPick(code);
    close(false);
  };

  // Arrow keys walk the options; Up from the first one hands focus back to the search field.
  const navigate = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const options = [...(box.current?.querySelectorAll<HTMLButtonElement>('.sd-scope__opt') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'ArrowDown' ? (at < 0 ? 0 : Math.min(at + 1, options.length - 1)) : at <= 0 ? -1 : at - 1;
    event.preventDefault();
    if (next < 0) search.current?.focus();
    else options[next]?.focus();
  };

  const option = (country: Iso3166Country): ReactElement => {
    const count = orderCounts[country.code] ?? 0;
    return (
      <li key={country.code}>
        <button
          type="button"
          className="sd-scope__opt"
          aria-current={value === country.code ? 'true' : undefined}
          onClick={() => pick(country.code)}
        >
          <CodeTile code={country.code} />
          <b>{country.name}</b>
          <small>
            {configured.has(country.code) ? <span className="sd-cpick__set">{copy.common.tag.configured}</span> : null}
            {count ? plural(count, copy.common.orders) : ''}
          </small>
        </button>
      </li>
    );
  };

  const current = value ? byCode.get(value.toUpperCase()) : undefined;
  const toggle = (): void => (open ? close(false) : setOpen(true));

  return (
    <div
      ref={box}
      className={['sd-scope sd-cpick', mode === 'add' ? 'sd-cpick--add' : ''].filter(Boolean).join(' ')}
      onKeyDown={navigate}
    >
      {mode === 'switch' ? (
        <>
          <span className="sd-scope__lab">{copy.countryPicker.label}</span>
          <button
            ref={trigger}
            type="button"
            className="sd-scope__btn"
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={toggle}
          >
            {current ? <CodeTile code={current.code} /> : allowAny ? <CodeTile world /> : null}
            <b>{current?.name ?? (allowAny ? copy.countryPicker.any : copy.countryPicker.choose)}</b>
            <ChevronGlyph size={14} />
          </button>
        </>
      ) : (
        <button
          ref={trigger}
          type="button"
          className="button button--secondary"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggle}
        >
          <PlusGlyph size={16} />
          {copy.countryPicker.add}
        </button>
      )}
      <div
        className={['sd-scope__pop sd-cpick__pop', open ? 'is-open' : ''].filter(Boolean).join(' ')}
        role="dialog"
        aria-label={copy.countryPicker.dialog}
        inert={!open}
      >
        <label className="sd-search">
          <SearchGlyph size={16} />
          <input
            ref={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={copy.countryPicker.search}
            aria-label={copy.countryPicker.search}
          />
        </label>
        {needle ? (
          <ul>
            {hits.map(option)}
            {hits.length === 0 ? (
              <li className="sd-chpick__none">{interpolate(copy.countryPicker.noMatch, { query })}</li>
            ) : null}
          </ul>
        ) : codes ? (
          <ul>
            {allowAny ? (
              <li>
                <button
                  type="button"
                  className="sd-scope__opt"
                  aria-current={!current ? 'true' : undefined}
                  onClick={() => pick('')}
                >
                  <CodeTile world />
                  <b>{copy.countryPicker.any}</b>
                </button>
              </li>
            ) : null}
            {pool.map(option)}
          </ul>
        ) : (
          <>
            <p className="sd-cpick__group">{copy.countryPicker.suggested}</p>
            <ul className="sd-cpick__list">{suggested.map(option)}</ul>
            <p className="sd-cpick__group">{copy.countryPicker.all}</p>
            <ul className="sd-cpick__list">{rest.map(option)}</ul>
          </>
        )}
        {mode === 'switch' && !allowAny ? (
          <Link className="sd-cpick__all" to={salesDocumentsPaths.countries()} onClick={() => close(false)}>
            <RestOfWorldGlyph size={16} />
            {copy.countryPicker.all}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
