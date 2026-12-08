/**
 * Component labels: where the components get their text
 *
 * The components never read a translation catalog. Text that is a component's
 * content arrives as `children` or a plain prop. Text that belongs to the
 * component's mechanics (a dialog's "Close", pagination's "Next", a combobox's
 * "No results") comes from here: a `UiLabelsProvider` the host app mounts once,
 * with a per-instance `labels` prop on the component for a one-off override.
 *
 * The host also hands over how it formats numbers, dates and plurals, so a
 * label renders exactly as the host's own copy would (its locale, its plural
 * rules, its pseudo-locale in testing). Without a provider the components fall
 * back to English and the browser's `Intl` defaults.
 *
 * @module labels
 */
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react';

import { DEFAULT_UI_LABELS } from './default-ui-labels';
import { interpolate, type InterpolationParams } from './interpolate';

/** A message with plural forms, as the host's catalog resolves it. */
export interface PluralForms {
  readonly one: string;
  readonly other: string;
  readonly few?: string;
  readonly many?: string;
}

type IsPlural<T> = T extends { readonly one: string; readonly other: string }
  ? Exclude<keyof T, 'one' | 'other'> extends never
    ? true
    : false
  : false;

type Resolved<T> = T extends string
  ? string
  : IsPlural<T> extends true
    ? PluralForms
    : { readonly [K in keyof T]: Resolved<T[K]> };

/** Every label the components use, grouped by component. */
export type UiLabels = Resolved<typeof DEFAULT_UI_LABELS>;

/** One component's labels, e.g. `UiLabelGroup<'pagination'>`. */
export type UiLabelGroup<K extends keyof UiLabels> = UiLabels[K];

/** How the host formats values that appear inside labels. */
export interface UiFormatters {
  readonly number: (value: number, options?: Intl.NumberFormatOptions) => string;
  readonly date: (iso: string) => string;
  readonly time: (iso: string) => string;
  readonly dateTime: (iso: string) => string;
  readonly relativeTime: (iso: string) => string;
}

/** Picks a plural form for `count` and fills its `{n}` (and any other placeholder). */
export type UiPlural = (count: number, forms: PluralForms, params?: InterpolationParams) => string;

interface UiLabelsContextValue {
  readonly locale: string;
  readonly labels: UiLabels;
  readonly format: UiFormatters;
  readonly plural: UiPlural;
}

const englishPlural = new Intl.PluralRules('en');
const englishNumber = new Intl.NumberFormat('en');

const DEFAULT_FORMATTERS: UiFormatters = {
  number: (value, options) => (options ? new Intl.NumberFormat('en', options) : englishNumber).format(value),
  date: (iso) => new Date(iso).toLocaleDateString('en', { dateStyle: 'medium' }),
  time: (iso) => new Date(iso).toLocaleTimeString('en', { timeStyle: 'short' }),
  dateTime: (iso) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }),
  relativeTime: (iso) => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }),
};

const defaultPlural: UiPlural = (count, forms, params = {}) => {
  const form = forms[englishPlural.select(count) as keyof PluralForms] ?? forms.other;
  return interpolate(form, { ...params, n: englishNumber.format(count) });
};

const UiLabelsContext = createContext<UiLabelsContextValue>({
  locale: 'en',
  labels: DEFAULT_UI_LABELS,
  format: DEFAULT_FORMATTERS,
  plural: defaultPlural,
});

export interface UiLabelsProviderProps {
  /** The host's UI language code (`'en'`, `'pl'`). Defaults to `'en'`. */
  readonly locale?: string;
  /** The host's labels. Any object with these groups works, e.g. the host's own `ui` catalog. */
  readonly labels: UiLabels;
  /** How the host formats numbers and dates. Defaults to English `Intl`. */
  readonly format?: UiFormatters;
  /** The host's plural function. Defaults to English plural rules. */
  readonly plural?: UiPlural;
  readonly children: ReactNode;
}

export function UiLabelsProvider({ locale = 'en', labels, format = DEFAULT_FORMATTERS, plural = defaultPlural, children }: UiLabelsProviderProps): ReactElement {
  const value = useMemo(() => ({ locale, labels, format, plural }), [locale, labels, format, plural]);
  return <UiLabelsContext.Provider value={value}>{children}</UiLabelsContext.Provider>;
}

/**
 * One component's labels, with a per-instance override merged on top.
 *
 * `useUiLabels('pagination', props.labels)` returns the provider's pagination
 * group with whatever the caller passed in `labels` replacing single keys.
 */
export function useUiLabels<K extends keyof UiLabels>(group: K, override?: Partial<UiLabels[K]>): UiLabels[K] {
  const { labels } = useContext(UiLabelsContext);
  return useMemo(() => (override ? { ...labels[group], ...override } : labels[group]), [labels, group, override]);
}

/** The host's formatters (numbers, dates) for values shown inside labels. */
export function useUiFormat(): UiFormatters {
  return useContext(UiLabelsContext).format;
}

/** The host's plural function. */
export function useUiPlural(): UiPlural {
  return useContext(UiLabelsContext).plural;
}

/** The host's UI language code, `'en'` without a provider. */
export function useUiLocale(): string {
  return useContext(UiLabelsContext).locale;
}
